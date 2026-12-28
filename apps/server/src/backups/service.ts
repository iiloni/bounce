import type { BackupOverview, BackupSchedule } from '@bounce/shared';
import { backupDay, backupDueDate, latestBackupDay } from '@bounce/shared';
import { eq, isNull } from 'drizzle-orm';
import postgres from 'postgres';
import type { AuthSession } from '../auth';
import { db } from '../db/client';
import * as schema from '../db/schema';
import { forgetVapidKeys } from '../push';
import { pauseReminders } from '../reminders/scheduler';
import { backupConfig } from './config';
import { BackupError } from './errors';
import { createBackup, restoreBackup } from './operations';
import { dropLeftScratch } from './postgres';
import {
  backupPath,
  clearStaleWork,
  describeBackup,
  destinationStatus,
  listBackups,
  pruneBackups,
  readSchedule,
  type ScheduleState,
  writeSchedule,
} from './store';

/**
 * The running server's backups: one backup or restore at a time, what the last ones came
 * to, and the daily schedule. The work itself is in `operations.ts`, which the CLI shares.
 */
let running: BackupOverview['running'] = null;
let onEnd = () => {};
let lastBackup: BackupOverview['lastBackup'] = null;
let lastRestore: BackupOverview['lastRestore'] = null;

/** While true the API turns requests away (see `app.ts`): a restore replaces every table. */
export const isRestoring = () => running?.kind === 'restore';
export const isBusy = () => running !== null;
/** When the backup or restore under way started. */
export const startedAt = () => running?.startedAt ?? null;

/**
 * Postgres can take a minute to let go of a restore that was cut off, and until then its copy of the
 * data counts as in use. So the server looks for one in the first minutes after a start, and after
 * each restore of its own, whose connection may have been lost before it could clear up.
 */
const LOOKS = 5;
let looksLeft = 0;
let looking: Promise<void> | null = null;
/** Why the last look failed, which a pooler that refuses for good would say each minute. */
let lookFailure = '';

/**
 * An answer from Postgres, other than that it is stopping, starting or full, or from a pooler such as
 * PgBouncer that it is out of reach.
 */
const isRefusal = (error: unknown) =>
  error instanceof postgres.PostgresError && !/^(08|53|57)/.test(error.code);

function lookForLeftScratch() {
  if (running || looking || looksLeft === 0) return;
  looksLeft -= 1;
  looking = dropLeftScratch(backupConfig.databaseUrl)
    .then(() => {
      lookFailure = '';
    })
    .catch((error: unknown) => {
      // Postgres may be away for longer, as after a full disk. What it refuses, it will again.
      if (!isRefusal(error)) looksLeft += 1;
      if (String(error) === lookFailure) return;
      lookFailure = String(error);
      console.error('Could not remove what an interrupted restore left', error);
    })
    .finally(() => {
      looking = null;
    });
}

export const BUSY = 'A backup or restore is already running.';

function begin(kind: 'backup' | 'restore') {
  if (running) throw new BackupError(BUSY);
  running = { kind, startedAt: new Date().toISOString() };
}

function end() {
  running = null;
  onEnd();
}

const reason = (error: unknown) =>
  error instanceof BackupError ? error.message : 'It failed unexpectedly. See the server log.';

/** Ends a scheduled backup that a stop came before. The next start makes it, so nothing failed. */
const NOT_BEGUN = new BackupError('The server stopped before the backup began.');

/**
 * Claims the server before its first await, so a caller can tell at once that it started.
 * `first` runs once the server is claimed.
 */
export async function runBackup(
  kind: 'manual' | 'scheduled',
  keep?: number,
  first?: () => Promise<void>,
) {
  begin('backup');
  try {
    await looking;
    await first?.();
    const name = await createBackup(backupConfig, { kind });
    if (keep) await pruneBackups(backupConfig.backupsDir, kind, keep);
    lastBackup = { finishedAt: new Date().toISOString(), name, error: null };
    return name;
  } catch (error) {
    if (error === NOT_BEGUN) throw error;
    if (!(error instanceof BackupError)) console.error('Backup failed', error);
    lastBackup = { finishedAt: new Date().toISOString(), name: null, error: reason(error) };
    throw error;
  } finally {
    end();
  }
}

/**
 * Restores a backup in the background and records how it went. The session that asked is
 * put back afterwards when its user is in the restored data, so the admin is not signed out
 * by a backup older than their sign-in.
 *
 * Reminders stop ringing first, once a pass under way has finished, and go on only when the
 * restored ones have been worked out again: none rings from tables being replaced.
 */
export async function runRestore(name: string, session: AuthSession['session'] | null) {
  begin('restore');
  let resume: (() => void) | null = null;
  try {
    resume = await pauseReminders();
    await looking;
    const outcome = await restoreBackup(backupConfig, backupPath(backupConfig.backupsDir, name));
    // The data is in: failing to sign the admin in again does not make that a failure.
    if (session) {
      await keepSession(session).catch((error: unknown) =>
        console.error('Could not keep the session after the restore', error),
      );
    }
    lastRestore = {
      finishedAt: new Date().toISOString(),
      name,
      error: null,
      warning: outcome.warning,
      safetyBackup: outcome.safetyBackup,
    };
  } catch (error) {
    if (!(error instanceof BackupError)) console.error('Restore failed', error);
    lastRestore = {
      finishedAt: new Date().toISOString(),
      name,
      error: reason(error),
      warning: null,
      safetyBackup: null,
    };
  } finally {
    // The restored push keys may be another server's.
    forgetVapidKeys();
    resume?.();
    looksLeft = LOOKS;
    end();
  }
}

async function keepSession(session: AuthSession['session']) {
  const [owner] = await db
    .select({ id: schema.user.id })
    .from(schema.user)
    .where(eq(schema.user.id, session.userId));
  if (owner) await db.insert(schema.session).values(session).onConflictDoNothing();
}

export async function backupOverview(): Promise<BackupOverview> {
  // Taken before the disk is read: work that finishes meanwhile is then still running here,
  // and work said to be done has its files in the listing, never a finished backup missing.
  const status = { running, lastBackup, lastRestore };
  return {
    backups: await listBackups(backupConfig),
    current: {
      users: await db.$count(schema.user),
      trackers: await db.$count(schema.trackers, isNull(schema.trackers.deletedAt)),
    },
    destination: await destinationStatus(backupConfig),
    schedule: (await readSchedule(backupConfig.backupsDir)).schedule,
    ...status,
  };
}

/** A backup that exists and that this server can restore. */
export async function restorableBackup(name: string) {
  const item = await describeBackup(backupConfig, name);
  if (item.problem) throw new BackupError(item.problem);
  return item;
}

let scheduleChanged: Promise<unknown> = Promise.resolve();

/**
 * Changes what `schedule.json` holds, one change at a time and from what it holds by then: an admin
 * can save the schedule while a scheduled backup notes its day. Null leaves the file as it is.
 */
function changeSchedule(change: (previous: ScheduleState) => ScheduleState | null) {
  const changed = scheduleChanged.then(async () => {
    const next = change(await readSchedule(backupConfig.backupsDir));
    if (next) await writeSchedule(backupConfig.backupsDir, next);
  });
  scheduleChanged = changed.catch(() => {});
  return changed;
}

export const saveSchedule = (schedule: BackupSchedule, now = new Date()) =>
  changeSchedule((previous) => withSchedule(previous, schedule, now));

function withSchedule(previous: ScheduleState, schedule: BackupSchedule, now: Date): ScheduleState {
  const before = previous.schedule;
  const moved =
    (schedule.enabled && !before.enabled) ||
    schedule.time !== before.time ||
    schedule.timeZone !== before.timeZone;
  // Turning the schedule on, or moving its time, starts it the next time that time comes rather
  // than at once. Any other change leaves a backup that is still due due.
  const latest = latestBackupDay(schedule, now);
  // Today's has run already when its time moves to later today.
  const ranToday = previous.ran !== false && previous.lastRunDate === backupDay(schedule, now).date;
  const lastRun =
    moved && !ranToday
      ? { lastRunDate: latest, ran: false }
      : { lastRunDate: previous.lastRunDate, ran: previous.ran };
  return { schedule, ...lastRun };
}

/** Set once the server stops: a backup started then would be cut off, and its day lost. */
let ending = false;
/** The run last tried, for when a folder that cannot be written to cannot keep it either. */
let attempted = '';

export async function runDueBackup(now = new Date()) {
  const state = await readSchedule(backupConfig.backupsDir);
  const due = backupDueDate(state.schedule, state.lastRunDate, now);
  const { time, timeZone, keep } = state.schedule;
  const run = `${due} ${time} ${timeZone}`;
  if (ending || !due || run === attempted || isBusy()) return;
  attempted = run;
  // Recorded first, so a backup that fails is reported once rather than retried each minute,
  // and only once the server is claimed, so a manual backup cannot take the day's turn.
  const name = await runBackup('scheduled', keep, async () => {
    // It can have waited until now for a look at what a restore left.
    if (ending) throw NOT_BEGUN;
    // What is wrong with the folder is for the backup itself to say.
    await changeSchedule((latest) =>
      // One turned off meanwhile looks like one that cannot be read, which must not be written back.
      // One whose time was moved has a last run of its own.
      latest.schedule.enabled && latest.lastRunDate === state.lastRunDate
        ? { ...latest, lastRunDate: due, ran: true }
        : null,
    ).catch(() => {});
    if (!ending) return;
    await changeSchedule((latest) =>
      // Only the note itself: the schedule can have changed since.
      latest.schedule.enabled && latest.ran && latest.lastRunDate === due
        ? { ...latest, lastRunDate: state.lastRunDate, ran: state.ran }
        : null,
    ).catch(() => {});
    throw NOT_BEGUN;
  });
  console.log(`Scheduled backup saved as ${name}`);
}

/** Checks the schedule each minute. A missed day is caught up when the server next runs. */
export function startBackupSchedule() {
  looksLeft = LOOKS;
  ending = false;
  const tick = () => {
    // What a restart cut short is too new to clear away at this start. Work under way is not old
    // before it has taken hours, and then is not to be cleared either.
    if (!isBusy()) clearStaleWork(backupConfig.backupsDir).catch(() => {});
    lookForLeftScratch();
    return runDueBackup().catch((error: unknown) => {
      if (error !== NOT_BEGUN) console.error('Scheduled backup failed', error);
    });
  };
  const timer = setInterval(tick, 60_000).unref();
  void tick();
  const startNoMore = () => {
    ending = true;
    clearInterval(timer);
  };
  return {
    /** For while the last requests are answered, which can still start one by hand. */
    startNoMore,
    /**
     * Waits for a backup or restore under way too. One that takes longer than the server has left
     * is cut off, which leaves the data as docs/backups.md says.
     */
    async stop() {
      startNoMore();
      if (running) await new Promise<void>((resolve) => (onEnd = resolve));
    },
  };
}
