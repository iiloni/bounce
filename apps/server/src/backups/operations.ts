import { access, constants, mkdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { BackupKind } from '@bounce/shared';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../db/schema';
import { rescheduleEverything } from '../lib/reminders';
import { DATABASE, extractFile, type Manifest, verifyArchive, writeArchive } from './archive';
import { BackupError } from './errors';
import {
  connect,
  databaseInfo,
  dropLeftScratch,
  dumpDatabase,
  hasBounceData,
  latestKnownMigration,
  restoreDatabase,
} from './postgres';
import {
  type BackupConfig,
  clearStaleWork,
  freeBackupName,
  pruneBackups,
  requireRoom,
  SPACE_MARGIN,
  whileRoom,
  workDir,
} from './store';

// The database of a moment ago is kept before each restore; these are for undoing one.
const SAFETY_BACKUPS_KEPT = 3;
// A new database's own tables take about this much, and a dump is compressed to a fraction of the
// rows and indexes it is loaded into: for backups that do not say how large their database was.
const EMPTY_DATABASE = 10 * 1024 * 1024;
const DUMP_RATIO = 8;

type CreateOptions = {
  kind: Exclude<BackupKind, 'upload'>;
};

/**
 * Backs up the server while it runs. pg_dump reads one consistent database snapshot.
 */
export async function createBackup(config: BackupConfig, options: CreateOptions) {
  // Said plainly up front: a bind mount owned by another user is the usual way this fails.
  await mkdir(config.backupsDir, { recursive: true, mode: 0o700 }).catch(() => {});
  await access(config.backupsDir, constants.W_OK).catch(() => {
    throw new BackupError(
      `The server cannot write to its backups directory, ${config.backupsDir}. ` +
        'Make it writable by the user the server runs as (UID 1000 in the Docker image).',
    );
  });
  await clearStaleWork(config.backupsDir);
  const work = await workDir(config.backupsDir);
  try {
    const database = await databaseInfo(config.databaseUrl);
    // How far the dump compresses is not known before it is made.
    const dumpFile = join(work, DATABASE);
    await whileRoom(config.backupsDir, (signal) =>
      dumpDatabase(config.databaseUrl, dumpFile, signal),
    );
    await requireRoom(config.backupsDir, (await stat(dumpFile)).size);
    const createdAt = new Date();
    const archive = join(work, 'archive.zip');
    await writeArchive(archive, {
      kind: options.kind,
      createdAt,
      appVersion: config.appVersion,
      secret: config.secret,
      database,
      dumpFile,
    });
    const name = await freeBackupName(config.backupsDir, options.kind, createdAt);
    await rename(archive, join(config.backupsDir, name));
    return name;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

export type RestoreOutcome = {
  manifest: Manifest;
  /** The database as it was just before, or null on a server that had no accounts. */
  safetyBackup: string | null;
  /** What did not go as it should once the data was back, which the restore did not undo. */
  warning: string | null;
};

/**
 * Puts the server back to a verified backup, and works out its reminders again. Nothing may
 * write to the database meanwhile, nor ring a reminder: the server refuses requests and pauses
 * its reminders during a restore, and the CLI runs with it stopped.
 */
export async function restoreBackup(
  config: BackupConfig,
  path: string,
  { checkSpace = true } = {},
): Promise<RestoreOutcome> {
  const archive = await verifyArchive(path);
  const { manifest } = archive;
  const known = await latestKnownMigration(config.migrationsFolder);
  if ((manifest.database.latestMigration ?? 0) > known) {
    throw new BackupError(
      'This backup was made by a newer version of Bounce. Update Bounce, then restore it.',
    );
  }

  let hasAccounts = false;
  let migrated = false;
  let liveSize = 0;
  if (await hasBounceData(config.databaseUrl)) {
    // A restore fills the tables that are there. Under a database a newer Bounce has
    // migrated, that would leave this version's rows in that version's schema, with its
    // data migrations never applied to them.
    const { latestMigration, users, size } = await databaseInfo(config.databaseUrl);
    if ((latestMigration ?? 0) > known) {
      throw new BackupError(
        'This server’s database was migrated by a newer version of Bounce than the one ' +
          'running. Restore with that version, or start this one on an empty database first ' +
          '(see “Going back after a bad update” in docs/backups.md).',
      );
    }
    hasAccounts = users > 0;
    migrated = latestMigration === known;
    liveSize = size ?? 0;
  }

  // A copy of the database that a killed restore left would take the room this one needs.
  await dropLeftScratch(config.databaseUrl).catch((error: unknown) =>
    console.error('Could not remove what an interrupted restore left', error),
  );
  // The disk is often the database's too, and a Postgres without room stops. The backup's data is
  // there three times at most: in the scratch database, as text, and in the tables, whose old rows
  // stay until the end. Postgres's log of it all, which it keeps for Electric until the end, and
  // what Electric's slot sets aside take up to four times its size again. The safety backup comes
  // on top.
  const dumpSize = manifest.files[DATABASE]!.size;
  const size = manifest.database.size ?? EMPTY_DATABASE + DUMP_RATIO * dumpSize;
  const needed = dumpSize + 7 * size + liveSize;
  // What has to be free, with the part that must stay so.
  const free = Math.ceil((needed + SPACE_MARGIN) / 1024 / 1024);
  await mkdir(config.backupsDir, { recursive: true, mode: 0o700 });
  if (checkSpace) {
    await requireRoom(
      config.backupsDir,
      needed,
      `Restoring needs about ${free} MB of free space for a while, and the server has less.`,
    );
  }

  let safetyBackup: string | null = null;

  const work = await workDir(config.backupsDir);
  try {
    const dumpFile = join(work, DATABASE);
    await extractFile(archive, DATABASE, dumpFile);
    await restoreDatabase(config.databaseUrl, dumpFile, {
      workDir: work,
      migrationsFolder: config.migrationsFolder,
      migrated,
      // Every ring is as of the backup, and may have rung since. Cleared on the way in, none
      // can ring again if working them out below fails.
      prepare: (scratch) => scratch`UPDATE reminders SET fire_at = NULL`,
      // Only once the backup has proved good: one that fails must not push out the copies from
      // before the restores that worked.
      beforeReplace: async () => {
        if (hasAccounts) safetyBackup = await createBackup(config, { kind: 'pre-restore' });
      },
    });
  } finally {
    await rm(work, { recursive: true, force: true });
  }
  // The data is in. An old copy that cannot be removed does not make that a failure.
  await pruneBackups(config.backupsDir, 'pre-restore', SAFETY_BACKUPS_KEPT).catch(
    (error: unknown) => console.error('Could not remove older backups', error),
  );
  const warning = (await rescheduleRestored(config.databaseUrl))
    ? null
    : 'Reminders could not be scheduled again, so each stays quiet until its tracker next changes.';

  return { manifest, safetyBackup, warning };
}

/**
 * Works out when the restored reminders ring, from the present: a ring that passed since the
 * backup is dropped rather than repeated. Says whether it could; the data is restored either way.
 */
async function rescheduleRestored(url: string) {
  let sql: Awaited<ReturnType<typeof connect>> | null = null;
  try {
    sql = await connect(url);
    await rescheduleEverything(drizzle(sql, { schema, casing: 'snake_case' }), new Date());
    return true;
  } catch (error) {
    console.error('Could not schedule the restored reminders', error);
    return false;
  } finally {
    await sql?.end().catch(() => {});
  }
}
