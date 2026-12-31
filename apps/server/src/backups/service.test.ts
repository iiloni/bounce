import type { BackupItem } from '@bounce/shared';
import { DEFAULT_BACKUP_SCHEDULE } from '@bounce/shared';
import postgres from 'postgres';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';
import { BackupError } from './errors';
import { createBackup, type RestoreOutcome, restoreBackup } from './operations';
import { dropLeftScratch } from './postgres';
import {
  backupOverview,
  isBusy,
  runBackup,
  runDueBackup,
  runRestore,
  saveSchedule,
  startBackupSchedule,
} from './service';
import {
  clearStaleWork,
  destinationStatus,
  listBackups,
  readSchedule,
  type ScheduleState,
  writeSchedule,
} from './store';

vi.mock('../db/client', async (actual) => ({
  ...(await actual<typeof import('../db/client')>()),
  db: { $count: vi.fn(async () => 0) },
}));
vi.mock('./postgres', async (actual) => ({
  ...(await actual<typeof import('./postgres')>()),
  dropLeftScratch: vi.fn(async () => {}),
}));
vi.mock('./operations', () => ({ createBackup: vi.fn(), restoreBackup: vi.fn() }));
vi.mock('./store', async (actual) => ({
  ...(await actual<typeof import('./store')>()),
  listBackups: vi.fn(),
  destinationStatus: vi.fn(),
  readSchedule: vi.fn(async () => ({ schedule: DEFAULT_BACKUP_SCHEDULE, lastRunDate: null })),
  writeSchedule: vi.fn(async () => {}),
  clearStaleWork: vi.fn(async () => {}),
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const item = (name: string): BackupItem => ({
  name,
  kind: 'manual',
  createdAt: '2026-10-01T03:04:05.000Z',
  size: 1,
  appVersion: null,
  users: 1,
  trackers: 0,
  secretMatches: true,
  problem: null,
});

const destination = { freeBytes: 1, sameDiskAsData: true, persistent: true };

beforeEach(() => {
  vi.mocked(destinationStatus).mockResolvedValue(destination);
});

describe('backupOverview', () => {
  it('still says a backup is running when it finishes while the disk is read', async () => {
    const archive = deferred<string>();
    vi.mocked(createBackup).mockReturnValueOnce(archive.promise);
    const backup = runBackup('manual');

    // The listing is read before the archive is in place, and the backup ends meanwhile.
    const listing = deferred<BackupItem[]>();
    vi.mocked(listBackups).mockReturnValueOnce(listing.promise);
    const polled = backupOverview();
    archive.resolve('bounce-backup-2026-10-01_03-04-05-manual.zip');
    await backup;
    expect(isBusy()).toBe(false);
    listing.resolve([]);

    const torn = await polled;
    expect(torn.backups).toEqual([]);
    expect(torn.running).toMatchObject({ kind: 'backup' });
    expect(torn.lastBackup).toBeNull();

    // The next poll sees it done, with its archive listed.
    vi.mocked(listBackups).mockResolvedValueOnce([
      item('bounce-backup-2026-10-01_03-04-05-manual.zip'),
    ]);
    const done = await backupOverview();
    expect(done.running).toBeNull();
    expect(done.lastBackup).toMatchObject({
      name: 'bounce-backup-2026-10-01_03-04-05-manual.zip',
      error: null,
    });
    expect(done.backups.map(({ name }) => name)).toEqual([done.lastBackup!.name]);
  });

  it('still says a restore is running when it finishes while the disk is read', async () => {
    const outcome = deferred<RestoreOutcome>();
    vi.mocked(restoreBackup).mockReturnValueOnce(outcome.promise);
    const restore = runRestore('bounce-backup-2026-10-01_03-04-05-manual.zip', null);

    const place = deferred<typeof destination>();
    vi.mocked(listBackups).mockResolvedValueOnce([]);
    vi.mocked(destinationStatus).mockReturnValueOnce(place.promise);
    const polled = backupOverview();
    outcome.resolve({
      manifest: {} as RestoreOutcome['manifest'],
      safetyBackup: 'bounce-backup-2026-10-02_03-04-05-pre-restore.zip',
      warning: null,
    });
    await restore;
    expect(isBusy()).toBe(false);
    place.resolve(destination);

    const torn = await polled;
    expect(torn.running).toMatchObject({ kind: 'restore' });
    expect(torn.lastRestore).toBeNull();
  });
});

describe('the daily schedule', () => {
  const schedule = { enabled: true, time: '23:30', timeZone: 'UTC', keep: 7 };

  it('starts the next time its time comes, and never twice in a day', async () => {
    const saved = async (
      before: Partial<typeof schedule>,
      lastRunDate: string | null,
      at: string,
    ) => {
      vi.mocked(readSchedule).mockResolvedValueOnce({
        schedule: { ...schedule, ...before },
        lastRunDate,
      });
      await saveSchedule(schedule, new Date(at));
      return vi.mocked(writeSchedule).mock.lastCall![1].lastRunDate;
    };
    // Turned on in the morning: due tonight, and not for the night before.
    expect(await saved({ enabled: false }, null, '2026-10-05T08:00:00Z')).toBe('2026-10-04');
    expect(await saved({ enabled: false }, '2026-01-01', '2026-10-05T23:45:00Z')).toBe(
      '2026-10-05',
    );
    // Moved to tonight after today's has run.
    expect(await saved({ time: '03:00' }, '2026-10-05', '2026-10-05T08:00:00Z')).toBe('2026-10-05');
    // Turned on after today's time, and then moved to tonight: nothing has run today.
    vi.mocked(readSchedule).mockResolvedValueOnce({
      schedule: { ...schedule, time: '03:00', enabled: false },
      lastRunDate: null,
    });
    await saveSchedule({ ...schedule, time: '03:00' }, new Date('2026-10-05T08:00:00Z'));
    vi.mocked(readSchedule).mockResolvedValueOnce(vi.mocked(writeSchedule).mock.lastCall![1]);
    await saveSchedule(schedule, new Date('2026-10-05T08:01:00Z'));
    expect(vi.mocked(writeSchedule).mock.lastCall![1].lastRunDate).toBe('2026-10-04');
    // Another change leaves last night's, which was missed, due.
    expect(await saved({ keep: 3 }, '2026-10-03', '2026-10-05T08:00:00Z')).toBe('2026-10-03');
  });

  it('tries a day once, also when it cannot note that', async () => {
    vi.mocked(readSchedule).mockResolvedValue({ schedule, lastRunDate: '2026-10-03' });
    vi.mocked(writeSchedule).mockRejectedValue(new Error('EROFS'));
    vi.mocked(createBackup).mockReset();
    vi.mocked(createBackup).mockRejectedValue(new BackupError('The server cannot write there.'));
    await expect(runDueBackup(new Date('2026-10-05T07:00:00Z'))).rejects.toThrow(/cannot write/);
    await runDueBackup(new Date('2026-10-05T07:01:00Z'));
    expect(createBackup).toHaveBeenCalledTimes(1);
    vi.mocked(listBackups).mockResolvedValueOnce([]);
    expect((await backupOverview()).lastBackup?.error).toBe('The server cannot write there.');
    // The next day has its own turn.
    await expect(runDueBackup(new Date('2026-10-05T23:30:00Z'))).rejects.toThrow(/cannot write/);
  });
});

it('keeps looking for what a killed operation left, but not while one is at work', async () => {
  vi.mocked(readSchedule).mockResolvedValue({
    schedule: DEFAULT_BACKUP_SCHEDULE,
    lastRunDate: null,
  });
  vi.useFakeTimers();
  try {
    startBackupSchedule();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    const looked = vi.mocked(clearStaleWork).mock.calls.length;
    expect(looked).toBeGreaterThan(5);

    const archive = deferred<string>();
    vi.mocked(createBackup).mockReset();
    vi.mocked(createBackup).mockReturnValueOnce(archive.promise);
    const backup = runBackup('manual');
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(clearStaleWork).toHaveBeenCalledTimes(looked);
    archive.resolve('bounce-backup-2026-10-01_03-04-05-manual.zip');
    await backup;
  } finally {
    vi.clearAllTimers();
    vi.useRealTimers();
  }
});

describe('clearing up after a restore that was cut off', () => {
  const NAME = 'bounce-backup-2026-10-01_03-04-05-manual.zip';
  const outcome: RestoreOutcome = {
    manifest: {} as RestoreOutcome['manifest'],
    safetyBackup: null,
    warning: null,
  };
  const looks = () => vi.mocked(dropLeftScratch).mock.calls.length;
  const minutes = (count: number) => vi.advanceTimersByTimeAsync(count * 60_000);

  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(dropLeftScratch).mockReset().mockResolvedValue();
    vi.mocked(createBackup).mockReset();
    vi.mocked(restoreBackup).mockReset();
    vi.mocked(writeSchedule).mockReset().mockResolvedValue();
    vi.mocked(readSchedule).mockResolvedValue({
      schedule: DEFAULT_BACKUP_SCHEDULE,
      lastRunDate: null,
    });
  });
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it('looks again in the minutes after a start, and then no more', async () => {
    startBackupSchedule();
    expect(looks()).toBe(1);
    await minutes(2);
    expect(looks()).toBe(3);
    await minutes(60);
    expect(looks()).toBe(5);
  });

  it('does not count the times that Postgres could not be asked', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(dropLeftScratch).mockRejectedValue(new Error('connect ECONNREFUSED'));
    startBackupSchedule();
    await minutes(10);
    expect(looks()).toBe(11);
    // Said once, not each minute.
    expect(logged).toHaveBeenCalledTimes(1);
    logged.mockRestore();
    vi.mocked(dropLeftScratch).mockResolvedValue();
    await minutes(60);
    expect(looks()).toBe(16);
  });

  it('counts the times that Postgres refused, which it would each minute from then on', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const answer = (code: string) =>
      Object.assign(Object.create(postgres.PostgresError.prototype), { code }) as Error;
    // Still starting, or out of reach of a pooler, and then a database that this user may not drop.
    for (const code of ['57P03', '08P01'])
      vi.mocked(dropLeftScratch).mockRejectedValueOnce(answer(code));
    vi.mocked(dropLeftScratch).mockRejectedValue(answer('42501'));
    startBackupSchedule();
    await minutes(60);
    expect(looks()).toBe(7);
    logged.mockRestore();
  });

  it('looks again after a restore here, which may have lost its connection', async () => {
    startBackupSchedule();
    await minutes(60);
    const before = looks();
    vi.mocked(restoreBackup).mockRejectedValueOnce(new BackupError('Connection lost'));
    await runRestore(NAME, null);
    await minutes(60);
    expect(looks()).toBe(before + 5);
  });

  it('does not look while a backup or a restore runs', async () => {
    startBackupSchedule();
    const backup = deferred<string>();
    vi.mocked(createBackup).mockReturnValueOnce(backup.promise);
    const backingUp = runBackup('manual');
    await minutes(10);
    expect(looks()).toBe(1);
    backup.resolve(NAME);
    await backingUp;

    const restore = deferred<RestoreOutcome>();
    vi.mocked(restoreBackup).mockReturnValueOnce(restore.promise);
    const restoring = runRestore(NAME, null);
    await minutes(10);
    expect(looks()).toBe(1);
    restore.resolve(outcome);
    await restoring;
    await minutes(1);
    expect(looks()).toBe(2);
  });

  it('is done before a scheduled backup of the same minute begins', async () => {
    vi.setSystemTime(new Date('2026-10-07T12:00:00Z'));
    vi.mocked(readSchedule).mockResolvedValue({
      schedule: { enabled: true, time: '03:00', timeZone: 'UTC', keep: 7 },
      lastRunDate: '2026-10-06',
      ran: true,
    });
    vi.mocked(createBackup).mockRejectedValue(new BackupError('No.'));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const look = deferred<void>();
    vi.mocked(dropLeftScratch).mockReturnValueOnce(look.promise);
    startBackupSchedule();
    await minutes(0);
    expect(isBusy()).toBe(true);
    expect(createBackup).not.toHaveBeenCalled();
    look.resolve();
    await minutes(0);
    expect(createBackup).toHaveBeenCalledTimes(1);
    expect(isBusy()).toBe(false);
    logged.mockRestore();
  });

  it('is done before the next look, a backup or a restore begins', async () => {
    const look = deferred<void>();
    vi.mocked(dropLeftScratch).mockReturnValueOnce(look.promise);
    startBackupSchedule();
    await minutes(3);
    expect(looks()).toBe(1);

    vi.mocked(restoreBackup).mockResolvedValueOnce(outcome);
    const restoring = runRestore(NAME, null);
    // Claimed at once all the same: requests are turned away, and nothing else can start.
    expect(isBusy()).toBe(true);
    await minutes(1);
    expect(restoreBackup).not.toHaveBeenCalled();
    look.resolve();
    await restoring;
    expect(restoreBackup).toHaveBeenCalledTimes(1);

    const next = deferred<void>();
    vi.mocked(dropLeftScratch).mockReturnValueOnce(next.promise);
    await minutes(1);
    vi.mocked(createBackup).mockResolvedValueOnce(NAME);
    const backingUp = runBackup('manual');
    await minutes(1);
    expect(createBackup).not.toHaveBeenCalled();
    next.resolve();
    expect(await backingUp).toBe(NAME);
  });
});

describe('stopping the server', () => {
  const pause = () => new Promise((resolve) => setTimeout(resolve, 20));
  /** What `schedule.json` holds, which is all that the next start goes by. */
  let file: ScheduleState;
  /** Due since long ago. The time differs in each test, as a run is tried only once. */
  const due = (time: string): ScheduleState => ({
    schedule: { enabled: true, time, timeZone: 'UTC', keep: 7 },
    lastRunDate: '2026-01-01',
    ran: true,
  });
  let logged: MockInstance<typeof console.error>;

  beforeEach(() => {
    logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    file = { schedule: DEFAULT_BACKUP_SCHEDULE, lastRunDate: null };
    vi.mocked(readSchedule)
      .mockReset()
      .mockImplementation(async () => file);
    vi.mocked(writeSchedule)
      .mockReset()
      .mockImplementation(async (_dir, state) => {
        file = state;
      });
    vi.mocked(dropLeftScratch).mockReset().mockResolvedValue();
    vi.mocked(createBackup).mockReset();
    vi.mocked(listBackups).mockReset().mockResolvedValue([]);
  });
  afterEach(() => logged.mockRestore());

  /** Has the next write of the schedule wait, and says when it has begun. */
  function holdWrite() {
    const hold = deferred<void>();
    const begun = deferred<void>();
    vi.mocked(writeSchedule).mockImplementationOnce(async (_dir, state) => {
      begun.resolve();
      await hold.promise;
      file = state;
    });
    return { begun: begun.promise, release: () => hold.resolve() };
  }

  it('waits for a backup under way', async () => {
    const schedule = startBackupSchedule();
    const archive = deferred<string>();
    vi.mocked(createBackup).mockReturnValueOnce(archive.promise);
    const backup = runBackup('manual');
    const stopped = vi.fn();
    const stopping = schedule.stop().then(stopped);
    await pause();
    expect(stopped).not.toHaveBeenCalled();
    archive.resolve('bounce-backup-2026-10-01_03-04-05-manual.zip');
    await backup;
    await stopping;
  });

  it('starts no scheduled backup any more, also not one it was about to', async () => {
    const state = deferred<ScheduleState>();
    vi.mocked(readSchedule).mockReturnValueOnce(state.promise);
    const schedule = startBackupSchedule();
    await schedule.stop();
    // Recorded as run and then cut off, it would be lost.
    state.resolve(due('00:00'));
    await pause();
    expect(createBackup).not.toHaveBeenCalled();
    expect(writeSchedule).not.toHaveBeenCalled();
  });

  it('leaves a scheduled backup that still waits to begin to the next start', async () => {
    const look = deferred<void>();
    vi.mocked(dropLeftScratch).mockReturnValueOnce(look.promise);
    file = due('00:01');
    const before = (await backupOverview()).lastBackup;
    const schedule = startBackupSchedule();
    await pause();
    expect(isBusy()).toBe(true);
    const stopping = schedule.stop();
    look.resolve();
    await stopping;
    await pause();
    expect(createBackup).not.toHaveBeenCalled();
    expect(file).toEqual(due('00:01'));
    // Nothing went wrong, so nothing says so.
    expect(logged).not.toHaveBeenCalled();
    expect((await backupOverview()).lastBackup).toBe(before);
  });

  it('takes back that the day had its backup when it stops just then', async () => {
    file = due('00:02');
    const note = holdWrite();
    const schedule = startBackupSchedule();
    await note.begun;
    const stopping = schedule.stop();
    note.release();
    await stopping;
    expect(createBackup).not.toHaveBeenCalled();
    expect(file).toEqual(due('00:02'));
    expect(logged).not.toHaveBeenCalled();
  });

  it('keeps a schedule that one of the last requests saves while it takes that back', async () => {
    file = due('00:03');
    const note = holdWrite();
    const takenBack = holdWrite();
    const schedule = startBackupSchedule();
    await note.begun;
    schedule.startNoMore();
    note.release();
    await takenBack.begun;
    const saving = saveSchedule({ ...due('00:03').schedule, keep: 3 });
    await pause();
    takenBack.release();
    await saving;
    await schedule.stop();
    // The admin's change, and the day still due.
    const saved = due('00:03');
    expect(file).toEqual({ ...saved, schedule: { ...saved.schedule, keep: 3 } });
  });

  it('keeps a schedule saved while the backup waits to begin, also without a stop', async () => {
    const look = deferred<void>();
    vi.mocked(dropLeftScratch).mockReturnValueOnce(look.promise);
    vi.mocked(createBackup).mockRejectedValueOnce(new BackupError('No.'));
    file = due('00:04');
    const schedule = startBackupSchedule();
    await pause();
    await saveSchedule({ ...due('00:04').schedule, keep: 3 });
    look.resolve();
    await schedule.stop();
    await pause();
    expect(file.schedule.keep).toBe(3);
  });

  it('does not replace a schedule that was turned off, or cannot be read, meanwhile', async () => {
    const look = deferred<void>();
    vi.mocked(dropLeftScratch).mockReturnValueOnce(look.promise);
    file = due('00:05');
    const schedule = startBackupSchedule();
    await pause();
    // What `readSchedule` answers for both.
    file = { schedule: DEFAULT_BACKUP_SCHEDULE, lastRunDate: null };
    look.resolve();
    await vi.waitFor(() => expect(createBackup).toHaveBeenCalledTimes(1));
    // The next test's would not begin while this one still finishes.
    await schedule.stop();
    expect(writeSchedule).not.toHaveBeenCalled();
  });

  it('leaves the last run of a schedule whose time was moved meanwhile', async () => {
    const look = deferred<void>();
    vi.mocked(dropLeftScratch).mockReturnValueOnce(look.promise);
    file = due('00:07');
    const schedule = startBackupSchedule();
    await pause();
    // It starts the next time that time comes.
    await saveSchedule({ ...due('00:08').schedule });
    const moved = file;
    expect(moved.ran).toBe(false);
    look.resolve();
    await vi.waitFor(() => expect(createBackup).toHaveBeenCalledTimes(1));
    await schedule.stop();
    expect(file).toBe(moved);
  });

  it('does not make again a scheduled backup that had begun', async () => {
    file = due('00:06');
    const archive = deferred<string>();
    vi.mocked(createBackup).mockReturnValueOnce(archive.promise);
    const schedule = startBackupSchedule();
    await vi.waitFor(() => expect(createBackup).toHaveBeenCalledTimes(1));
    const stopping = schedule.stop();
    await pause();
    expect(file.lastRunDate).not.toBe('2026-01-01');
    archive.resolve('bounce-backup-2026-10-01_03-04-05-scheduled.zip');
    await stopping;
  });

  it('still makes a backup that one of the last requests starts by hand', async () => {
    const schedule = startBackupSchedule();
    schedule.startNoMore();
    const name = 'bounce-backup-2026-10-01_03-04-05-manual.zip';
    vi.mocked(createBackup).mockResolvedValueOnce(name);
    expect(await runBackup('manual')).toBe(name);
    await schedule.stop();
  });

  it('is not held up without one', async () => {
    await startBackupSchedule().stop();
  });
});
