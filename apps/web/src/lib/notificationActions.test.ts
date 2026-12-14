import type { Reminder } from '@bounce/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  trackers: new Set<string>(),
  trackersReady: true,
  reminders: new Map<string, Reminder>(),
  remindersReady: true,
  unstored: new Set<string>(),
  lost: new Set<string>(),
  logNotificationBounce: vi.fn(),
  snoozeReminder: vi.fn(),
}));
vi.mock('./collections', () => ({
  trackersCollection: {
    has: (id: string) => mocks.trackers.has(id),
    isReady: () => mocks.trackersReady,
  },
  remindersCollection: {
    get: (id: string) => mocks.reminders.get(id),
    isReady: () => mocks.remindersReady,
  },
  isWriteStored: (id: string) => !mocks.unstored.has(id),
  isWriteLost: (id: string) => mocks.lost.has(id),
}));
vi.mock('./completions', () => ({ logNotificationBounce: mocks.logNotificationBounce }));
vi.mock('./reminders', () => ({ snoozeReminder: mocks.snoozeReminder }));

const { settleBounce, settleSnooze, stored } = await import('./notificationActions');

const TRACKER = '019bd4c0-0000-7000-8000-0000000000aa';
const REMINDER = '019bd4c0-0000-7000-8000-000000000001';
const COMPLETION = '019bd4c0-0000-7000-8000-0000000000c1';
const NOW = Date.parse('2026-12-06T09:05:00.000Z');
const write = { id: 'write-1' };
const times = { createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z' };
const due: Reminder = {
  id: REMINDER,
  trackerId: TRACKER,
  userId: 'ada',
  kind: 'due',
  daysBefore: 1,
  time: '09:00',
  repeatDaily: false,
  snoozedUntil: null,
  snoozedFor: null,
  firedAt: null,
  ...times,
};
const once: Reminder = {
  id: REMINDER,
  trackerId: TRACKER,
  userId: 'ada',
  kind: 'once',
  localAt: '2026-12-06T09:00',
  timeZone: 'UTC',
  setOn: '2026-12-01',
  setAt: '2026-12-01T10:00:00.000Z',
  snoozedUntil: null,
  snoozedFor: null,
  firedAt: null,
  ...times,
};
const snooze = {
  reminderId: REMINDER,
  trackerId: TRACKER,
  until: Date.parse('2026-12-06T09:30:00.000Z'),
  dueOn: '2026-12-07',
  ringAt: Date.parse('2026-12-06T09:00:00.000Z'),
};

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setTimeout'] });
  vi.clearAllMocks();
  mocks.trackers = new Set([TRACKER]);
  mocks.trackersReady = true;
  mocks.reminders = new Map([[REMINDER, due]]);
  mocks.remindersReady = true;
  mocks.unstored.clear();
  mocks.lost.clear();
  mocks.snoozeReminder.mockReturnValue(write);
});
afterEach(() => vi.useRealTimers());

describe('a Bounce kept by the phone', () => {
  const bounce = { id: COMPLETION, trackerId: TRACKER, at: NOW - 60_000 };

  it('is logged under its id at the tap, once', () => {
    mocks.logNotificationBounce.mockReturnValueOnce(write).mockReturnValueOnce('logged');
    expect(settleBounce(bounce)).toBe(write);
    expect(mocks.logNotificationBounce).toHaveBeenCalledWith(
      COMPLETION,
      TRACKER,
      new Date(NOW - 60_000),
    );
    expect(settleBounce(bounce)).toBe('done');
  });

  it('waits for its tracker, and is done with one gone from rows that caught up', () => {
    mocks.trackers.clear();
    mocks.trackersReady = false;
    expect(settleBounce(bounce)).toBeNull();
    mocks.trackersReady = true;
    expect(settleBounce(bounce)).toBe('done');
    expect(mocks.logNotificationBounce).not.toHaveBeenCalled();
  });

  it('waits while the home is not on the device', () => {
    mocks.logNotificationBounce.mockReturnValue(null);
    expect(settleBounce(bounce)).toBeNull();
  });
});

describe('a Snooze kept by the phone', () => {
  it('is written as the reminder’s snooze, for the due date and ring it put off', () => {
    expect(settleSnooze(snooze)).toBe(write);
    expect(mocks.snoozeReminder).toHaveBeenCalledWith(
      REMINDER,
      new Date(snooze.until),
      '2026-12-07',
      { ringAt: new Date(snooze.ringAt) },
    );
  });

  it('is taken from the device’s rows before they catch up, which the server checks again', () => {
    mocks.remindersReady = false;
    expect(settleSnooze(snooze)).toBe(write);
  });

  it('waits for a reminder the device has no row of until the rows catch up', () => {
    mocks.reminders.clear();
    mocks.remindersReady = false;
    expect(settleSnooze(snooze)).toBeNull();
    expect(mocks.snoozeReminder).not.toHaveBeenCalled();
  });

  it.each([
    ['it has ended', { ...snooze, until: NOW }, due],
    ['the reminder is gone', snooze, undefined],
    ['a snooze as late stands', snooze, { ...due, snoozedUntil: '2026-12-06T09:30:00.000Z' }],
    ['the scheduler rang it', snooze, { ...due, firedAt: '2026-12-06T09:31:00.000Z' }],
    [
      'a one-off was set again since',
      { ...snooze, dueOn: null },
      {
        ...once,
        setAt: '2026-12-06T09:02:00.000Z',
      },
    ],
    ['a due ring named no due date', { ...snooze, dueOn: null }, due],
  ])('is done with, unwritten, when %s', (_, given, row) => {
    mocks.reminders = new Map(row ? [[REMINDER, row as Reminder]] : []);
    expect(settleSnooze(given)).toBe('done');
    expect(mocks.snoozeReminder).not.toHaveBeenCalled();
  });

  it('of a one-off names no due date', () => {
    mocks.reminders = new Map([[REMINDER, once]]);
    expect(settleSnooze({ ...snooze, dueOn: null })).toBe(write);
    expect(mocks.snoozeReminder).toHaveBeenCalledWith(REMINDER, new Date(snooze.until), null, {
      ringAt: new Date(snooze.ringAt),
    });
  });

  it('of a one-off set for the minute it was set in is written', () => {
    mocks.reminders = new Map([[REMINDER, { ...once, setAt: '2026-12-06T09:00:30.000Z' }]]);
    expect(settleSnooze({ ...snooze, dueOn: null })).toBe(write);
  });
});

describe('waiting for a write to be stored', () => {
  it('settles once the outbox has it', async () => {
    mocks.unstored.add(write.id);
    const settled = vi.fn();
    void stored(write as never, () => true).then(settled);
    await vi.advanceTimersByTimeAsync(200);
    expect(settled).not.toHaveBeenCalled();
    mocks.unstored.clear();
    await vi.advanceTimersByTimeAsync(100);
    expect(settled).toHaveBeenCalledOnce();
  });

  it('fails when the device could not keep it, so the phone keeps its own', async () => {
    mocks.lost.add(write.id);
    await expect(stored(write as never, () => true)).rejects.toThrow();
  });

  it('gives up when the page stops', async () => {
    mocks.unstored.add(write.id);
    let active = true;
    const waiting = stored(write as never, () => active);
    const failed = expect(waiting).rejects.toThrow();
    active = false;
    await vi.advanceTimersByTimeAsync(100);
    await failed;
  });
});
