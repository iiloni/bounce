import { access, constants, mkdir, rename, rm, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import type { BackupKind } from '@bounce/shared';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from '../db/schema';
import { rescheduleEverything } from '../lib/reminders';
import { DATABASE, extractFile, type Manifest, verifyArchive, writeArchive } from './archive';
import { BackupError } from './errors';
import {
  databaseInfo,
  dumpDatabase,
  hasBounceData,
  latestKnownMigration,
  restoreDatabase,
} from './postgres';
import { type BackupConfig, clearStaleWork, freeBackupName, pruneBackups, workDir } from './store';

// The database of a moment ago is kept before each restore; these are for undoing one.
const SAFETY_BACKUPS_KEPT = 3;
const SPACE_MARGIN = 32 * 1024 * 1024;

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
    const needed = SPACE_MARGIN;
    const space = await statfs(config.backupsDir);
    if (space.bavail * space.bsize < needed) {
      throw new BackupError('There is not enough free space for this backup.');
    }

    const dumpFile = join(work, DATABASE);
    await dumpDatabase(config.databaseUrl, dumpFile);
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
  /** The database as it was just before, or null on a server that had none. */
  safetyBackup: string | null;
  /** What did not go as it should once the data was back, which the restore did not undo. */
  warning: string | null;
};

/**
 * Puts the server back to a verified backup, and works out its reminders again. Nothing may
 * write to the database meanwhile, nor ring a reminder: the server refuses requests and pauses
 * its reminders during a restore, and the CLI runs with it stopped.
 */
export async function restoreBackup(config: BackupConfig, path: string): Promise<RestoreOutcome> {
  const archive = await verifyArchive(path);
  const { manifest } = archive;
  const known = await latestKnownMigration(config.migrationsFolder);
  if ((manifest.database.latestMigration ?? 0) > known) {
    throw new BackupError(
      'This backup was made by a newer version of Bounce. Update Bounce, then restore it.',
    );
  }

  let safetyBackup: string | null = null;
  if (await hasBounceData(config.databaseUrl)) {
    // A restore fills the tables that are there. Under a database a newer Bounce has
    // migrated, that would leave this version's rows in that version's schema, with its
    // data migrations never applied to them.
    const { latestMigration } = await databaseInfo(config.databaseUrl);
    if ((latestMigration ?? 0) > known) {
      throw new BackupError(
        'This server’s database was migrated by a newer version of Bounce than the one ' +
          'running. Restore with that version, or start this one on an empty database first ' +
          '(see “Going back after a bad update” in docs/backups.md).',
      );
    }
    safetyBackup = await createBackup(config, { kind: 'pre-restore' });
  }

  const work = await workDir(config.backupsDir);
  try {
    const dumpFile = join(work, DATABASE);
    await extractFile(archive, DATABASE, dumpFile);
    // Only once the dump is out: the backup being restored may be the oldest safety backup.
    if (safetyBackup) await pruneBackups(config.backupsDir, 'pre-restore', SAFETY_BACKUPS_KEPT);
    await restoreDatabase(config.databaseUrl, dumpFile, {
      workDir: work,
      migrationsFolder: config.migrationsFolder,
      // Every ring is as of the backup, and may have rung since. Cleared on the way in, none
      // can ring again if working them out below fails.
      prepare: (scratch) => scratch`UPDATE reminders SET fire_at = NULL`,
    });
  } finally {
    await rm(work, { recursive: true, force: true });
  }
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
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    await rescheduleEverything(drizzle(sql, { schema, casing: 'snake_case' }), new Date());
    return true;
  } catch (error) {
    console.error('Could not schedule the restored reminders', error);
    return false;
  } finally {
    await sql.end().catch(() => {});
  }
}
