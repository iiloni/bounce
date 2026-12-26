import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { parseBackupFileName } from '@bounce/shared';
import { createBackup } from './operations';
import { databaseInfo, hasBounceData, latestKnownMigration } from './postgres';
import {
  type BackupConfig,
  destinationStatus,
  listBackups,
  pruneBackups,
  readLastVersion,
  readUpdateState,
  writeLastVersion,
  writeUpdateState,
} from './store';

// A host script may back up (`create --kind update`) just before it replaces the server, which
// should not add a second backup of the same data.
const FRESH_MS = 15 * 60 * 1000;
/** What an image without a release notes, so that a release that runs after it is seen to have. */
const UNRELEASED = 'unreleased';

/**
 * What ran here last. `earlierRan` is true after a release that notes only its version, and so
 * leaves no trace of a second start: what `update.json` says is then from before it.
 */
async function lastRun({ backupsDir }: BackupConfig) {
  const state = await readUpdateState(backupsDir);
  const last = await readLastVersion(backupsDir);
  const version = last.version ?? state.version;
  return { ...state, version, notedAt: last.notedAt, earlierRan: version !== state.version };
}

/** The update this start would make, or null when it makes none or there is nothing to lose. */
async function pendingUpdate(config: BackupConfig) {
  if (!(await hasBounceData(config.databaseUrl))) return null;
  const { latestMigration } = await databaseInfo(config.databaseUrl);
  const known = await latestKnownMigration(config.migrationsFolder);
  const { version } = await lastRun(config);
  const isNewRelease = Boolean(
    config.appVersion && version !== null && version !== config.appVersion,
  );
  if ((latestMigration ?? 0) >= known && !isNewRelease) return null;
  return `${latestMigration ?? 0} to ${known}, ${version || 'no release'} to ${config.appVersion ?? 'no release'}`;
}

/** The backup this data has already, so that a server restarted over and over makes one. */
async function existingBackup(config: BackupConfig, update: string, now: number) {
  const { made, finishedAt, notedAt, earlierRan } = await lastRun(config);
  const traced = finishedAt !== null && !earlierRan;
  if (traced && made?.update === update && existsSync(join(config.backupsDir, made.name))) {
    return made.name;
  }
  const recent = (await listBackups(config)).find(
    ({ kind, problem }) => kind === 'update' && problem === null,
  );
  const madeAt = recent && parseBackupFileName(recent.name)?.createdAt.getTime();
  // One from before the last start was made for that, and this data has changed since.
  const startedAt = Math.max(finishedAt ? Date.parse(finishedAt) : 0, earlierRan ? notedAt : 0);
  if (!madeAt || madeAt <= startedAt) return null;
  return now - madeAt < FRESH_MS ? recent.name : null;
}

/**
 * Backs up the database before a new version first touches it: when migrations are waiting, or
 * when this release is not the one that ran last. It runs at startup, ahead of the migrations, so
 * it covers every way of updating without anyone remembering to. Returns the backup's name, or
 * null when it made none. A backup that fails throws, which keeps the server from starting.
 */
export async function backUpBeforeUpdate(config: BackupConfig, keep: number, now = Date.now()) {
  const update = await pendingUpdate(config);
  if (update === null) return null;
  const remember = async (name: string) => {
    const state = await readUpdateState(config.backupsDir);
    await writeUpdateState(config.backupsDir, { ...state, made: { name, update } }).catch(() => {});
  };
  const existing = await existingBackup(config, update, now);
  if (existing) return remember(existing).then(() => null);

  if (!(await destinationStatus(config)).persistent) {
    console.warn(
      `${config.backupsDir} is inside the container: this backup is deleted when the container ` +
        'is replaced. Mount a volume there (see docs/backups.md).',
    );
  }
  const name = await createBackup(config, { kind: 'update' });
  await remember(name);
  await pruneBackups(config.backupsDir, 'update', keep);
  return name;
}

/**
 * Notes that the server has started on this version: from here on its data changes. At every
 * start, since nothing else tells one that migrated from one that did not without a release.
 */
export async function finishUpdate(config: BackupConfig, now = new Date()) {
  const last = await readLastVersion(config.backupsDir);
  const version = config.appVersion ?? UNRELEASED;
  if (version !== last.version) {
    await writeLastVersion(config.backupsDir, version).catch(() => {});
  }
  const finished = { version, made: null, finishedAt: now.toISOString() };
  await writeUpdateState(config.backupsDir, finished).catch(() => {});
}
