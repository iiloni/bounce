import fc from 'fast-check';
import type { CalendarDate } from '../dates';
import type { EngineTracker, FixedCalendarSchedule, RelativeSchedule } from '../schedule';
import { tracker } from './builders';
import { plus } from './reference';

/** Random schedules and dates. A fixed seed makes every run, and any failure, the same one. */
export const SEED = 20261129;

/** Checks a property on the same cases every time. */
export function holds<T>(property: fc.IProperty<T>, numRuns = 300) {
  fc.assert(property, { seed: SEED, numRuns });
}

/** The days the random cases are around: a leap year and its neighbors. */
const ORIGIN = '2027-06-15';

/** A date up to `spread` days either side of the middle of 2027. */
export const dates = (spread = 500): fc.Arbitrary<CalendarDate> =>
  fc.integer({ min: -spread, max: spread }).map((days) => plus(ORIGIN, days));

const windowDays = fc.option(
  fc.oneof(fc.integer({ min: 0, max: 12 }), fc.integer({ max: 400, min: 0 })),
  {
    nil: null,
  },
);

const some = (min: number, max: number) =>
  fc.uniqueArray(fc.integer({ min, max }), { minLength: 1, maxLength: 5 });

const calendarFields = {
  anchor: dates(1200),
  startsOn: dates(),
  earlyDays: windowDays,
  lateDays: windowDays,
};

export const calendarSchedules: fc.Arbitrary<FixedCalendarSchedule> = fc.oneof(
  fc.record({
    frequency: fc.constant('daily' as const),
    interval: fc.integer({ min: 1, max: 40 }),
    ...calendarFields,
  }),
  fc.record({
    frequency: fc.constant('weekly' as const),
    interval: fc.integer({ min: 1, max: 9 }),
    weekdays: some(0, 6),
    ...calendarFields,
  }),
  fc.record({
    frequency: fc.constant('monthly' as const),
    interval: fc.integer({ min: 1, max: 7 }),
    monthDays: fc.oneof(some(1, 31), some(28, 31)),
    ...calendarFields,
  }),
  fc.record({
    frequency: fc.constant('monthly' as const),
    interval: fc.integer({ min: 1, max: 7 }),
    weekdayOfMonth: fc.record({
      ordinal: fc.constantFrom(1 as const, 2 as const, 3 as const, 4 as const, -1 as const),
      weekday: fc.integer({ min: 0, max: 6 }),
    }),
    ...calendarFields,
  }),
  fc.record({
    frequency: fc.constant('yearly' as const),
    interval: fc.integer({ min: 1, max: 3 }),
    ...calendarFields,
    anchor: fc.oneof(dates(1200), fc.constant('2024-02-29')),
  }),
);

export const relativeSchedules: fc.Arbitrary<RelativeSchedule> = fc.record({
  every: fc.oneof(fc.integer({ min: 1, max: 30 }), fc.integer({ min: 1, max: 999 })),
  unit: fc.constantFrom('day' as const, 'week' as const, 'month' as const),
});

const settings = {
  leadDays: fc.option(fc.integer({ min: 1, max: 365 }), { nil: null }),
  escalation: fc.constantFrom('gentle' as const, 'standard' as const, 'steep' as const),
};

const withSettings = (
  schedules: fc.Arbitrary<FixedCalendarSchedule | RelativeSchedule>,
): fc.Arbitrary<EngineTracker> =>
  fc.tuple(schedules, fc.record(settings)).map(([schedule, rest]) => tracker(schedule, rest));

export const calendarTrackers = withSettings(calendarSchedules);
export const relativeTrackers = withSettings(relativeSchedules);
export const trackers = fc.oneof(
  { weight: 3, arbitrary: calendarTrackers },
  { weight: 1, arbitrary: relativeTrackers },
);
