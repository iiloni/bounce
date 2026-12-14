import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { addDays, type CalendarDate, instantInZone } from './dates';
import {
  type DueReminder,
  type EngineReminder,
  localDateTimeSchema,
  moveOn,
  nextReminderRing,
  type OnceReminder,
  onceRangAt,
  type ReminderCompletion,
  type ReminderContext,
  ringAfter,
  ringStands,
  upcomingRings,
} from './reminders';
import type { EngineTracker } from './schedule';
import { currentDueOn, trackerState } from './state';
import { calendarTrackers, dates, holds } from './testing/arbitraries';
import { daily, every, log, monthly, tracker, unscheduled, weekly } from './testing/builders';

const at = (iso: string) => new Date(iso);

/** A completion received by the server at noon UTC on its date, unless told otherwise. */
function done(
  completedOn: CalendarDate,
  dueOn: CalendarDate | null = null,
  createdAt = at(`${completedOn}T12:00:00Z`),
): ReminderCompletion {
  return { completedOn, dueOn, createdAt };
}

/** The completions of taps on these dates, judged as the server would, received as they were made. */
function taps(on: EngineTracker, ...days: CalendarDate[]): ReminderCompletion[] {
  const rows = days.reduce<ReturnType<typeof log>>((history, day) => log(on, history, day), []);
  return rows.map(({ completedOn, dueOn, completedAt }) => ({
    completedOn,
    dueOn,
    createdAt: completedAt,
  }));
}

function context(
  on: EngineTracker,
  completions: readonly ReminderCompletion[] = [],
  changes: Partial<ReminderContext> = {},
): ReminderContext {
  return { tracker: on, deleted: false, completions, timeZone: 'UTC', ...changes };
}

const due = (changes: Partial<DueReminder> = {}): DueReminder => ({
  kind: 'due',
  daysBefore: 0,
  time: '09:00',
  repeatDaily: false,
  snoozedUntil: null,
  snoozedFor: null,
  firedAt: null,
  ...changes,
});

const once = (changes: Partial<OnceReminder> = {}): OnceReminder => ({
  kind: 'once',
  localAt: '2026-11-20T17:00',
  timeZone: 'UTC',
  setOn: '2026-11-18',
  setAt: at('2026-11-18T08:00:00Z'),
  snoozedUntil: null,
  firedAt: null,
  ...changes,
});

/** When it rings next, as an ISO instant and what for. */
function next(
  reminder: EngineReminder,
  where: ReminderContext,
  now: string,
  waiting: string | null = null,
) {
  const ring = nextReminderRing(reminder, where, at(now), waiting === null ? null : at(waiting));
  return ring && `${ring.at.toISOString()} for ${ring.dueOn}`;
}

/** The rings after an instant, as long as nothing changes. */
function rings(reminder: EngineReminder, where: ReminderContext, from: string, count: number) {
  const found: string[] = [];
  let after = at(from);
  for (let index = 0; index < count; index += 1) {
    const ring = ringAfter(reminder, where, after, at(from));
    if (!ring) break;
    found.push(`${ring.at.toISOString().slice(0, 16)} for ${ring.dueOn}`);
    after = ring.at;
  }
  return found;
}

// Every 14 days, last done Nov 1: due Nov 15.
const sheets = every(14, 'day');
const sheetsDone = [done('2026-11-01')];

describe('a due reminder', () => {
  it('rings days before the due date, at its time in the home’s zone', () => {
    const berlin = context(sheets, sheetsDone, { timeZone: 'Europe/Berlin' });
    expect(next(due({ daysBefore: 2 }), berlin, '2026-11-10T12:00:00Z')).toBe(
      '2026-11-13T08:00:00.000Z for 2026-11-15',
    );
    expect(next(due(), berlin, '2026-11-10T12:00:00Z')).toBe(
      '2026-11-15T08:00:00.000Z for 2026-11-15',
    );
  });

  it('does not ring without a due date', () => {
    expect(next(due(), context(sheets), '2026-11-10T12:00:00Z')).toBeNull();
  });

  it('rings a time it was set for in the last minute, and none before', () => {
    const where = context(sheets, sheetsDone);
    expect(next(due(), where, '2026-11-15T09:00:59Z')).toBe(
      '2026-11-15T09:00:00.000Z for 2026-11-15',
    );
    expect(next(due(), where, '2026-11-15T09:01:01Z')).toBeNull();
  });

  it('follows the due date when a completion moves it', () => {
    const later = [...sheetsDone, done('2026-11-10')];
    expect(next(due({ daysBefore: 1 }), context(sheets, later), '2026-11-10T13:00:00Z')).toBe(
      '2026-11-23T09:00:00.000Z for 2026-11-24',
    );
  });

  it('repeats every day from the first ring until done', () => {
    const repeating = due({ daysBefore: 1, repeatDaily: true });
    expect(rings(repeating, context(sheets, sheetsDone), '2026-11-10T00:00:00Z', 4)).toEqual([
      '2026-11-14T09:00 for 2026-11-15',
      '2026-11-15T09:00 for 2026-11-15',
      '2026-11-16T09:00 for 2026-11-15',
      '2026-11-17T09:00 for 2026-11-15',
    ]);
    expect(next(repeating, context(sheets, sheetsDone), '2026-12-25T10:00:00Z')).toBe(
      '2026-12-26T09:00:00.000Z for 2026-11-15',
    );
  });

  it('never rings at or before its last ring again', () => {
    const where = context(sheets, sheetsDone);
    const rang = due({ firedAt: at('2026-11-15T09:00:10Z') });
    expect(next(rang, where, '2026-11-15T09:00:20Z')).toBeNull();
    const moved = due({ firedAt: at('2026-11-15T09:00:10Z'), time: '09:30' });
    expect(next(moved, where, '2026-11-15T09:00:20Z')).toBe(
      '2026-11-15T09:30:00.000Z for 2026-11-15',
    );
  });

  it('does not ring for a deleted tracker', () => {
    const where = context(sheets, sheetsDone, { deleted: true });
    expect(next(due(), where, '2026-11-10T12:00:00Z')).toBeNull();
    expect(next(once(), where, '2026-11-18T12:00:00Z')).toBeNull();
  });
});

describe('a due reminder on a calendar tracker', () => {
  // The 1st of every month, tracked from October, done for November.
  const rent = tracker(monthly([1], { startsOn: '2026-10-01' }));
  const paid = taps(rent, '2026-10-01', '2026-11-01');

  it('rings for its active occurrence, also before anything is logged', () => {
    expect(next(due({ daysBefore: 3 }), context(rent), '2026-10-20T00:00:00Z')).toBe(
      '2026-10-29T09:00:00.000Z for 2026-11-01',
    );
  });

  it('rings for the next occurrence while a missed one is still open', () => {
    // December was never paid: on Dec 20 it is still the due date, and January takes over only
    // on Jan 1, after "3 days before" has passed.
    expect(currentDueOn(rent, paid, '2026-12-20')).toBe('2026-12-01');
    expect(trackerState(rent, paid, '2026-12-20').window?.nextOpensOn).toBe('2027-01-01');
    expect(next(due({ daysBefore: 3 }), context(rent, paid), '2026-12-20T00:00:00Z')).toBe(
      '2026-12-29T09:00:00.000Z for 2027-01-01',
    );
    expect(rings(due({ daysBefore: 3 }), context(rent, paid), '2026-11-20T00:00:00Z', 3)).toEqual([
      '2026-11-28T09:00 for 2026-12-01',
      '2026-12-29T09:00 for 2027-01-01',
      '2027-01-29T09:00 for 2027-02-01',
    ]);
  });

  it('repeats for the open occurrence until the next takes over, ringing once a day', () => {
    const repeating = due({ daysBefore: 3, repeatDaily: true });
    const daily = rings(repeating, context(rent, paid), '2026-12-27T10:00:00Z', 7);
    // Both could ring from Dec 29; it rings once, for the earlier, until January takes over.
    expect(daily).toEqual([
      '2026-12-28T09:00 for 2026-12-01',
      '2026-12-29T09:00 for 2026-12-01',
      '2026-12-30T09:00 for 2026-12-01',
      '2026-12-31T09:00 for 2026-12-01',
      '2027-01-01T09:00 for 2027-01-01',
      '2027-01-02T09:00 for 2027-01-01',
      '2027-01-03T09:00 for 2027-01-01',
    ]);
  });

  it('stops repeating for an occurrence once it is done', () => {
    const repeating = due({ daysBefore: 3, repeatDaily: true });
    const late = taps(rent, '2026-10-01', '2026-11-01', '2026-12-10');
    expect(next(repeating, context(rent, late), '2026-12-10T10:00:00Z')).toBe(
      '2026-12-29T09:00:00.000Z for 2027-01-01',
    );
  });

  it('rings for the occurrences ahead when they come closer together than its days', () => {
    const everyDay = tracker(daily({ startsOn: '2026-11-01' }));
    expect(rings(due({ daysBefore: 3 }), context(everyDay), '2026-11-10T10:00:00Z', 2)).toEqual([
      '2026-11-11T09:00 for 2026-11-14',
      '2026-11-12T09:00 for 2026-11-15',
    ]);
  });

  it('is not moved by a tap that satisfies nothing', () => {
    // Sundays, with a window that opens a day early.
    const bins = tracker(weekly([0], { startsOn: '2026-11-01', earlyDays: 1 }));
    const sundays = ['2026-11-01', '2026-11-08', '2026-11-15', '2026-11-22'];
    const early = taps(bins, ...sundays, '2026-11-26');
    expect(early.at(-1)?.dueOn).toBeNull();
    const repeating = due({ daysBefore: 2, repeatDaily: true, time: '18:00' });
    for (const history of [taps(bins, ...sundays), early]) {
      expect(next(repeating, context(bins, history), '2026-11-26T19:00:00Z')).toBe(
        '2026-11-27T18:00:00.000Z for 2026-11-29',
      );
    }
    const snoozed = due({ snoozedUntil: at('2026-11-26T20:00:00Z'), snoozedFor: '2026-11-29' });
    expect(next(snoozed, context(bins, early), '2026-11-26T19:00:00Z')).toBe(
      '2026-11-26T20:00:00.000Z for 2026-11-29',
    );
  });

  it('keeps to a tap after the late window', () => {
    const bins = tracker(weekly([0], { startsOn: '2026-11-01', lateDays: 1 }));
    const late = taps(bins, '2026-11-01', '2026-11-11');
    expect(late.at(-1)?.dueOn).toBe('2026-11-08');
    expect(next(due(), context(bins, late), '2026-11-11T13:00:00Z')).toBe(
      '2026-11-15T09:00:00.000Z for 2026-11-15',
    );
  });
});

describe('a due snooze', () => {
  const where = context(sheets, sheetsDone);
  const snoozed = due({ snoozedUntil: at('2026-11-15T09:30:00Z'), snoozedFor: '2026-11-15' });

  it('rings besides the reminder’s own times', () => {
    expect(next(snoozed, where, '2026-11-15T09:05:00Z')).toBe(
      '2026-11-15T09:30:00.000Z for 2026-11-15',
    );
    const repeating = { ...snoozed, repeatDaily: true, snoozedUntil: at('2026-11-17T12:00:00Z') };
    expect(rings(repeating, where, '2026-11-15T09:05:00Z', 3)).toEqual([
      '2026-11-16T09:00 for 2026-11-15',
      '2026-11-17T09:00 for 2026-11-15',
      '2026-11-17T12:00 for 2026-11-15',
    ]);
  });

  it('stands only while its due date does', () => {
    const later = context(sheets, [...sheetsDone, done('2026-11-15')]);
    expect(next(snoozed, later, '2026-11-15T09:05:00Z')).toBe(
      '2026-11-29T09:00:00.000Z for 2026-11-29',
    );
    const other = { ...snoozed, snoozedFor: '2026-11-14' };
    expect(next(other, where, '2026-11-15T09:05:00Z')).toBeNull();
  });

  it('for the next occurrence stands after the missed one is done', () => {
    const rent = tracker(monthly([1], { startsOn: '2026-10-01' }));
    const forJanuary = due({
      daysBefore: 3,
      snoozedUntil: at('2026-12-29T09:30:00Z'),
      snoozedFor: '2027-01-01',
    });
    const forDecember = { ...forJanuary, snoozedFor: '2026-12-01' };
    const unpaid = taps(rent, '2026-10-01', '2026-11-01');
    const paidLate = taps(rent, '2026-10-01', '2026-11-01', '2026-12-29');
    const now = '2026-12-29T09:10:00Z';
    expect(next(forDecember, context(rent, unpaid), now)).toBe(
      '2026-12-29T09:30:00.000Z for 2026-12-01',
    );
    expect(next(forDecember, context(rent, paidLate), now)).toBe(
      '2027-01-29T09:00:00.000Z for 2027-02-01',
    );
    expect(next(forJanuary, context(rent, paidLate), now)).toBe(
      '2026-12-29T09:30:00.000Z for 2027-01-01',
    );
    // A date the schedule does not have, or one passed over, never stands.
    for (const snoozedFor of ['2026-12-15', '2026-11-01']) {
      expect(next({ ...forJanuary, snoozedFor }, context(rent, unpaid), now)).toBe(
        '2027-01-29T09:00:00.000Z for 2027-02-01',
      );
    }
  });

  it('does not ring once the next occurrence has taken over', () => {
    const rent = tracker(monthly([1], { startsOn: '2026-10-01' }));
    const unpaid = context(rent, taps(rent, '2026-10-01', '2026-11-01'));
    const lateNight = '2026-12-31T23:55:00Z';
    const beforeMidnight = due({
      snoozedUntil: at('2026-12-31T23:59:00Z'),
      snoozedFor: '2026-12-01',
    });
    expect(next(beforeMidnight, unpaid, lateNight)).toBe('2026-12-31T23:59:00.000Z for 2026-12-01');
    // Into January, whose occurrence takes over from December's at midnight.
    const pastMidnight = { ...beforeMidnight, snoozedUntil: at('2027-01-01T00:05:00Z') };
    expect(next(pastMidnight, unpaid, lateNight)).toBe('2027-01-01T09:00:00.000Z for 2027-01-01');
    expect(upcomingRings(pastMidnight, unpaid, at(lateNight), null, 1).map(({ at }) => at)).toEqual(
      [at('2027-01-01T09:00:00Z')],
    );
  });
});

describe('a one-off reminder', () => {
  const where = (completions: ReminderCompletion[] = []) => context(sheets, completions);

  it('rings at its wall clock time in the zone it was set in', () => {
    const tokyo = once({ timeZone: 'Asia/Tokyo' });
    expect(next(tokyo, where(), '2026-11-18T12:00:00Z')).toBe('2026-11-20T08:00:00.000Z for null');
    expect(next(once(), where(), '2026-11-20T17:00:30Z')).toBe('2026-11-20T17:00:00.000Z for null');
    expect(next(once(), where(), '2026-11-20T17:01:01Z')).toBeNull();
    expect(
      next(once({ firedAt: at('2026-11-20T17:00:02Z') }), where(), '2026-11-20T17:00:30Z'),
    ).toBe(null);
  });

  it('is cancelled by a completion on or after the day it was set', () => {
    for (const completedOn of ['2026-11-18', '2026-11-19']) {
      expect(next(once(), where([done(completedOn)]), '2026-11-19T13:00:00Z')).toBeNull();
    }
  });

  it('is not cancelled by a backdate to before that day', () => {
    const backdated = done('2026-11-17', null, at('2026-11-19T12:00:00Z'));
    expect(next(once(), where([backdated]), '2026-11-19T13:00:00Z')).toBe(
      '2026-11-20T17:00:00.000Z for null',
    );
  });

  it('is not cancelled by a completion the server had when it was set', () => {
    const morning = done('2026-11-18', null, at('2026-11-18T07:59:59Z'));
    expect(next(once(), where([morning]), '2026-11-19T13:00:00Z')).toBe(
      '2026-11-20T17:00:00.000Z for null',
    );
    // Moving its time later sets it again: the morning's completion stays before it.
    const moved = once({ localAt: '2026-11-21T17:00', setAt: at('2026-11-19T09:00:00Z') });
    expect(next(moved, where([morning]), '2026-11-19T13:00:00Z')).toBe(
      '2026-11-21T17:00:00.000Z for null',
    );
  });

  it('comes back when the completion is undone while its time is ahead', () => {
    const history = [done('2026-11-19')];
    expect(next(once(), where(history), '2026-11-19T13:00:00Z')).toBeNull();
    expect(next(once(), where([]), '2026-11-19T13:00:00Z')).toBe(
      '2026-11-20T17:00:00.000Z for null',
    );
    expect(next(once(), where([]), '2026-11-20T18:00:00Z')).toBeNull();
  });

  it('is cancelled by a tap that satisfies nothing', () => {
    const bins = tracker(weekly([0], { startsOn: '2026-11-01', earlyDays: 1 }));
    const early = taps(bins, '2026-11-01', '2026-11-08', '2026-11-15', '2026-11-22', '2026-11-26');
    expect(early.at(-1)?.dueOn).toBeNull();
    const set = once({
      setOn: '2026-11-25',
      setAt: at('2026-11-25T08:00:00Z'),
      localAt: '2026-11-28T10:00',
    });
    expect(next(set, context(bins, early), '2026-11-26T13:00:00Z')).toBeNull();
  });

  it('snoozes while it is not cancelled', () => {
    const snoozed = once({
      snoozedUntil: at('2026-11-20T17:30:00Z'),
      firedAt: at('2026-11-20T17:00:00Z'),
    });
    expect(next(snoozed, where(), '2026-11-20T17:05:00Z')).toBe(
      '2026-11-20T17:30:00.000Z for null',
    );
    expect(next(snoozed, where([done('2026-11-20')]), '2026-11-20T17:05:00Z')).toBeNull();
  });
});

describe('clock changes', () => {
  const newYork = (changes: Partial<ReminderContext> = {}) =>
    context(sheets, [done('2026-10-18')], { timeZone: 'America/New_York', ...changes });

  it('ring a skipped time the same distance after the change', () => {
    // Due 2026-11-01, so the reminders below stand on the dates they name.
    const spring = context(sheets, [done('2027-02-28')], { timeZone: 'America/New_York' });
    expect(next(due({ time: '02:30' }), spring, '2027-03-10T00:00:00Z')).toBe(
      '2027-03-14T07:30:00.000Z for 2027-03-14',
    );
    const skipped = once({ localAt: '2027-03-14T02:30', timeZone: 'America/New_York' });
    expect(next(skipped, newYork(), '2027-03-10T00:00:00Z')).toBe(
      '2027-03-14T07:30:00.000Z for null',
    );
  });

  it('ring a time shown twice the first time', () => {
    expect(next(due({ time: '01:30' }), newYork(), '2026-10-30T00:00:00Z')).toBe(
      '2026-11-01T05:30:00.000Z for 2026-11-01',
    );
    const repeating = due({ time: '01:30', repeatDaily: true });
    expect(rings(repeating, newYork(), '2026-10-31T12:00:00Z', 3)).toEqual([
      '2026-11-01T05:30 for 2026-11-01',
      '2026-11-02T06:30 for 2026-11-01',
      '2026-11-03T06:30 for 2026-11-01',
    ]);
  });
});

describe('what the scheduler was waiting for', () => {
  const where = context(sheets, sheetsDone);

  it('is kept after a recompute while it still stands, however late', () => {
    expect(next(due(), where, '2026-11-15T11:00:00Z', '2026-11-15T09:00:00Z')).toBe(
      '2026-11-15T09:00:00.000Z for 2026-11-15',
    );
  });

  it('is not kept once it no longer stands, or once it rang', () => {
    const doneSince = context(sheets, [...sheetsDone, done('2026-11-15')]);
    expect(next(due(), doneSince, '2026-11-15T11:00:00Z', '2026-11-15T09:00:00Z')).toBe(
      '2026-11-29T09:00:00.000Z for 2026-11-29',
    );
    expect(
      next(due({ time: '10:00' }), where, '2026-11-15T11:00:00Z', '2026-11-15T09:00:00Z'),
    ).toBe(null);
    const rang = due({ firedAt: at('2026-11-15T09:00:05Z') });
    expect(next(rang, where, '2026-11-15T11:00:00Z', '2026-11-15T09:00:00Z')).toBeNull();
  });

  it('is not what a recompute rings when it is still ahead', () => {
    expect(next(due(), where, '2026-11-14T11:00:00Z', '2026-11-14T15:00:00Z')).toBe(
      '2026-11-15T09:00:00.000Z for 2026-11-15',
    );
  });
});

describe('the rings a phone sets alarms for', () => {
  const where = context(sheets, sheetsDone, { timeZone: 'Europe/Berlin' });
  const list = (reminder: EngineReminder, now: string, waiting: string | null = null, limit = 4) =>
    upcomingRings(reminder, where, at(now), waiting === null ? null : at(waiting), limit).map(
      ({ at: ring, dueOn, on }) => `${ring.toISOString().slice(0, 16)} on ${on} for ${dueOn}`,
    );

  it('starts at what the reminder waits for and goes on as long as nothing changes', () => {
    const repeating = due({
      daysBefore: 1,
      repeatDaily: true,
      snoozedUntil: at('2026-11-14T10:30:00Z'),
      snoozedFor: '2026-11-15',
    });
    expect(list(repeating, '2026-11-14T08:30:00Z')).toEqual([
      '2026-11-14T10:30 on 2026-11-14 for 2026-11-15',
      '2026-11-15T08:00 on 2026-11-15 for 2026-11-15',
      '2026-11-16T08:00 on 2026-11-16 for 2026-11-15',
      '2026-11-17T08:00 on 2026-11-17 for 2026-11-15',
    ]);
  });

  it('keeps what the scheduler was waiting for, and stops at the limit or the last ring', () => {
    expect(list(due(), '2026-11-15T11:00:00Z', '2026-11-15T08:00:00Z')).toEqual([
      '2026-11-15T08:00 on 2026-11-15 for 2026-11-15',
    ]);
    expect(list(due({ repeatDaily: true }), '2026-11-15T07:00:00Z', null, 2)).toHaveLength(2);
    expect(list(once({ localAt: '2026-11-20T17:00' }), '2026-11-18T12:00:00Z')).toEqual([
      '2026-11-20T17:00 on 2026-11-20 for null',
    ]);
    expect(list(due(), '2026-11-15T11:00:00Z')).toEqual([]);
  });

  it('say whether a Bounce on the day each falls on counts for its due date', () => {
    // Sundays, with a window that opens a day early: two days before is too soon.
    const bins = tracker(weekly([0], { startsOn: '2026-11-01', earlyDays: 1 }));
    const history = taps(bins, '2026-11-01', '2026-11-08', '2026-11-15', '2026-11-22');
    const repeating = due({ daysBefore: 2, repeatDaily: true, time: '18:00' });
    const found = upcomingRings(
      repeating,
      context(bins, history),
      at('2026-11-26T12:00:00Z'),
      null,
      3,
    );
    expect(found.map(({ on, dueOn, satisfies }) => `${on} for ${dueOn}: ${satisfies}`)).toEqual([
      '2026-11-27 for 2026-11-29: false',
      '2026-11-28 for 2026-11-29: true',
      '2026-11-29 for 2026-11-29: true',
    ]);
    const [daily] = upcomingRings(
      due({ repeatDaily: true }),
      where,
      at('2026-11-15T07:00:00Z'),
      null,
      1,
    );
    expect(daily?.satisfies).toBe(true);
    const [oneOff] = upcomingRings(once(), where, at('2026-11-18T12:00:00Z'), null, 1);
    expect(oneOff?.satisfies).toBe(false);
  });
});

describe('the one-off a Snooze from its notification put off', () => {
  const rang = at('2026-11-20T17:00:00Z');

  it('stands unless set again since that ring', () => {
    expect(onceRangAt(once(), rang)).toBe(true);
    expect(onceRangAt(once(), at('2026-11-20T17:30:00Z'))).toBe(true);
    expect(onceRangAt(once({ setAt: at('2026-11-20T17:05:00Z') }), rang)).toBe(false);
  });

  it('stands when set for the minute it was set in, which rings within the grace', () => {
    expect(onceRangAt(once({ setAt: at('2026-11-20T17:00:30Z') }), rang)).toBe(true);
    const moved = once({ localAt: '2026-11-20T18:00', setAt: at('2026-11-20T17:00:30Z') });
    expect(onceRangAt(moved, rang)).toBe(false);
  });
});

describe('a ring a phone is about to give', () => {
  const where = context(sheets, sheetsDone);
  const stands = (reminder: EngineReminder, ring: string, now: string, on = where) =>
    ringStands(reminder, on, at(ring), at(now));

  it('stands while the reminder still rings then, rung by the scheduler or not', () => {
    expect(stands(due(), '2026-11-15T09:00:00Z', '2026-11-15T09:00:02Z')).toBe(true);
    const rang = due({ firedAt: at('2026-11-15T09:00:01Z') });
    expect(stands(rang, '2026-11-15T09:00:00Z', '2026-11-15T09:00:02Z')).toBe(true);
    expect(stands(once(), '2026-11-20T17:00:00Z', '2026-11-20T17:00:03Z')).toBe(true);
  });

  it('does not stand once the tracker is done, deleted, or the reminder moved', () => {
    const doneSince = context(sheets, [
      ...sheetsDone,
      done('2026-11-15', null, at('2026-11-15T08:00:00Z')),
    ]);
    expect(stands(due(), '2026-11-15T09:00:00Z', '2026-11-15T09:00:02Z', doneSince)).toBe(false);
    const deleted = context(sheets, sheetsDone, { deleted: true });
    expect(stands(due(), '2026-11-15T09:00:00Z', '2026-11-15T09:00:02Z', deleted)).toBe(false);
    expect(stands(due({ time: '10:00' }), '2026-11-15T09:00:00Z', '2026-11-15T09:00:02Z')).toBe(
      false,
    );
    const cancelled = context(sheets, [...sheetsDone, done('2026-11-19')]);
    expect(stands(once(), '2026-11-20T17:00:00Z', '2026-11-20T17:00:03Z', cancelled)).toBe(false);
  });

  it('stands for a snooze the scheduler spent ringing it, until the tracker is done', () => {
    const spent = due({ firedAt: at('2026-11-15T09:30:01Z') });
    const ring = '2026-11-15T09:30:00Z';
    expect(stands(spent, ring, '2026-11-15T09:30:03Z')).toBe(true);
    const doneSince = context(sheets, [
      ...sheetsDone,
      done('2026-11-15', null, at('2026-11-15T09:30:02Z')),
    ]);
    expect(stands(spent, ring, '2026-11-15T09:30:03Z', doneSince)).toBe(false);
    const onceSpent = once({ firedAt: at('2026-11-20T18:00:01Z') });
    expect(stands(onceSpent, '2026-11-20T18:00:00Z', '2026-11-20T18:00:02Z')).toBe(true);
    // A one-off moved on since it rang was put off: the ring was for the time it had.
    const movedSince = once({
      localAt: '2026-11-20T21:00',
      setAt: at('2026-11-20T18:05:00Z'),
      firedAt: at('2026-11-20T18:00:01Z'),
    });
    expect(stands(movedSince, '2026-11-20T18:00:00Z', '2026-11-20T18:10:00Z')).toBe(false);
    // Set before it rang, for 17:58 and then snoozed to 18:00, which the scheduler spent.
    const setBefore = once({
      localAt: '2026-11-20T17:58',
      setAt: at('2026-11-20T17:55:00Z'),
      firedAt: at('2026-11-20T18:00:01Z'),
    });
    expect(stands(setBefore, '2026-11-20T18:00:00Z', '2026-11-20T18:10:00Z')).toBe(true);
    // A ring the scheduler gave before this one says nothing of it.
    const earlier = due({ firedAt: at('2026-11-15T09:00:01Z') });
    expect(stands(earlier, ring, '2026-11-15T09:30:03Z')).toBe(false);
  });
});

describe('moving on', () => {
  const where = context(sheets, sheetsDone);

  it('spends a snooze that came and skips what came due meanwhile', () => {
    const snoozed = due({
      repeatDaily: true,
      snoozedUntil: at('2026-11-15T09:30:00Z'),
      snoozedFor: '2026-11-15',
    });
    const { reminder, next: ring } = moveOn(snoozed, where, at('2026-11-17T10:00:00Z'), true);
    expect(reminder).toMatchObject({
      snoozedUntil: null,
      snoozedFor: null,
      firedAt: at('2026-11-17T10:00:00Z'),
    });
    expect(ring?.at).toEqual(at('2026-11-18T09:00:00Z'));
  });

  it('keeps a snooze still to come', () => {
    const snoozed = once({ snoozedUntil: at('2026-11-20T18:00:00Z') });
    const { reminder, next: ring } = moveOn(snoozed, where, at('2026-11-20T17:00:05Z'), true);
    expect(reminder.snoozedUntil).toEqual(at('2026-11-20T18:00:00Z'));
    expect(ring?.at).toEqual(at('2026-11-20T18:00:00Z'));
  });

  it('leaves the last ring alone when it did not ring', () => {
    const { reminder, next: ring } = moveOn(
      once({ localAt: '2026-11-19T17:00' }),
      where,
      at('2026-11-20T17:05:00Z'),
      false,
    );
    expect(reminder.firedAt).toBeNull();
    expect(ring).toBeNull();
  });
});

describe('any calendar tracker', () => {
  it('rings after the instant asked, for a due date it is open for, on a day it allows', () => {
    holds(
      fc.property(
        calendarTrackers,
        dates(300),
        fc.integer({ min: 0, max: 30 }),
        fc.boolean(),
        (on, today, daysBefore, repeatDaily) => {
          const now = instantInZone(today, '12:00', 'UTC');
          const where = context(on);
          const ring = ringAfter(due({ daysBefore, repeatDaily }), where, now, now);
          if (!ring) return;
          expect(ring.at > now).toBe(true);
          const ringsOn = ring.at.toISOString().slice(0, 10);
          const dueOn = ring.dueOn!;
          expect(dueOn >= currentDueOn(on, [], today)!).toBe(true);
          expect(ringsOn >= addDays(dueOn, -daysBefore)).toBe(true);
          if (!repeatDaily) expect(ringsOn).toBe(addDays(dueOn, -daysBefore));
          else expect(currentDueOn(on, [], ringsOn)! <= dueOn).toBe(true);
        },
      ),
    );
  });
});

describe('a wall clock date and time', () => {
  it.each(['2026-11-20T17:00', '2028-02-29T00:00', '2999-12-31T23:59'])('accepts %s', (value) =>
    expect(localDateTimeSchema.parse(value)).toBe(value),
  );

  it.each([
    '2026-11-20 17:00',
    '2026-11-20T17:00:00',
    '2026-11-20T24:00',
    '2026-02-30T10:00',
    '1899-12-31T10:00',
    '2026-11-20T7:00',
    '',
  ])('refuses %j', (value) => expect(localDateTimeSchema.safeParse(value).success).toBe(false));
});

describe('a tracker with no schedule', () => {
  const sponge = unscheduled();

  it('never rings a due reminder, which waits for a schedule', () => {
    const where = context(sponge, [done('2026-11-01'), done('2026-11-20', '2026-11-15')]);
    expect(next(due(), where, '2026-11-18T12:00:00Z')).toBeNull();
    expect(
      next(due({ daysBefore: 3, repeatDaily: true }), where, '2026-11-18T12:00:00Z'),
    ).toBeNull();
    const snoozed = due({ snoozedUntil: at('2026-11-21T09:00:00Z'), snoozedFor: '2026-11-15' });
    expect(next(snoozed, where, '2026-11-20T12:00:00Z')).toBeNull();
    expect(upcomingRings(due(), where, at('2026-11-18T12:00:00Z'), null, 5)).toEqual([]);
  });

  it('lets no ring of a due reminder stand, even one the scheduler spent before', () => {
    const spent = due({ firedAt: at('2026-11-15T09:30:01Z') });
    const where = context(sponge, [done('2026-11-01')]);
    expect(ringStands(spent, where, at('2026-11-15T09:30:00Z'), at('2026-11-15T09:30:03Z'))).toBe(
      false,
    );
    const onceSpent = once({ firedAt: at('2026-11-20T18:00:01Z') });
    expect(
      ringStands(
        onceSpent,
        context(sponge),
        at('2026-11-20T18:00:00Z'),
        at('2026-11-20T18:00:02Z'),
      ),
    ).toBe(true);
  });

  it('rings a one-off, which a completion cancels', () => {
    expect(next(once(), context(sponge), '2026-11-19T13:00:00Z')).toBe(
      '2026-11-20T17:00:00.000Z for null',
    );
    expect(next(once(), context(sponge, [done('2026-11-19')]), '2026-11-19T13:00:00Z')).toBeNull();
  });
});

describe('a usage tracker', () => {
  const razor = {
    scheduleType: 'usage',
    schedule: { every: 5 },
    leadDays: null,
    escalation: 'standard',
  } as const;
  const use = (completedOn: CalendarDate, createdAt?: Date): ReminderCompletion => ({
    ...done(completedOn, null, createdAt),
    kind: 'use',
  });

  it('rings no due reminder, as it has no due date, however used', () => {
    const where = context(razor, [done('2026-11-10'), use('2026-11-12'), use('2026-11-19')]);
    expect(
      ringAfter(
        due({ repeatDaily: true }),
        where,
        at('2026-11-19T00:00:00Z'),
        at('2026-11-19T00:00:00Z'),
      ),
    ).toBeNull();
    const rang = due({ firedAt: at('2026-11-20T09:00:00Z') });
    expect(ringStands(rang, where, at('2026-11-20T09:00:00Z'), at('2026-11-20T09:00:00Z'))).toBe(
      false,
    );
  });

  it('rings a one-off that a use does not cancel, and a Bounce does', () => {
    const now = at('2026-11-19T09:00:00Z');
    const used = context(razor, [use('2026-11-19', at('2026-11-19T08:00:00Z'))]);
    expect(next(once(), used, now.toISOString())).toBe('2026-11-20T17:00:00.000Z for null');
    const bounced = context(razor, [done('2026-11-19', null, at('2026-11-19T08:00:00Z'))]);
    expect(ringAfter(once(), bounced, now, now)).toBeNull();
  });

  it('lets a ring stand after a use, but not after a Bounce', () => {
    const ring = at('2026-11-20T17:00:00Z');
    const rang = once({ firedAt: ring });
    const later = at('2026-11-20T18:00:00Z');
    expect(ringStands(rang, context(razor, [use('2026-11-20', later)]), ring, later)).toBe(true);
    expect(ringStands(rang, context(razor, [done('2026-11-20', null, later)]), ring, later)).toBe(
      false,
    );
  });
});

describe('uses on a tracker with due dates', () => {
  it('move no due date and ring nothing off', () => {
    const sheets = every(7, 'day');
    const history: ReminderCompletion[] = [
      done('2026-11-10'),
      { ...done('2026-11-15'), kind: 'use' },
    ];
    expect(next(due(), context(sheets, history), '2026-11-12T00:00:00Z')).toBe(
      '2026-11-17T09:00:00.000Z for 2026-11-17',
    );
  });
});
