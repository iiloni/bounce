import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { escalationSchema, prioritySchema, trackerScheduleSchema } from './schedule';
import { calendarSchedules, holds, relativeSchedules } from './testing/arbitraries';
import { daily, monthly, nthWeekday, weekly, yearly } from './testing/builders';

const relative = (schedule: unknown) =>
  trackerScheduleSchema.safeParse({ scheduleType: 'relative', schedule }).success;
const calendar = (schedule: unknown) =>
  trackerScheduleSchema.safeParse({ scheduleType: 'fixed_calendar', schedule }).success;

describe('trackerScheduleSchema', () => {
  it('accepts every schedule the engine can be given, unchanged', () => {
    holds(
      fc.property(relativeSchedules, (schedule) => {
        const value = { scheduleType: 'relative', schedule };
        expect(trackerScheduleSchema.parse(value)).toEqual(value);
      }),
      50,
    );
    holds(
      fc.property(calendarSchedules, (schedule) => {
        const value = { scheduleType: 'fixed_calendar', schedule };
        expect(trackerScheduleSchema.parse(value)).toEqual(value);
      }),
      200,
    );
  });

  it('takes whole numbers from 1 to 999 for a relative schedule', () => {
    expect(relative({ every: 1, unit: 'day' })).toBe(true);
    expect(relative({ every: 999, unit: 'month' })).toBe(true);
    for (const every of [0, -1, 1.5, 1000, Number.NaN, Infinity, '3', null]) {
      expect(relative({ every, unit: 'day' })).toBe(false);
    }
    expect(relative({ every: 1, unit: 'year' })).toBe(false);
    expect(relative({ every: 1 })).toBe(false);
  });

  it('requires the fields of its own frequency and refuses the others', () => {
    const { weekdays: _, ...weekWithoutDays } = weekly([0]) as ReturnType<typeof weekly> & {
      weekdays: number[];
    };
    expect(calendar(weekWithoutDays)).toBe(false);
    expect(calendar({ ...daily(), weekdays: [0] })).toBe(false);
    expect(calendar({ ...yearly('2026-03-01'), monthDays: [1] })).toBe(false);
    expect(calendar({ ...monthly([1]), weekdays: [1] })).toBe(false);
    expect(calendar({ ...monthly([1]), weekdayOfMonth: { ordinal: 1, weekday: 0 } })).toBe(false);
    expect(calendar({ ...daily(), frequency: 'monthly' })).toBe(false);
    expect(calendar({ ...daily(), frequency: 'hourly' })).toBe(false);
    expect(calendar({ ...daily(), every: 2 })).toBe(false);
  });

  it('names at least one day, each once and in range', () => {
    for (const days of [[], [7], [-1], [1, 1], [1.5]]) expect(calendar(weekly(days))).toBe(false);
    for (const days of [[], [0], [32], [15, 15]]) expect(calendar(monthly(days))).toBe(false);
    expect(calendar(weekly([6, 0]))).toBe(true);
    expect(calendar(monthly([15, 1, 31]))).toBe(true);
    expect(calendar(nthWeekday(-1, 5))).toBe(true);
    for (const ordinal of [0, 5, -2]) {
      expect(
        calendar({ ...daily(), ...nthWeekday(1, 5), weekdayOfMonth: { ordinal, weekday: 5 } }),
      ).toBe(false);
    }
  });

  it('checks the interval, the dates and the windows', () => {
    for (const interval of [0, 1000, 2.5]) expect(calendar(daily({ interval }))).toBe(false);
    for (const date of ['2026-02-30', '2026-1-1', '1800-01-01', '', null]) {
      expect(calendar({ ...daily(), anchor: date })).toBe(false);
      expect(calendar({ ...daily(), startsOn: date })).toBe(false);
    }
    for (const days of [-1, 0.5, 1000, undefined]) {
      expect(calendar({ ...daily(), earlyDays: days })).toBe(false);
      expect(calendar({ ...daily(), lateDays: days })).toBe(false);
    }
    expect(calendar(daily({ earlyDays: 0, lateDays: 0 }))).toBe(true);
  });

  it('keeps the pair together', () => {
    expect(calendar({ every: 1, unit: 'day' })).toBe(false);
    expect(relative(daily())).toBe(false);
    expect(
      trackerScheduleSchema.safeParse({ scheduleType: 'rolling_frequency', schedule: {} }).success,
    ).toBe(false);
  });
});

it('names the escalations and priorities', () => {
  expect(escalationSchema.options).toEqual(['gentle', 'standard', 'steep']);
  expect(prioritySchema.options).toEqual(['low', 'normal', 'high']);
});
