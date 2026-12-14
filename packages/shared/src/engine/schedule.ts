import { z } from 'zod';
import { calendarDateSchema } from './dates';

/**
 * A tracker's schedule and the settings that shape its urgency (`docs/data-model.md`).
 * `scheduleType` and `schedule` are always written together and validated as one.
 */

export const escalationSchema = z.enum(['gentle', 'standard', 'steep']);
export type Escalation = z.infer<typeof escalationSchema>;

export const prioritySchema = z.enum(['low', 'normal', 'high']);
export type Priority = z.infer<typeof prioritySchema>;

/** The most of anything a schedule counts: days, weeks, months or years. */
export const MAX_REPEAT = 999;

const repeatSchema = z.number().int().min(1).max(MAX_REPEAT);
const windowDaysSchema = z.number().int().min(0).max(MAX_REPEAT).nullable();

/** 0 is Sunday, which also starts the week a weekly interval counts in. */
const weekdaySchema = z.number().int().min(0).max(6);

const distinct = (values: number[]) => new Set(values).size === values.length;

// Unknown keys are refused rather than dropped: each one changes what the rule means.
export const relativeScheduleSchema = z.strictObject({
  every: repeatSchema,
  unit: z.enum(['day', 'week', 'month']),
});
export type RelativeSchedule = z.infer<typeof relativeScheduleSchema>;

const calendarFields = {
  /** Every this many days, weeks, months or years, counted from `anchor` in both directions. */
  interval: repeatSchema,
  /** A yearly rule also takes its month and day. */
  anchor: calendarDateSchema,
  /** Only occurrences on or after it are tracked. */
  startsOn: calendarDateSchema,
  /** Null is the default window (ADR 0005). */
  earlyDays: windowDaysSchema,
  lateDays: windowDaysSchema,
};

export const fixedCalendarScheduleSchema = z.union([
  z.strictObject({ frequency: z.literal('daily'), ...calendarFields }),
  z.strictObject({
    frequency: z.literal('weekly'),
    ...calendarFields,
    weekdays: z.array(weekdaySchema).min(1).refine(distinct, 'Name each weekday once'),
  }),
  z.strictObject({
    frequency: z.literal('monthly'),
    ...calendarFields,
    /** A day past the month's end falls on its last day. */
    monthDays: z
      .array(z.number().int().min(1).max(31))
      .min(1)
      .refine(distinct, 'Name each day once'),
  }),
  z.strictObject({
    frequency: z.literal('monthly'),
    ...calendarFields,
    /** The second Tuesday, say. -1 is the last one in the month. */
    weekdayOfMonth: z.strictObject({
      ordinal: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(-1)]),
      weekday: weekdaySchema,
    }),
  }),
  z.strictObject({ frequency: z.literal('yearly'), ...calendarFields }),
]);
export type FixedCalendarSchedule = z.infer<typeof fixedCalendarScheduleSchema>;

/** A tracker that is only logged: it is never due, and says only when it was last done. */
export const noScheduleSchema = z.strictObject({});
export type NoSchedule = z.infer<typeof noScheduleSchema>;

/**
 * A tracker that is due after so many uses rather than days: a razor blade every 5 shaves. Each
 * use is logged as a completion of kind `use`, and a completion of kind `complete` replaces it,
 * which starts the count again.
 */
export const usageScheduleSchema = z.strictObject({
  every: repeatSchema,
  /**
   * The lead in uses, or null for the default. It is the schedule's, not the tracker's
   * `leadDays`, so a switch between days and uses never reads one as the other.
   */
  lead: repeatSchema.nullable().optional(),
});
export type UsageSchedule = z.infer<typeof usageScheduleSchema>;

/** `rolling_frequency` would be another member. */
export const trackerScheduleSchema = z.discriminatedUnion('scheduleType', [
  z.object({ scheduleType: z.literal('relative'), schedule: relativeScheduleSchema }),
  z.object({ scheduleType: z.literal('fixed_calendar'), schedule: fixedCalendarScheduleSchema }),
  z.object({ scheduleType: z.literal('none'), schedule: noScheduleSchema }),
  z.object({ scheduleType: z.literal('usage'), schedule: usageScheduleSchema }),
]);
export type TrackerSchedule = z.infer<typeof trackerScheduleSchema>;

export const scheduleTypeSchema = z.enum(['relative', 'fixed_calendar', 'none', 'usage']);
export type ScheduleType = z.infer<typeof scheduleTypeSchema>;

/**
 * Whether a tracker comes due on dates, which its `due` reminders and every day-based measure hang
 * on. One with no schedule is never due, and a usage one is due by its count, not on a date.
 */
export function hasDueDates<T extends Pick<TrackerSchedule, 'scheduleType'>>(
  tracker: T,
): tracker is T & { scheduleType: 'relative' | 'fixed_calendar' } {
  return tracker.scheduleType === 'relative' || tracker.scheduleType === 'fixed_calendar';
}

/** A lead time in days, or null for the default. A usage tracker's is in its schedule. */
export const leadDaysSchema = z.number().int().min(1).max(365).nullable();

/** What the engine reads of a tracker. */
export type EngineTracker = TrackerSchedule & {
  leadDays: z.infer<typeof leadDaysSchema>;
  escalation: Escalation;
};
