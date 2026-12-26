import { describe, expect, it } from 'vitest';
import {
  backupAge,
  backupDay,
  backupDueDate,
  backupFileName,
  backupScheduleSchema,
  DEFAULT_BACKUP_SCHEDULE,
  parseBackupFileName,
} from './backups';

describe('backup file names', () => {
  const createdAt = new Date('2026-10-01T03:04:05.678Z');

  it('carry the time in UTC and the kind, and read back', () => {
    const name = backupFileName('scheduled', createdAt);
    expect(name).toBe('bounce-backup-2026-10-01_03-04-05-scheduled.zip');
    expect(parseBackupFileName(name)).toEqual({
      kind: 'scheduled',
      createdAt: new Date('2026-10-01T03:04:05Z'),
    });
  });

  it('tell apart a kind with a hyphen from a copy number', () => {
    expect(parseBackupFileName(backupFileName('pre-restore', createdAt))?.kind).toBe('pre-restore');
    const copy = backupFileName('pre-restore', createdAt, 2);
    expect(copy).toBe('bounce-backup-2026-10-01_03-04-05-pre-restore-2.zip');
    expect(parseBackupFileName(copy)?.kind).toBe('pre-restore');
  });

  it('sort by age', () => {
    const names = [
      backupFileName('manual', new Date('2026-10-02T00:00:00Z')),
      backupFileName('update', new Date('2026-09-30T23:59:59Z')),
      backupFileName('scheduled', createdAt),
    ];
    expect([...names].sort()).toEqual([names[1], names[2], names[0]]);
  });

  it('reject other files', () => {
    for (const name of [
      'trackers.zip',
      'bounce-backup-2026-10-01_03-04-05-weekly.zip',
      'bounce-backup-2026-13-41_03-04-05-manual.zip.part',
      '../bounce-backup-2026-10-01_03-04-05-manual.zip',
    ]) {
      expect(parseBackupFileName(name)).toBeNull();
    }
  });
});

describe('backupDueDate', () => {
  const schedule = { ...DEFAULT_BACKUP_SCHEDULE, enabled: true, time: '03:00' };

  it('is due once its time has come, once a day', () => {
    expect(backupDueDate(schedule, null, new Date('2026-10-01T02:59:00Z'))).toBeNull();
    expect(backupDueDate(schedule, null, new Date('2026-10-01T03:00:00Z'))).toBe('2026-10-01');
    expect(backupDueDate(schedule, '2026-10-01', new Date('2026-10-01T03:01:00Z'))).toBeNull();
    expect(backupDueDate(schedule, '2026-10-01', new Date('2026-10-02T03:00:00Z'))).toBe(
      '2026-10-02',
    );
  });

  it('catches up when the server was off at the scheduled time', () => {
    expect(backupDueDate(schedule, '2026-09-30', new Date('2026-10-01T17:30:00Z'))).toBe(
      '2026-10-01',
    );
  });

  it('catches up after midnight on a night the server was off', () => {
    const late = { ...schedule, time: '23:30' };
    expect(backupDueDate(late, '2026-09-29', new Date('2026-10-01T07:00:00Z'))).toBe('2026-09-30');
    expect(backupDueDate(late, '2026-09-30', new Date('2026-10-01T07:01:00Z'))).toBeNull();
    expect(backupDueDate(late, '2026-09-30', new Date('2026-10-01T23:30:00Z'))).toBe('2026-10-01');
  });

  it('goes on after a clock that was ahead', () => {
    expect(backupDueDate(schedule, '2030-01-01', new Date('2026-10-01T02:59:00Z'))).toBeNull();
    expect(backupDueDate(schedule, '2030-01-01', new Date('2026-10-01T03:00:00Z'))).toBe(
      '2026-10-01',
    );
  });

  it('follows the schedule’s time zone', () => {
    const jerusalem = { ...schedule, timeZone: 'Asia/Jerusalem' };
    // 03:00 in Jerusalem (UTC+3 in summer) is midnight UTC.
    expect(backupDueDate(jerusalem, null, new Date('2026-07-01T00:00:00Z'))).toBe('2026-07-01');
    expect(backupDueDate(jerusalem, null, new Date('2026-06-30T23:59:00Z'))).toBeNull();
    // Late evening UTC is already the next day there, before that day's backup time.
    expect(backupDueDate(jerusalem, '2026-07-01', new Date('2026-07-01T22:30:00Z'))).toBeNull();
  });

  it('comes an hour late on the day the clocks skip its time', () => {
    const berlin = { ...schedule, time: '02:30', timeZone: 'Europe/Berlin' };
    // On 2026-03-29 Berlin's clocks go from 02:00 to 03:00; 02:30 becomes 03:30 (01:30 UTC).
    expect(backupDueDate(berlin, null, new Date('2026-03-29T01:29:00Z'))).toBeNull();
    expect(backupDueDate(berlin, null, new Date('2026-03-29T01:30:00Z'))).toBe('2026-03-29');
  });

  it('is never due while off', () => {
    expect(
      backupDueDate({ ...schedule, enabled: false }, null, new Date('2026-10-01T12:00:00Z')),
    ).toBeNull();
  });
});

describe('backupScheduleSchema', () => {
  it('rejects times and zones that do not exist', () => {
    expect(backupScheduleSchema.safeParse(DEFAULT_BACKUP_SCHEDULE).success).toBe(true);
    for (const change of [{ time: '24:00' }, { time: '3:00' }, { timeZone: 'Mars/Olympus' }]) {
      expect(
        backupScheduleSchema.safeParse({ ...DEFAULT_BACKUP_SCHEDULE, ...change }).success,
      ).toBe(false);
    }
  });
});

describe('backupDay', () => {
  it('says whether the time has come on the local date', () => {
    const tokyo = { time: '09:00', timeZone: 'Asia/Tokyo' };
    expect(backupDay(tokyo, new Date('2026-10-01T23:59:00Z'))).toEqual({
      date: '2026-10-02',
      reached: false,
    });
    expect(backupDay(tokyo, new Date('2026-10-02T00:00:00Z'))).toEqual({
      date: '2026-10-02',
      reached: true,
    });
  });
});

describe('backupAge', () => {
  it('says how long ago in the largest whole unit', () => {
    const now = new Date('2026-10-10T12:00:00Z');
    for (const [at, age] of [
      ['2026-10-10T11:59:30Z', 'less than a minute ago'],
      // A device whose clock is behind the server's.
      ['2026-10-10T12:05:00Z', 'less than a minute ago'],
      ['2026-10-10T11:59:00Z', '1 minute ago'],
      ['2026-10-10T09:10:00Z', '2 hours ago'],
      ['2026-10-09T12:00:00Z', '1 day ago'],
      ['2025-10-10T12:00:00Z', '365 days ago'],
    ] as const) {
      expect(backupAge(at, now), at).toBe(age);
    }
  });
});
