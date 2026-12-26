import { randomUUID } from 'node:crypto';
import { createWriteStream, existsSync } from 'node:fs';
import {
  access,
  constants,
  mkdir,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  statfs,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { type Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  type BackupItem,
  type BackupKind,
  type BackupOverview,
  backupFileName,
  backupScheduleSchema,
  DEFAULT_BACKUP_SCHEDULE,
  parseBackupFileName,
} from '@bounce/shared';
import { z } from 'zod';
import { openArchive, secretFingerprint, verifyArchive } from './archive';
import { BackupError } from './errors';
import { latestKnownMigration } from './postgres';

/** Where a server's state lives and what its backups are checked against. */
export type BackupConfig = {
  databaseUrl: string;
  backupsDir: string;
  migrationsFolder: string;
  secret: string;
  appVersion: string | null;
};

const WORK = '.tmp';
const SCHEDULE = 'schedule.json';
const UPDATE_STATE = 'update.json';
/**
 * The release that last started. In a file of its own, as releases before `update.json` keep it, so
 * that going back to one of those and forward again counts as the updates they are.
 */
const LAST_VERSION = '.last-version';
/** What backups, uploads and restores leave free: the disk is often the database's too. */
export const SPACE_MARGIN = 64 * 1024 * 1024;
const STALE_WORK_MS = 6 * 60 * 60 * 1000;

/**
 * A private directory for one operation's intermediate files, inside the backups directory
 * so a finished archive moves into place with a rename. The caller removes it.
 */
export async function workDir(backupsDir: string) {
  const dir = join(backupsDir, WORK, randomUUID());
  await mkdir(dir, { recursive: true, mode: 0o700 });
  return dir;
}

/** Removes what an interrupted backup or restore left behind. */
export async function clearStaleWork(backupsDir: string, now = Date.now()) {
  const root = join(backupsDir, WORK);
  for (const name of await readdir(root).catch(() => [])) {
    const info = await stat(join(root, name)).catch(() => null);
    if (info && now - info.mtimeMs > STALE_WORK_MS) {
      await rm(join(root, name), { recursive: true, force: true });
    }
  }
}

/** The path of a backup by name. Names that are not backup file names never reach the disk. */
export function backupPath(backupsDir: string, name: string) {
  if (!parseBackupFileName(name)) throw new BackupError('There is no such backup.');
  return join(backupsDir, name);
}

/** A name for a new backup that no file has yet. */
export async function freeBackupName(backupsDir: string, kind: BackupKind, createdAt: Date) {
  for (let copy = 0; ; copy++) {
    const name = backupFileName(kind, createdAt, copy);
    if (!existsSync(join(backupsDir, name))) return name;
  }
}

const described = new Map<string, { size: number; mtimeMs: number; item: BackupItem }>();

/**
 * What the admin sees of one backup. Its kind and time come from the file name, which is
 * what retention goes by; the rest from its manifest, read once per file.
 */
export async function describeBackup(config: BackupConfig, name: string): Promise<BackupItem> {
  const path = backupPath(config.backupsDir, name);
  const info = await stat(path).catch(() => null);
  if (!info?.isFile()) throw new BackupError('There is no such backup.');
  const cached = described.get(name);
  if (cached && cached.size === info.size && cached.mtimeMs === info.mtimeMs) return cached.item;

  const named = parseBackupFileName(name)!;
  let item: BackupItem;
  try {
    const { manifest } = await openArchive(path);
    const known = await latestKnownMigration(config.migrationsFolder);
    item = {
      name,
      kind: named.kind,
      createdAt: manifest.createdAt,
      size: info.size,
      appVersion: manifest.appVersion,
      users: manifest.database.users,
      trackers: manifest.database.trackers,
      secretMatches: manifest.secretFingerprint === secretFingerprint(config.secret),
      problem:
        (manifest.database.latestMigration ?? 0) > known
          ? 'Made by a newer version of Bounce. Update Bounce to restore it.'
          : null,
    };
  } catch (error) {
    if (!(error instanceof BackupError)) throw error;
    item = {
      name,
      kind: named.kind,
      createdAt: named.createdAt.toISOString(),
      size: info.size,
      appVersion: null,
      users: 0,
      trackers: 0,
      secretMatches: true,
      problem: error.message,
    };
  }
  described.set(name, { size: info.size, mtimeMs: info.mtimeMs, item });
  return item;
}

async function backupNames(backupsDir: string) {
  const names = await readdir(backupsDir).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  return names.filter((name) => parseBackupFileName(name));
}

/** The backups in the directory, newest first. */
export async function listBackups(config: BackupConfig): Promise<BackupItem[]> {
  const names = await backupNames(config.backupsDir);
  for (const name of described.keys()) if (!names.includes(name)) described.delete(name);
  const items: BackupItem[] = [];
  for (const name of names) {
    // A file removed between the listing and the read is simply gone.
    const item = await describeBackup(config, name).catch(() => null);
    if (item) items.push(item);
  }
  return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function deleteBackup(backupsDir: string, name: string) {
  const path = backupPath(backupsDir, name);
  if (!existsSync(path)) throw new BackupError('There is no such backup.');
  await rm(path);
}

/** Without its ending, a second backup made in one second (`…-1`) sorts after the first. */
const sortName = (name: string) => name.replace(/\.zip$/, '');

/**
 * Keeps the newest `keep` backups of one kind and removes the older ones. Other kinds are
 * never touched, so a scheduled backup's retention cannot delete one made by hand.
 */
export async function pruneBackups(backupsDir: string, kind: BackupKind, keep: number) {
  const names = (await backupNames(backupsDir))
    .filter((name) => parseBackupFileName(name)?.kind === kind)
    .sort((a, b) => sortName(b).localeCompare(sortName(a), 'en', { numeric: true }));
  const removed = names.slice(Math.max(0, keep));
  for (const name of removed) await rm(join(backupsDir, name), { force: true });
  return removed;
}

const NO_ROOM = 'There is not enough free space for this backup.';

/** What fits beside the backups with the margin left free, in bytes. */
async function room(backupsDir: string) {
  const space = await statfs(backupsDir);
  return space.bavail * space.bsize - SPACE_MARGIN;
}

/** Refuses what would fill the disk, before it starts. */
export async function requireRoom(backupsDir: string, bytes: number, message = NO_ROOM) {
  if (bytes > (await room(backupsDir))) throw new BackupError(message);
}

/** Does work that writes a file of unknown size, and stops it before it fills the disk. */
export async function whileRoom<T>(backupsDir: string, work: (signal: AbortSignal) => Promise<T>) {
  await requireRoom(backupsDir, 0);
  const full = new AbortController();
  const watch = setInterval(() => {
    requireRoom(backupsDir, 0).catch((error: unknown) => {
      if (error instanceof BackupError) full.abort(error);
    });
  }, 100);
  try {
    const done = await work(full.signal);
    full.signal.throwIfAborted();
    return done;
  } catch (error) {
    throw full.signal.aborted ? full.signal.reason : error;
  } finally {
    clearInterval(watch);
  }
}

/** Stops a file that says nothing of its size, or lies, before it fills the disk. */
function atMost(bytes: number) {
  let seen = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      seen += chunk.byteLength;
      if (seen > bytes) callback(new BackupError(NO_ROOM));
      else callback(null, chunk);
    },
  });
}

/**
 * Takes in an archive from elsewhere (an upload, or a file given to the CLI) once every file
 * in it matches its checksum. `length` is its size, as far as it is known.
 */
export async function importBackup(config: BackupConfig, source: Readable, length = 0) {
  const work = await workDir(config.backupsDir);
  try {
    await requireRoom(config.backupsDir, length);
    const file = join(work, 'import.zip');
    await pipeline(
      source,
      atMost(await room(config.backupsDir)),
      createWriteStream(file, { mode: 0o600 }),
    );
    const { manifest } = await verifyArchive(file);
    const name = await freeBackupName(config.backupsDir, 'upload', new Date(manifest.createdAt));
    await rename(file, join(config.backupsDir, name));
    return name;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/** Whether a directory is a mount of its own: in a container, a volume rather than its layer. */
async function isMountPoint(dir: string) {
  try {
    const target = await realpath(dir);
    const mounts = await readFile('/proc/self/mountinfo', 'utf8');
    return mounts.split('\n').some((line) => {
      const mounted = line.split(' ')[4];
      return mounted && mounted !== '/' && (target === mounted || target.startsWith(`${mounted}/`));
    });
  } catch {
    return true;
  }
}

export async function destinationStatus(
  config: BackupConfig,
): Promise<BackupOverview['destination']> {
  await mkdir(config.backupsDir, { recursive: true, mode: 0o700 }).catch(() => {});
  const space = await statfs(config.backupsDir).catch(() => null);
  const writable = await access(config.backupsDir, constants.W_OK).then(
    () => true,
    () => false,
  );
  return {
    freeBytes: space && writable ? space.bavail * space.bsize : null,
    // Postgres may be on another host; only the operator can verify disk separation.
    sameDiskAsData: true,
    // Outside a container the directory is as lasting as any other.
    persistent: !existsSync('/.dockerenv') || (await isMountPoint(config.backupsDir)),
  };
}

const scheduleStateSchema = z.object({
  schedule: backupScheduleSchema,
  /** The local date of the last scheduled run, so each day's backup runs once. */
  lastRunDate: z.string().nullable(),
  /** False when nothing ran on that date: the schedule was set after its time had passed. */
  ran: z.boolean().optional(),
});
export type ScheduleState = z.infer<typeof scheduleStateSchema>;

/**
 * The schedule lives beside the backups rather than in the database, so restoring a backup
 * does not put back the schedule of the day it was made.
 */
export async function readSchedule(backupsDir: string): Promise<ScheduleState> {
  try {
    return scheduleStateSchema.parse(
      JSON.parse(await readFile(join(backupsDir, SCHEDULE), 'utf8')),
    );
  } catch {
    return { schedule: DEFAULT_BACKUP_SCHEDULE, lastRunDate: null };
  }
}

export const writeSchedule = (backupsDir: string, state: ScheduleState) =>
  writeState(backupsDir, SCHEDULE, state);

const writeState = (backupsDir: string, file: string, state: unknown) =>
  writeNote(backupsDir, file, `${JSON.stringify(state, null, 2)}\n`);

/** Writes what the server remembers beside its backups, whole or not at all. */
async function writeNote(backupsDir: string, file: string, text: string) {
  await mkdir(backupsDir, { recursive: true, mode: 0o700 });
  const temporary = join(backupsDir, `.${file}.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, text, { mode: 0o600 });
    await rename(temporary, join(backupsDir, file));
  } finally {
    // A full disk leaves one behind at every try, and a server may start over and over.
    await rm(temporary, { force: true });
  }
}

const updateStateSchema = z.object({
  /** What `.last-version` said when the last update was done. */
  version: z.string().nullable(),
  /** The backup made before the update under way, and what that update is. */
  made: z.object({ name: z.string(), update: z.string() }).nullable(),
  /** When the last update was done. A backup from before then was of the data before it. */
  finishedAt: z.iso.datetime().nullable(),
});
export type UpdateState = z.infer<typeof updateStateSchema>;

/** What startup has to remember about updates and the backups before them (`beforeUpdate.ts`). */
export async function readUpdateState(backupsDir: string): Promise<UpdateState> {
  try {
    return updateStateSchema.parse(
      JSON.parse(await readFile(join(backupsDir, UPDATE_STATE), 'utf8')),
    );
  } catch {
    return { version: null, made: null, finishedAt: null };
  }
}

export const writeUpdateState = (backupsDir: string, state: UpdateState) =>
  writeState(backupsDir, UPDATE_STATE, state);

/**
 * The release that last started, and when that was noted: a release notes itself only once. Null
 * when none did. Empty is one that had no room to write it down, as earlier releases leave it.
 */
export async function readLastVersion(backupsDir: string) {
  const file = join(backupsDir, LAST_VERSION);
  const version = await readFile(file, 'utf8').then(
    (text) => text.trim(),
    () => null,
  );
  const notedAt = await stat(file).then(
    ({ mtimeMs }) => mtimeMs,
    () => 0,
  );
  return { version, notedAt };
}

export const writeLastVersion = (backupsDir: string, version: string) =>
  writeNote(backupsDir, LAST_VERSION, `${version}\n`);
