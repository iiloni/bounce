import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ESCALATION_K } from './constants';
import { dateInZone } from './dates';
import { occurrenceAfter } from './occurrences';
import { leadDaysSchema } from './schedule';
import { currentDueOn, curve, decay, trackerState } from './state';
import { dates, holds, relativeTrackers, trackers } from './testing/arbitraries';
import {
  daily,
  every,
  log,
  monthly,
  row,
  tracker,
  unscheduled,
  weekly,
  yearly,
} from './testing/builders';
import { plus, relativeDue } from './testing/reference';

// ADR 0006, "Example".
describe('every 14 days, Standard', () => {
  const sheets = every(14, 'day');
  const rows = [row('2026-11-01')];

  it.each([
    [0, '2026-11-01', 'fresh', 1, 0, 1],
    [7, '2026-11-08', 'fresh', 0.911, 0, 0.956],
    [12, '2026-11-13', 'comingUp', 0.457, 0, 0.729],
    [14, '2026-11-15', 'needsBounce', 0, 0, 0.5],
    [18, '2026-11-19', 'needsBounce', 0, 0.414, 0.293],
  ] as const)('e = %i', (elapsed, date, phase, lead, severity, freshness) => {
    const state = trackerState(sheets, rows, date);
    expect(state.elapsedDays).toBe(elapsed);
    expect(state.phase).toBe(phase);
    expect(state.lead).toBeCloseTo(lead, 3);
    expect(state.severity).toBeCloseTo(severity, 3);
    expect(state.freshness).toBeCloseTo(freshness, 3);
  });

  it('says what a row shows', () => {
    expect(trackerState(sheets, rows, '2026-11-18')).toMatchObject({
      status: 'overdue',
      lastCompletedOn: '2026-11-01',
      dueOn: '2026-11-15',
      daysUntilDue: -3,
      elapsedDays: 17,
      intervalDays: 14,
      occurrence: null,
      window: null,
      missedOn: null,
    });
    expect(trackerState(sheets, rows, '2026-11-11').status).toBe('fresh');
    // L is 3.5 and is not rounded, so the lead window opens after 10.5 days.
    expect(trackerState(sheets, rows, '2026-11-12').status).toBe('comingUp');
    expect(trackerState(sheets, rows, '2026-11-15').status).toBe('dueToday');
    expect(trackerState(sheets, rows, '2026-11-16').status).toBe('overdue');
  });
});

describe('relative schedules', () => {
  it.each([
    [1, 'day', '2026-12-31', '2027-01-01'],
    [2, 'week', '2026-12-25', '2027-01-08'],
    [1, 'month', '2027-01-31', '2027-02-28'],
    [1, 'month', '2028-01-31', '2028-02-29'],
    [1, 'month', '2027-02-28', '2027-03-28'],
    [12, 'month', '2028-02-29', '2029-02-28'],
    [3, 'month', '2026-11-30', '2027-02-28'],
    [999, 'month', '2026-11-30', '2110-02-28'],
    [999, 'day', '2026-11-30', '2029-08-25'],
  ] as const)('%i %s after %s is %s', (count, unit, last, due) => {
    const to = every(count, unit);
    expect(trackerState(to, [row(last)], last).dueOn).toBe(due);
    expect(currentDueOn(to, [row(last)], '2030-01-01')).toBe(due);
  });

  it('follow the latest date logged, whatever order the rows are in', () => {
    const rows = [row('2026-11-20'), row('2026-11-28'), row('2026-11-01')];
    expect(trackerState(every(3, 'day'), rows, '2026-11-29').dueOn).toBe('2026-12-01');
  });

  it('agree with stepping through the calendar', () => {
    holds(
      fc.property(relativeTrackers, dates(20_000), (to, last) => {
        if (to.scheduleType !== 'relative') return;
        expect(currentDueOn(to, [row(last)], last)).toBe(relativeDue(to.schedule, last));
      }),
      500,
    );
  });

  it('read a last date ahead of today as just done', () => {
    // Logged in Auckland on Nov 30, then the home moved to Los Angeles, where it is Nov 29.
    const now = new Date('2026-11-29T20:00:00Z');
    const logged = dateInZone(now, 'Pacific/Auckland');
    const today = dateInZone(now, 'America/Los_Angeles');
    expect([logged, today]).toEqual(['2026-11-30', '2026-11-29']);
    const state = trackerState(every(1, 'day'), [row(logged)], today);
    expect(state).toMatchObject({
      status: 'fresh',
      elapsedDays: 0,
      lead: 1,
      severity: 0,
      freshness: 1,
      dueOn: '2026-12-01',
      daysUntilDue: 2,
    });
  });

  it('turn overdue at the midnight after the due date, with no regard to clock changes', () => {
    // New York fell back on Nov 1, so that day was 25 hours long.
    const to = every(7, 'day');
    const rows = [row('2026-10-25')];
    const at = (instant: string) =>
      trackerState(to, rows, dateInZone(new Date(instant), 'America/New_York')).status;
    expect(at('2026-11-01T03:59:59Z')).toBe('comingUp');
    expect(at('2026-11-01T04:00:00Z')).toBe('dueToday');
    expect(at('2026-11-02T04:59:59Z')).toBe('dueToday');
    expect(at('2026-11-02T05:00:00Z')).toBe('overdue');
    // Apia had no Dec 30: what was due on it was overdue as soon as Dec 29 ended.
    const apia = (instant: string) =>
      trackerState(to, [row('2011-12-23')], dateInZone(new Date(instant), 'Pacific/Apia')).status;
    expect(apia('2011-12-30T09:59:59Z')).toBe('comingUp');
    expect(apia('2011-12-30T10:00:00Z')).toBe('overdue');
  });
});

describe('fixed calendars', () => {
  it('measure the interval between the surrounding occurrences', () => {
    const rent = tracker(monthly([1, 15]));
    const rows = [row('2026-12-01', '2026-12-01')];
    expect(trackerState(rent, rows, '2026-12-10')).toMatchObject({
      dueOn: '2026-12-15',
      intervalDays: 14,
      elapsedDays: 9,
    });
    const both = [...rows, row('2026-12-15', '2026-12-15')];
    expect(trackerState(rent, both, '2026-12-20')).toMatchObject({
      dueOn: '2027-01-01',
      intervalDays: 17,
      elapsedDays: 5,
    });
  });

  it('start the first tracked cycle at the occurrence before it, tracked or not', () => {
    const rent = tracker(monthly([1], { startsOn: '2026-11-20' }));
    expect(trackerState(rent, [row('2026-11-19')], '2026-11-25')).toMatchObject({
      dueOn: '2026-12-01',
      intervalDays: 30,
      elapsedDays: 24,
      status: 'comingUp',
    });
  });

  it('read as fully fresh when done early', () => {
    const rent = tracker(monthly([1]));
    const rows = log(rent, [row('2026-11-01', '2026-11-01')], '2026-11-20');
    expect(trackerState(rent, rows, '2026-11-20')).toMatchObject({
      dueOn: '2027-01-01',
      elapsedDays: 0,
      lead: 1,
      freshness: 1,
      status: 'fresh',
    });
  });

  it('reach Needs Bounce every day when daily', () => {
    const pills = tracker(daily());
    const rows = [row('2026-12-01', '2026-12-01')];
    expect(trackerState(pills, rows, '2026-12-01').status).toBe('fresh');
    expect(trackerState(pills, rows, '2026-12-02')).toMatchObject({
      phase: 'needsBounce',
      status: 'dueToday',
      severity: 0,
      freshness: 0.5,
    });
  });

  it('keep their state when a coinciding snapshot survives a rule change', () => {
    // Jan 1 was paid early, then the rule gained the 15th.
    const rows = [row('2026-12-18', '2027-01-01')];
    const to = tracker(monthly([1, 15], { startsOn: '2026-12-20' }));
    expect(trackerState(to, rows, '2026-12-20')).toMatchObject({
      dueOn: '2027-01-15',
      missedOn: null,
    });
  });

  it('take an early relative completion for the occurrence it was due on', () => {
    // Done Nov 29 for Dec 1, then switched to the 1st of the month.
    const rows = [row('2026-11-29', '2026-12-01')];
    const to = tracker(monthly([1], { startsOn: '2026-11-30' }));
    expect(trackerState(to, rows, '2026-11-30').dueOn).toBe('2027-01-01');
  });

  it('hold up far in the past and the future', () => {
    const rule = weekly([0], { startsOn: '1900-01-01', anchor: '1900-01-01' });
    expect(trackerState(tracker(rule), [], '2999-12-31')).toMatchObject({
      status: 'overdue',
      severity: expect.any(Number),
    });
    const rare = yearly('2999-12-31', { interval: 999, startsOn: '1900-01-01' });
    expect(trackerState(tracker(rare), [row('1900-01-01')], '1900-01-01').dueOn).toBe('2000-12-31');
    expect(trackerState(tracker(rare), [row('2999-12-31', '2999-12-31')], '2999-12-31').dueOn).toBe(
      '3998-12-31',
    );
    // The date before the first one is in the year 952.
    const rarer = yearly('2950-07-04', { interval: 999, startsOn: '1900-01-01' });
    expect(trackerState(tracker(rarer), [row('1900-01-01')], '1900-01-01')).toMatchObject({
      dueOn: '1951-07-04',
      status: 'fresh',
    });
    const state = trackerState(every(1, 'day'), [row('1900-01-01')], '2999-12-31');
    expect(state.severity).toBe(1);
    expect(state.freshness).toBe(0);
  });
});

describe('lead time', () => {
  it('is a quarter of the interval up to a week, or the override up to the interval', () => {
    const opensAt = (leadDays: number | null) => {
      const to = every(60, 'day', { leadDays });
      let day = 0;
      while (trackerState(to, [row('2026-01-01')], plus('2026-01-01', day)).phase === 'fresh')
        day += 1;
      return day;
    };
    expect(opensAt(null)).toBe(53);
    expect(opensAt(1)).toBe(59);
    expect(opensAt(14)).toBe(46);
    expect(opensAt(60)).toBe(0);
    expect(opensAt(365)).toBe(0);
  });

  it('falls straight from full when it covers the whole interval', () => {
    for (const leadDays of [4, 10]) {
      const to = every(4, 'day', { leadDays });
      const rows = [row('2026-11-01')];
      const at = (date: string) => trackerState(to, rows, date);
      expect(at('2026-11-01')).toMatchObject({ phase: 'comingUp', lead: 1, freshness: 1 });
      expect(at('2026-11-02')).toMatchObject({ phase: 'comingUp', lead: 0.75, freshness: 0.875 });
      expect(at('2026-11-03')).toMatchObject({ phase: 'comingUp', lead: 0.5, freshness: 0.75 });
      expect(at('2026-11-04')).toMatchObject({ phase: 'comingUp', lead: 0.25 });
      expect(at('2026-11-05')).toMatchObject({ phase: 'needsBounce', lead: 0, freshness: 0.5 });
    }
    // One day short of the interval keeps the usual curve.
    const shorter = curve(0.5, 4, { leadDays: 3, escalation: 'standard' });
    expect(shorter.lead).toBeCloseTo(1 - 0.2 * 0.25, 12);
    expect(curve(1, 4, { leadDays: 3, escalation: 'standard' }).lead).toBeCloseTo(0.8, 12);
  });

  it('is never a division by zero', () => {
    for (const leadDays of [0, 1, 14]) {
      expect(
        trackerState(every(14, 'day', { leadDays }), [row('2026-11-01')], '2026-11-15'),
      ).toMatchObject({ status: 'dueToday', lead: 0, severity: 0, freshness: 0.5 });
    }
    expect(leadDaysSchema.safeParse(0).success).toBe(false);
    for (const days of [null, 1, 365]) expect(leadDaysSchema.parse(days)).toBe(days);
    for (const days of [366, 1.5, Number.NaN]) {
      expect(leadDaysSchema.safeParse(days).success).toBe(false);
    }
  });

  it('follows a schedule edit at once', () => {
    const rows = [row('2026-11-01', '2026-10-30')];
    expect(trackerState(every(30, 'day'), rows, '2026-11-20').phase).toBe('fresh');
    expect(trackerState(every(21, 'day'), rows, '2026-11-20').phase).toBe('comingUp');
    expect(trackerState(every(7, 'day'), rows, '2026-11-20').phase).toBe('needsBounce');
    expect(
      trackerState(tracker(monthly([25], { startsOn: '2026-11-20' })), rows, '2026-11-20'),
    ).toMatchObject({ dueOn: '2026-11-25', missedOn: null, lastCompletedOn: '2026-11-01' });
  });
});

// ADR 0006, "Never logged".
describe('never logged', () => {
  it('has nothing to show on a relative schedule', () => {
    expect(trackerState(every(14, 'day'), [], '2026-11-29')).toEqual({
      phase: 'needsBounce',
      status: 'neverLogged',
      lastCompletedOn: null,
      dueOn: null,
      daysUntilDue: null,
      elapsedDays: null,
      intervalDays: null,
      occurrence: null,
      window: null,
      missedOn: null,
      lead: 0,
      severity: 0,
      freshness: null,
      usage: null,
    });
    expect(currentDueOn(every(14, 'day'), [], '2026-11-29')).toBeNull();
    // Each is its own object, for a caller that adds to it.
    const again = trackerState(every(14, 'day'), [], '2026-11-29');
    expect(again).not.toBe(trackerState(every(14, 'day'), [], '2026-11-29'));
  });

  it('reads the same on a calendar until its first occurrence is overdue', () => {
    const rent = tracker(monthly([1], { startsOn: '2026-11-10' }));
    for (const date of ['2026-11-10', '2026-11-30', '2026-12-01']) {
      expect(trackerState(rent, [], date)).toMatchObject({
        phase: 'needsBounce',
        status: 'neverLogged',
        dueOn: null,
        missedOn: null,
        lead: 0,
        severity: 0,
        freshness: null,
        occurrence: '2026-12-01',
        window: { opensOn: '2026-11-10', closesOn: '2026-12-31', nextOpensOn: '2027-01-01' },
      });
      // A reminder has a date to hang on all the same.
      expect(currentDueOn(rent, [], date)).toBe('2026-12-01');
    }
  });

  it('then shows its due date, severity and Missed line, and no freshness', () => {
    const rent = tracker(monthly([1], { startsOn: '2026-11-10' }));
    const logged = [row('2026-11-09')];
    const overdue = trackerState(rent, [], '2026-12-04');
    expect(overdue).toEqual({
      ...trackerState(rent, logged, '2026-12-04'),
      lastCompletedOn: null,
      freshness: null,
    });
    expect(overdue).toMatchObject({ status: 'overdue', dueOn: '2026-12-01', daysUntilDue: -3 });
    expect(overdue.severity).toBeGreaterThan(0);
    expect(trackerState(rent, [], '2027-01-01')).toMatchObject({
      phase: 'needsBounce',
      status: 'dueToday',
      severity: 0,
      missedOn: '2026-12-01',
    });
  });

  it('reads as missed, and stays in Needs Bounce once the next one is ahead', () => {
    const rent = tracker(monthly([1], { startsOn: '2026-11-10', earlyDays: 10, lateDays: 5 }));
    expect(trackerState(rent, [], '2026-12-07')).toMatchObject({
      status: 'missed',
      missedOn: '2026-12-01',
      freshness: null,
    });
    expect(trackerState(rent, [], '2026-12-22')).toMatchObject({
      phase: 'needsBounce',
      status: 'fresh',
      dueOn: '2027-01-01',
      missedOn: '2026-12-01',
      freshness: null,
    });
  });

  it('ends with any completion, also one that satisfies nothing', () => {
    const rent = tracker(monthly([1], { startsOn: '2026-11-10', earlyDays: 5 }));
    const rows = log(rent, [], '2026-11-15');
    expect(rows[0]).toMatchObject({ dueOn: null, outsideWindow: true });
    expect(trackerState(rent, rows, '2026-11-15')).toMatchObject({
      phase: 'fresh',
      status: 'fresh',
      dueOn: '2026-12-01',
    });
  });
});

describe('the curves', () => {
  const tracks = fc.record({
    interval: fc.integer({ min: 1, max: 2000 }),
    leadDays: fc.option(fc.integer({ min: 1, max: 365 }), { nil: null }),
    escalation: fc.constantFrom('gentle' as const, 'standard' as const, 'steep' as const),
  });

  it('are bounded, lead falls and severity grows', () => {
    holds(
      fc.property(
        tracks,
        fc.double({ min: 0, max: 5000, noNaN: true }),
        fc.double({ min: 0, max: 100, noNaN: true }),
        ({ interval, ...settings }, elapsed, more) => {
          const now = curve(elapsed, interval, settings);
          const later = curve(elapsed + more, interval, settings);
          for (const { lead, severity } of [now, later]) {
            expect(lead >= 0 && lead <= 1).toBe(true);
            expect(severity >= 0 && severity <= 1).toBe(true);
            expect(lead === 0 || severity === 0).toBe(true);
          }
          // Give or take the last bit of a double.
          expect(later.lead).toBeLessThanOrEqual(now.lead + 1e-12);
          expect(later.severity).toBeGreaterThanOrEqual(now.severity - 1e-12);
        },
      ),
      1000,
    );
  });

  it('meet at the edges of the lead window and on the due date', () => {
    holds(
      fc.property(tracks, ({ interval, ...settings }) => {
        const lead = settings.leadDays ?? Math.min(7, interval / 4);
        const opens = interval - Math.min(lead, interval);
        const step = 1e-9;
        expect(curve(0, interval, settings).lead).toBe(1);
        if (opens > 0) {
          expect(curve(opens - step, interval, settings).lead).toBeCloseTo(0.8, 6);
          expect(curve(opens, interval, settings).lead).toBeCloseTo(0.8, 10);
        } else {
          expect(curve(interval / 2, interval, settings).lead).toBeCloseTo(0.5, 10);
        }
        expect(curve(interval - step, interval, settings).lead).toBeCloseTo(0, 6);
        expect(curve(interval, interval, settings).severity).toBe(0);
        expect(curve(interval + step, interval, settings).severity).toBeCloseTo(0, 6);
      }),
    );
  });

  it('decay as the exponential does, with basic arithmetic only', () => {
    expect(decay(0)).toBe(1);
    expect(decay(41)).toBe(0);
    holds(
      fc.property(fc.double({ min: 0, max: 40, noNaN: true }), (x) => {
        expect(Math.abs(decay(x) / Math.exp(-x) - 1)).toBeLessThan(1e-13);
      }),
      1000,
    );
    // Pinned to the bit. `Math.exp` gives ...5491 for the second one.
    expect(decay(0.5345224838248488)).toBe(0.5859490234874097);
    expect(decay(7.25)).toBe(0.000710174388842549);
  });

  it('follow the escalation', () => {
    expect(ESCALATION_K).toEqual({ gentle: 5, standard: 2, steep: 0.75 });
    const at = (escalation: 'gentle' | 'standard' | 'steep') =>
      curve(18, 14, { leadDays: null, escalation }).severity;
    for (const escalation of ['gentle', 'standard', 'steep'] as const) {
      expect(at(escalation)).toBeCloseTo(
        1 - Math.exp(-4 / (ESCALATION_K[escalation] * Math.sqrt(14))),
        12,
      );
    }
  });
});

describe('states in general', () => {
  it('are bounded, monotonic and 0.5 fresh on the due date', () => {
    holds(
      fc.property(trackers, dates(), fc.boolean(), (to, last, satisfied) => {
        const rule = to.scheduleType === 'fixed_calendar' ? to.schedule : null;
        const dueOn = rule && satisfied ? occurrenceAfter(rule, last) : null;
        const rows = [row(last, dueOn)];
        let date = last;
        let before = trackerState(to, rows, date);
        for (let left = 80; left > 0; left -= 1) {
          date = plus(date, 1);
          const state = trackerState(to, rows, date);
          const { lead, severity, freshness, phase, status, daysUntilDue } = state;
          expect(lead >= 0 && lead <= 1 && severity >= 0 && severity <= 1).toBe(true);
          expect(freshness! >= 0 && freshness! <= 1).toBe(true);
          expect(phase === 'needsBounce').toBe(daysUntilDue! <= 0);
          if (daysUntilDue === 0) {
            expect(status).toBe('dueToday');
            expect(freshness).toBe(0.5);
          }
          if (daysUntilDue! > 0) {
            expect(status).toBe(phase);
            expect(freshness! > 0.5).toBe(true);
            expect(severity).toBe(0);
          }
          if (daysUntilDue! < 0) {
            expect(['overdue', 'missed']).toContain(status);
            expect(freshness! < 0.5).toBe(true);
            expect(lead).toBe(0);
          }
          expect(status === 'missed').toBe(
            state.missedOn !== null && state.missedOn === state.dueOn,
          );
          if (state.dueOn === before.dueOn) {
            expect(lead).toBeLessThanOrEqual(before.lead + 1e-12);
            expect(severity).toBeGreaterThanOrEqual(before.severity - 1e-12);
            expect(freshness!).toBeLessThanOrEqual(before.freshness! + 1e-12);
          }
          before = state;
        }
      }),
      150,
    );
  });

  it('change nothing they are given and repeat exactly', () => {
    holds(
      fc.property(trackers, dates(), dates(), (to, last, on) => {
        const rows = Object.freeze([Object.freeze(row(last))]);
        const frozen = Object.freeze({ ...to, schedule: Object.freeze(to.schedule) }) as typeof to;
        expect(trackerState(frozen, rows, on)).toEqual(trackerState(to, rows, on));
      }),
    );
  });

  it('refuse dates that are not', () => {
    expect(() => trackerState(every(1, 'day'), [], '2026-02-30')).toThrow(RangeError);
    expect(() => trackerState(every(1, 'day'), [row('2026-01-01')], 'today')).toThrow(RangeError);
  });
});

describe('no schedule', () => {
  const sponge = unscheduled({ leadDays: 3, escalation: 'steep' });

  it('is never due, and says only how long ago it was done', () => {
    expect(trackerState(sponge, [row('2026-11-01'), row('2026-11-20')], '2026-11-25')).toEqual({
      phase: null,
      status: 'unscheduled',
      lastCompletedOn: '2026-11-20',
      dueOn: null,
      daysUntilDue: null,
      elapsedDays: 5,
      intervalDays: null,
      occurrence: null,
      window: null,
      missedOn: null,
      lead: 0,
      severity: 0,
      freshness: null,
      usage: null,
    });
    expect(trackerState(sponge, [row('2026-11-25')], '2026-11-25').elapsedDays).toBe(0);
  });

  it('has no elapsed days before it is logged, and none below zero after a move west', () => {
    expect(trackerState(sponge, [], '2026-11-25')).toMatchObject({
      phase: null,
      status: 'unscheduled',
      lastCompletedOn: null,
      elapsedDays: null,
    });
    expect(trackerState(sponge, [row('2026-11-26')], '2026-11-25').elapsedDays).toBe(0);
  });

  it('has no due date, whatever its history', () => {
    expect(currentDueOn(sponge, [], '2026-11-25')).toBeNull();
    expect(currentDueOn(sponge, [row('2026-11-01', '2026-11-01')], '2026-11-25')).toBeNull();
  });
});
