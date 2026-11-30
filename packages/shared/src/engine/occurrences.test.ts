import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { toDay } from './dates';
import {
  compileRule,
  occurrenceAfter,
  occurrenceAtOrBefore,
  occurrencesBetween,
  ruleAfter,
  ruleAtOrBefore,
} from './occurrences';
import type { FixedCalendarSchedule } from './schedule';
import { calendarSchedules, dates, holds } from './testing/arbitraries';
import { daily, monthly, nthWeekday, weekly, yearly } from './testing/builders';
import { plus, ruleDates } from './testing/reference';

const take = (rule: FixedCalendarSchedule, after: string, count: number) => {
  const found: string[] = [];
  for (let date = after; found.length < count; found.push(date)) date = occurrenceAfter(rule, date);
  return found;
};

describe('occurrences', () => {
  it('repeats every few days, counted from the anchor both ways', () => {
    const rule = daily({ interval: 3, anchor: '2026-12-30', startsOn: '2026-12-01' });
    expect(take(rule, '2026-12-22', 4)).toEqual([
      '2026-12-24',
      '2026-12-27',
      '2026-12-30',
      '2027-01-02',
    ]);
  });

  it('repeats on chosen weekdays, whatever order they are in', () => {
    expect(take(weekly([5, 1]), '2026-12-02', 3)).toEqual([
      '2026-12-04',
      '2026-12-07',
      '2026-12-11',
    ]);
  });

  it('counts weeks from the Sunday of the anchor', () => {
    // 2026-12-02 is a Wednesday; its week runs from Sunday Nov 29 to Saturday Dec 5.
    const rule = weekly([0, 6], { interval: 2, anchor: '2026-12-02' });
    expect(take(rule, '2026-11-28', 4)).toEqual([
      '2026-11-29',
      '2026-12-05',
      '2026-12-13',
      '2026-12-19',
    ]);
  });

  it('takes several days of the month', () => {
    expect(take(monthly([15, 1]), '2026-11-15', 4)).toEqual([
      '2026-12-01',
      '2026-12-15',
      '2027-01-01',
      '2027-01-15',
    ]);
  });

  it('falls on the last day of a month too short, once', () => {
    expect(occurrencesBetween(monthly([31]), '2027-01-01', '2027-05-01')).toEqual([
      '2027-01-31',
      '2027-02-28',
      '2027-03-31',
      '2027-04-30',
    ]);
    expect(occurrencesBetween(monthly([29, 30, 31]), '2028-02-01', '2028-04-30')).toEqual([
      '2028-02-29',
      '2028-03-29',
      '2028-03-30',
      '2028-03-31',
      '2028-04-29',
      '2028-04-30',
    ]);
  });

  it('counts months from the one the anchor is in', () => {
    const rule = monthly([10, 20], { interval: 5, anchor: '2026-12-15' });
    expect(take(rule, '2026-12-10', 4)).toEqual([
      '2026-12-20',
      '2027-05-10',
      '2027-05-20',
      '2027-10-10',
    ]);
  });

  it('takes the nth or last weekday of the month', () => {
    expect(take(nthWeekday(2, 2), '2026-11-29', 3)).toEqual([
      '2026-12-08',
      '2027-01-12',
      '2027-02-09',
    ]);
    expect(take(nthWeekday(-1, 5), '2026-11-29', 3)).toEqual([
      '2026-12-25',
      '2027-01-29',
      '2027-02-26',
    ]);
  });

  it("takes a yearly rule's month and day from the anchor", () => {
    expect(take(yearly('2024-02-29'), '2026-12-01', 3)).toEqual([
      '2027-02-28',
      '2028-02-29',
      '2029-02-28',
    ]);
    expect(take(yearly('2026-12-31', { interval: 10 }), '2026-12-31', 2)).toEqual([
      '2036-12-31',
      '2046-12-31',
    ]);
  });

  it('tracks nothing before startsOn', () => {
    const rule = monthly([1], { startsOn: '2026-12-02' });
    expect(occurrenceAtOrBefore(rule, '2026-12-31')).toBeNull();
    expect(occurrenceAtOrBefore(rule, '2027-01-01')).toBe('2027-01-01');
    expect(occurrenceAfter(rule, '2020-05-05')).toBe('2027-01-01');
    expect(occurrencesBetween(rule, '2026-01-01', '2027-02-01')).toEqual([
      '2027-01-01',
      '2027-02-01',
    ]);
    expect(occurrencesBetween(rule, '2026-01-01', '2026-12-31')).toEqual([]);
    expect(occurrencesBetween(rule, '2027-03-01', '2027-01-01')).toEqual([]);
  });

  it('reaches far dates from a far anchor without walking there', () => {
    const rule = daily({ anchor: '1900-01-01', startsOn: '1900-01-01', interval: 7 });
    expect(occurrenceAfter(rule, '2999-12-31')).toBe('3000-01-06');
    expect(occurrenceAtOrBefore(rule, '2999-12-31')).toBe('2999-12-30');
    expect(
      occurrenceAfter(
        yearly('2999-12-31', { interval: 999, startsOn: '1900-01-01' }),
        '1900-01-01',
      ),
    ).toBe('2000-12-31');
    expect(occurrenceAfter(yearly('2999-12-31', { interval: 999 }), '2999-12-31')).toBe(
      '3998-12-31',
    );
  });

  it('looks at two periods at most for each', () => {
    holds(
      fc.property(calendarSchedules, dates(300_000), (schedule, date) => {
        const rule = compileRule(schedule);
        let looked = 0;
        const counted = {
          ...rule,
          datesIn: (period: number) => {
            looked += 1;
            return rule.datesIn(period);
          },
        };
        ruleAfter(counted, toDay(date));
        ruleAtOrBefore(counted, toDay(date));
        expect(looked).toBeLessThanOrEqual(4);
      }),
    );
  });

  it('agrees with asking every day whether it is one', () => {
    holds(
      fc.property(
        calendarSchedules,
        dates(),
        fc.integer({ min: 0, max: 500 }),
        (rule, from, days) => {
          const to = plus(from, days);
          const expected = ruleDates(rule, from, to).filter((date) => date >= rule.startsOn);
          expect(occurrencesBetween(rule, from, to)).toEqual(expected);
          if (expected.length > 0) {
            expect(occurrenceAfter(rule, plus(from, -1))).toBe(expected[0]);
            expect(occurrenceAtOrBefore(rule, to)).toBe(expected.at(-1));
          }
          const latest = occurrenceAtOrBefore(rule, from);
          if (latest !== null) {
            expect(latest >= rule.startsOn && latest <= from).toBe(true);
            expect(occurrenceAfter(rule, plus(latest, -1))).toBe(latest);
            expect(occurrenceAfter(rule, latest) > from).toBe(true);
          } else {
            expect(occurrenceAfter(rule, from) >= rule.startsOn).toBe(true);
          }
        },
      ),
      400,
    );
  });

  it('steps forward and back over the same dates', () => {
    holds(
      fc.property(calendarSchedules, dates(5000), (rule, date) => {
        const next = occurrenceAfter(rule, date);
        const after = occurrenceAfter(rule, next);
        expect(after > next).toBe(true);
        expect(occurrenceAtOrBefore(rule, plus(after, -1))).toBe(next);
        expect(occurrenceAtOrBefore(rule, after)).toBe(after);
      }),
    );
  });
});
