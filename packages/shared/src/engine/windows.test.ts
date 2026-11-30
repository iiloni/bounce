import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { EngineCompletion } from './completions';
import { recomputeCompletions } from './completions';
import { occurrenceAfter } from './occurrences';
import type { EngineTracker, FixedCalendarSchedule } from './schedule';
import { type TrackerState, trackerState } from './state';
import { calendarSchedules, calendarTrackers, dates, holds } from './testing/arbitraries';
import { daily, log, logAll, monthly, row, targets, tracker, weekly } from './testing/builders';
import { active, plus, tap } from './testing/reference';
import { type CompletedTarget, missedOccurrences } from './windows';

const targetOf = (to: EngineTracker, rows: EngineCompletion[], on: string) => {
  const { dueOn, outsideWindow } = log(to, rows, on, { id: 'tap' }).find(({ id }) => id === 'tap')!;
  return { dueOn, outsideWindow };
};
const satisfies = (dueOn: string) => ({ dueOn, outsideWindow: false });
const flagged = (dueOn: string) => ({ dueOn, outsideWindow: true });
const NOTHING = { dueOn: null, outsideWindow: true };
const UNTRACKED = { dueOn: null, outsideWindow: false };

// ADR 0005, "Halfway to D".
describe('the halfway default', () => {
  const daysBefore = (date: string) => ({ anchor: date, startsOn: '2026-01-01' });
  it.each<[string, FixedCalendarSchedule, string, string, string, string]>([
    ['daily', daily(), '2026-12-01', '2026-12-01', '2026-12-02', '2026-12-02'],
    [
      'every 2 days, on time',
      daily({ interval: 2, ...daysBefore('2026-12-01') }),
      '2026-12-01',
      '2026-12-01',
      '2026-12-03',
      '2026-12-02',
    ],
    [
      'every 2 days, a day late',
      daily({ interval: 2, ...daysBefore('2026-12-01') }),
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-03',
    ],
    ['weekly on Sunday', weekly([0]), '2026-12-06', '2026-12-06', '2026-12-13', '2026-12-10'],
    ['the 1st', monthly([1, 15]), '2026-12-01', '2026-12-01', '2026-12-15', '2026-12-08'],
    ['the 15th', monthly([1, 15]), '2026-12-15', '2026-12-15', '2027-01-01', '2026-12-24'],
    ['monthly, on time', monthly([1]), '2026-12-01', '2026-12-01', '2027-01-01', '2026-12-17'],
    ['monthly, early', monthly([1]), '2026-12-01', '2026-11-25', '2027-01-01', '2026-12-17'],
    ['monthly, on Dec 20', monthly([1]), '2026-12-01', '2026-12-20', '2027-01-01', '2026-12-26'],
    ['monthly, on Dec 31', monthly([1]), '2026-12-01', '2026-12-31', '2027-01-01', '2027-01-01'],
    ['February', monthly([1]), '2027-02-01', '2027-02-01', '2027-03-01', '2027-02-15'],
    ['a leap February', monthly([1]), '2028-02-01', '2028-02-01', '2028-03-01', '2028-02-16'],
    ['the 31st', monthly([31]), '2027-01-31', '2027-01-31', '2027-02-28', '2027-02-14'],
  ])('%s', (_, schedule, previous, doneOn, due, opensOn) => {
    const to = tracker(schedule);
    const rows = [row(doneOn, previous)];
    const state = trackerState(to, rows, doneOn > previous ? doneOn : previous);
    expect(state.occurrence).toBe(due);
    expect(state.window?.opensOn).toBe(opensOn);
    expect(targetOf(to, rows, opensOn)).toEqual(satisfies(due));
    const dayBefore = plus(opensOn, -1);
    if (dayBefore > doneOn) expect(targetOf(to, rows, dayBefore)).toEqual(NOTHING);
  });

  it('measures from the latest date an occurrence was done', () => {
    const to = tracker(monthly([1]));
    const rows = [row('2026-12-01', '2026-12-01'), row('2026-12-20', '2026-12-01')];
    expect(trackerState(to, rows, '2026-12-21').window?.opensOn).toBe('2026-12-26');
    // A tap looks only at what came before it.
    expect(targetOf(to, rows, '2026-12-18')).toEqual(satisfies('2027-01-01'));
  });

  it('never opens after the due date, even when the last one was done past it', () => {
    const to = tracker(monthly([1]));
    const rows = [row('2027-01-05', '2026-12-01')];
    expect(trackerState(to, rows, '2027-01-05').window?.opensOn).toBe('2027-01-01');
  });

  it('opens on the due date when the one before was not done', () => {
    const to = tracker(monthly([1]));
    expect(trackerState(to, [row('2026-11-01', '2026-11-01')], '2027-01-01').window).toEqual({
      opensOn: '2027-01-01',
      closesOn: '2027-01-31',
      nextOpensOn: '2027-02-01',
    });
  });
});

// ADR 0005, "Example: default windows".
describe('rent on the 1st with default windows', () => {
  const rent = tracker(monthly([1]));
  const november = [row('2026-11-01', '2026-11-01')];
  const show = ({ status, daysUntilDue, dueOn, missedOn }: TrackerState) => ({
    status,
    days: daysUntilDue,
    dueOn,
    missedOn,
  });

  it('Nov 16: the early window opens', () => {
    expect(trackerState(rent, november, '2026-11-15').window?.opensOn).toBe('2026-11-16');
    expect(targetOf(rent, november, '2026-11-15')).toEqual(NOTHING);
    expect(targetOf(rent, november, '2026-11-16')).toEqual(satisfies('2026-12-01'));
  });

  it('Dec 1: due today', () => {
    expect(show(trackerState(rent, november, '2026-12-01'))).toEqual({
      status: 'dueToday',
      days: 0,
      dueOn: '2026-12-01',
      missedOn: null,
    });
    expect(targetOf(rent, november, '2026-12-01')).toEqual(satisfies('2026-12-01'));
  });

  it('done on Dec 1', () => {
    const rows = log(rent, november, '2026-12-01');
    expect(show(trackerState(rent, rows, '2026-12-03'))).toEqual({
      status: 'fresh',
      days: 29,
      dueOn: '2027-01-01',
      missedOn: null,
    });
    expect(targetOf(rent, rows, '2026-12-03')).toEqual(NOTHING);
    expect(targetOf(rent, rows, '2026-12-16')).toEqual(NOTHING);
    expect(targetOf(rent, rows, '2026-12-17')).toEqual(satisfies('2027-01-01'));
  });

  it('done late, on Dec 29', () => {
    const rows = log(rent, november, '2026-12-29');
    expect(targets(rows)['2026-12-29']).toBe('2026-12-01');
    expect(show(trackerState(rent, rows, '2026-12-30'))).toEqual({
      status: 'comingUp',
      days: 2,
      dueOn: '2027-01-01',
      missedOn: null,
    });
    expect(targetOf(rent, rows, '2026-12-30')).toEqual(NOTHING);
    expect(targetOf(rent, rows, '2026-12-31')).toEqual(satisfies('2027-01-01'));
  });

  it('not done', () => {
    expect(show(trackerState(rent, november, '2026-12-31'))).toEqual({
      status: 'overdue',
      days: -30,
      dueOn: '2026-12-01',
      missedOn: null,
    });
    const late = log(rent, november, '2026-12-31');
    expect(targets(late)['2026-12-31']).toBe('2026-12-01');
    expect(trackerState(rent, late, '2026-12-31').window?.opensOn).toBe('2027-01-01');

    for (const [date, status, days, dueOn, missedOn] of [
      ['2027-01-01', 'dueToday', 0, '2027-01-01', '2026-12-01'],
      ['2027-01-04', 'overdue', -3, '2027-01-01', '2026-12-01'],
      ['2027-02-01', 'dueToday', 0, '2027-02-01', '2027-01-01'],
    ] as const) {
      expect(show(trackerState(rent, november, date))).toEqual({ status, days, dueOn, missedOn });
      const rows = log(rent, november, date);
      expect(targets(rows)[date]).toBe(dueOn);
      expect(trackerState(rent, rows, date).missedOn).toBeNull();
    }
    expect(trackerState(rent, november, '2027-01-01').severity).toBe(0);
    expect(trackerState(rent, november, '2027-01-02').severity).toBeGreaterThan(0);
  });
});

// ADR 0005, "Example: set windows".
describe('rent on the 1st with set windows', () => {
  const rent = tracker(monthly([1], { earlyDays: 10, lateDays: 5 }));
  const november = [row('2026-11-01', '2026-11-01')];

  it.each<[string, TrackerState['status'], string, string | null, ReturnType<typeof satisfies>]>([
    ['2026-11-15', 'fresh', '2026-12-01', null, NOTHING as never],
    ['2026-11-20', 'fresh', '2026-12-01', null, NOTHING as never],
    ['2026-11-21', 'fresh', '2026-12-01', null, satisfies('2026-12-01')],
    ['2026-12-04', 'overdue', '2026-12-01', null, satisfies('2026-12-01')],
    ['2026-12-06', 'overdue', '2026-12-01', null, satisfies('2026-12-01')],
    ['2026-12-07', 'missed', '2026-12-01', '2026-12-01', flagged('2026-12-01')],
    ['2026-12-21', 'missed', '2026-12-01', '2026-12-01', flagged('2026-12-01')],
    ['2026-12-22', 'fresh', '2027-01-01', '2026-12-01', satisfies('2027-01-01')],
  ])('%s', (date, status, dueOn, missedOn, target) => {
    const state = trackerState(rent, november, date);
    expect({ status: state.status, dueOn: state.dueOn, missedOn: state.missedOn }).toEqual({
      status,
      dueOn,
      missedOn,
    });
    expect(targetOf(rent, november, date)).toEqual(target);
  });

  it('keeps growing while missed, and stays in Needs Bounce', () => {
    const on = (date: string) => trackerState(rent, november, date);
    expect(on('2026-12-07').phase).toBe('needsBounce');
    expect(on('2026-12-21').severity).toBeGreaterThan(on('2026-12-07').severity);
    expect(on('2026-12-07').severity).toBeGreaterThan(on('2026-12-06').severity);
    expect(on('2026-12-22').severity).toBe(0);
  });

  it('cannot be late with zero late days', () => {
    const strict = tracker(monthly([1], { lateDays: 0 }));
    expect(trackerState(strict, november, '2026-12-01').status).toBe('dueToday');
    expect(trackerState(strict, november, '2026-12-02').status).toBe('missed');
    expect(targetOf(strict, november, '2026-12-02')).toEqual(flagged('2026-12-01'));
    // With the default early window, the next one takes over on its own date.
    expect(trackerState(strict, november, '2026-12-31').status).toBe('missed');
    expect(trackerState(strict, november, '2027-01-01').status).toBe('dueToday');
  });

  it('lets a late window only narrow the default', () => {
    const wide = tracker(monthly([1], { lateDays: 90 }));
    expect(trackerState(wide, november, '2026-12-05').window?.closesOn).toBe('2026-12-31');
  });

  it('opens after the late window of a missed one, whatever the early days say', () => {
    const wide = tracker(monthly([1], { earlyDays: 60, lateDays: 5 }));
    expect(trackerState(wide, november, '2026-12-06').occurrence).toBe('2026-12-01');
    expect(trackerState(wide, november, '2026-12-07').occurrence).toBe('2027-01-01');
    expect(trackerState(wide, november, '2026-12-07').window?.opensOn).toBe('2026-12-07');
    // Done on time, the next one is open at once.
    const done = log(wide, november, '2026-12-01');
    expect(targetOf(wide, done, '2026-12-02')).toEqual(satisfies('2027-01-01'));
  });
});

describe('the first tracked occurrence', () => {
  it('is open from startsOn by default, also after Last Done', () => {
    const to = tracker(monthly([1], { startsOn: '2026-12-02' }));
    const rows = [row('2026-12-01', null, { initial: true })];
    expect(targetOf(to, rows, '2026-12-03')).toEqual(satisfies('2027-01-01'));
    expect(targetOf(to, rows, '2026-11-30')).toEqual(UNTRACKED);
    expect(trackerState(to, rows, '2026-12-01').window?.opensOn).toBe('2026-12-02');
  });

  it('is open from its early days when they are set, and not before startsOn', () => {
    const to = tracker(monthly([1], { startsOn: '2026-12-02', earlyDays: 10 }));
    expect(targetOf(to, [], '2026-12-21')).toEqual(NOTHING);
    expect(targetOf(to, [], '2026-12-22')).toEqual(satisfies('2027-01-01'));
    expect(targetOf(to, [], '2026-12-01')).toEqual(UNTRACKED);
    const early = tracker(monthly([1], { startsOn: '2026-12-20', earlyDays: 60 }));
    expect(trackerState(early, [], '2026-12-01').window?.opensOn).toBe('2026-12-20');
  });

  it('can start after the next date of the rule', () => {
    const to = tracker(monthly([1], { startsOn: '2027-03-10' }));
    const rows = [row('2026-11-20', '2026-11-18')];
    const state = trackerState(to, rows, '2026-11-29');
    expect(state).toMatchObject({ status: 'fresh', dueOn: '2027-04-01', lead: 1, missedOn: null });
    expect(targetOf(to, rows, '2026-12-01')).toEqual(UNTRACKED);
  });

  it('never has a Missed line, so a rule change ends one', () => {
    const before = tracker(monthly([1]));
    const rows = [row('2026-11-01', '2026-11-01')];
    expect(trackerState(before, rows, '2027-01-04').missedOn).toBe('2026-12-01');
    const after = tracker(monthly([10], { startsOn: '2027-01-04' }));
    expect(trackerState(after, rows, '2027-01-04').missedOn).toBeNull();
    expect(
      missedOccurrences(monthly([10], { startsOn: '2027-01-04' }), rows, '2027-01-04'),
    ).toEqual([]);
  });
});

describe('the Missed line', () => {
  const rent = tracker(monthly([1]));
  const november = [row('2026-11-01', '2026-11-01')];

  it('names the latest of several and is derived from the history', () => {
    expect(trackerState(rent, november, '2027-03-02').missedOn).toBe('2027-02-01');
    expect(
      missedOccurrences(monthly([1], { startsOn: '2026-10-02' }), november, '2027-03-02'),
    ).toEqual(['2026-12-01', '2027-01-01', '2027-02-01']);
  });

  it('goes with the next completion that satisfies an occurrence and returns with its undo', () => {
    const rows = log(rent, november, '2027-01-04');
    expect(trackerState(rent, rows, '2027-01-04').missedOn).toBeNull();
    expect(trackerState(rent, november, '2027-01-04').missedOn).toBe('2026-12-01');
    expect(missedOccurrences(monthly([1], { startsOn: '2026-11-01' }), rows, '2027-01-04')).toEqual(
      ['2026-12-01'],
    );
  });

  it('goes with a backdated tap that satisfies the missed occurrence', () => {
    const rows = log(rent, november, '2026-12-10');
    expect(targets(rows)['2026-12-10']).toBe('2026-12-01');
    expect(trackerState(rent, rows, '2027-01-04').missedOn).toBeNull();
    expect(missedOccurrences(monthly([1], { startsOn: '2026-11-01' }), rows, '2027-01-04')).toEqual(
      [],
    );
  });

  it('stays with a tap that satisfies nothing', () => {
    const to = tracker(monthly([1], { earlyDays: 5 }));
    const rows = log(to, november, '2027-01-03');
    // Dec 1 was passed over on Jan 1; its tap on Jan 3 satisfies Jan 1.
    expect(targets(rows)['2027-01-03']).toBe('2027-01-01');
    const stray = log(to, [...november, row('2027-02-10', '2027-02-01')], '2027-02-15');
    expect(targets(stray)['2027-02-15']).toBe('null!');
    expect(trackerState(to, stray, '2027-02-15').status).toBe('fresh');
  });

  it('does not count an occurrence whose late window closed until the next takes over', () => {
    const schedule = monthly([1], { startsOn: '2026-11-01', earlyDays: 10, lateDays: 5 });
    expect(missedOccurrences(schedule, november, '2026-12-21')).toEqual([]);
    expect(missedOccurrences(schedule, november, '2026-12-22')).toEqual(['2026-12-01']);
  });
});

// ADR 0005, "Later changes", is in completions.test.ts.

const histories = (rule: FixedCalendarSchedule): fc.Arbitrary<CompletedTarget[]> =>
  fc.array(
    fc.record({
      completedOn: dates(150),
      // Any occurrence at all, so histories no sequence of taps would make are covered too.
      dueOn: fc.option(
        dates(150).map((date) => occurrenceAfter(rule, date)),
        { nil: null, freq: 4 },
      ),
    }),
    { maxLength: 8 },
  );

const nearby = calendarSchedules.chain((rule) =>
  fc.tuple(dates(150), dates(400)).map(([startsOn, anchor]) =>
    // A yearly rule's windows would take the reference years of days to walk.
    ({ ...rule, startsOn, anchor, interval: Math.min(rule.interval, 3) }),
  ),
);

describe('windows in general', () => {
  it('agree with the rules written out, for any history', () => {
    holds(
      fc.property(
        nearby.chain((rule) => fc.tuple(fc.constant(rule), histories(rule), dates(200))),
        ([rule, rows, on]) => {
          const to = tracker(rule);
          const expected = active(rule, rows, on);
          const state = trackerState(to, rows, on);
          expect(state.occurrence).toBe(expected.due);
          expect(state.window).toEqual({
            opensOn: expected.opensOn,
            closesOn: expected.closesOn,
            nextOpensOn: expected.nextOpensOn,
          });
          if (state.status !== 'neverLogged') expect(state.missedOn).toBe(expected.missedOn);
          expect(missedOccurrences(rule, rows, on)).toEqual(expected.misses);

          // A date that has completions shares what they have.
          const others = rows.filter(({ completedOn }) => completedOn !== on);
          const earlier = others.map((each, index) =>
            row(each.completedOn, each.dueOn, { id: `${index}` }),
          );
          const own = recomputeCompletions(to, earlier, {
            type: 'add',
            completion: row(on, null, { id: 'tap', completedAt: new Date(0) }),
          }).own;
          if (on >= rule.startsOn) expect(own).toEqual(tap(rule, others, on));
        },
      ),
      600,
    );
  });

  it('are in order and never overlap those of an occurrence that was not done', () => {
    holds(
      fc.property(
        calendarSchedules.chain((rule) => fc.tuple(fc.constant(rule), histories(rule), dates(700))),
        ([rule, rows, on]) => {
          const state = trackerState(tracker(rule), rows, on);
          const { opensOn, closesOn, nextOpensOn } = state.window!;
          const due = state.occurrence!;
          const next = occurrenceAfter(rule, due);
          expect(opensOn <= due).toBe(true);
          expect(due <= closesOn).toBe(true);
          expect(closesOn < nextOpensOn).toBe(true);
          expect(nextOpensOn <= next).toBe(true);
          expect(on < nextOpensOn).toBe(true);
          expect(opensOn >= rule.startsOn || due > rule.startsOn).toBe(true);
          expect(state.missedOn === null || state.missedOn <= due).toBe(true);
        },
      ),
      500,
    );
  });

  it('move on and never back as dates advance without taps', () => {
    holds(
      fc.property(
        calendarSchedules.chain((rule) => fc.tuple(fc.constant(rule), histories(rule), dates())),
        ([rule, rows, from]) => {
          const to = tracker(rule);
          let last = trackerState(to, rows, from);
          for (let date = from, left = 60; left > 0; left -= 1) {
            date = plus(date, 1);
            const state = trackerState(to, rows, date);
            expect(state.occurrence! >= last.occurrence!).toBe(true);
            // It changes only on the day the next one's early window opens.
            if (state.occurrence !== last.occurrence) expect(date).toBe(last.window!.nextOpensOn);
            else expect(state.window).toEqual(last.window);
            last = state;
          }
        },
      ),
      100,
    );
  });

  it('let a tap satisfy at most one occurrence, and no occurrence twice', () => {
    holds(
      fc.property(
        calendarTrackers,
        fc.uniqueArray(dates(), { minLength: 1, maxLength: 30 }),
        (to, taps) => {
          let rows: EngineCompletion[] = [];
          for (const date of taps.sort()) {
            const before = trackerState(to, rows, date);
            rows = log(to, rows, date);
            const { dueOn, outsideWindow } = rows.at(-1)!;
            const after = trackerState(to, rows, date);
            if (dueOn === null) {
              expect(after.occurrence).toBe(before.occurrence);
              expect(after.missedOn === before.missedOn || before.lastCompletedOn === null).toBe(
                true,
              );
            } else {
              expect(dueOn).toBe(before.occurrence);
              expect(after.occurrence! > dueOn).toBe(true);
              expect(after.missedOn).toBeNull();
              expect(outsideWindow).toBe(date > before.window!.closesOn);
            }
          }
          const named = rows.flatMap(({ dueOn }) => dueOn ?? []);
          expect(new Set(named).size).toBe(named.length);
        },
      ),
    );
  });

  it('take two days in a row only when the second is at least halfway', () => {
    holds(
      fc.property(nearby, dates(150), fc.integer({ min: 1, max: 60 }), (rule, first, gap) => {
        const to = tracker({ ...rule, earlyDays: null });
        const second = plus(first, gap);
        const [a, b] = logAll(to, [first, second]);
        if (!a?.dueOn || !b?.dueOn || b.dueOn !== occurrenceAfter(rule, a.dueOn)) return;
        const from = first > a.dueOn ? first : a.dueOn;
        const days = (date: string) => Date.parse(date) / 86_400_000;
        expect(days(second) - days(from)).toBeGreaterThanOrEqual((days(b.dueOn) - days(from)) / 2);
      }),
      500,
    );
  });
});
