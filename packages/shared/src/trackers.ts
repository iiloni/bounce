import { z } from 'zod';
import { addDays, type CalendarDate } from './engine/dates';
import {
  escalationSchema,
  fixedCalendarScheduleSchema,
  leadDaysSchema,
  noScheduleSchema,
  prioritySchema,
  relativeScheduleSchema,
  scheduleTypeSchema,
  type TrackerSchedule,
  trackerScheduleSchema,
  usageScheduleSchema,
} from './engine/schedule';
import { idSchema, timestampSchema } from './sync';
import { shortTextSchema } from './text';

export const energySchema = z.enum(['low', 'medium', 'high']);
export type Energy = z.infer<typeof energySchema>;

/** JSON without the text Postgres cannot store in it: NULs, and halves of a surrogate pair. */
function storable(value: unknown): unknown {
  if (typeof value === 'string') return value.replaceAll('\u0000', '').replace(/\p{Cs}/gu, '�');
  if (Array.isArray(value)) return value.map(storable);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, each]) => [storable(key), storable(each)]),
  );
}

/** A BlockNote document. Text only, which the editor sees to. */
export const notesSchema = z
  .array(z.record(z.string(), z.unknown()))
  .overwrite((blocks) => storable(blocks) as typeof blocks)
  .nullable();
export type Notes = z.infer<typeof notesSchema>;

/** What a client sets, besides the schedule. */
const fields = {
  name: shortTextSchema(200),
  notes: notesSchema,
  primaryTagId: idSchema.nullable(),
  /** An override of the lead. */
  leadDays: leadDaysSchema,
  escalation: escalationSchema,
  priority: prioritySchema,
  durationMinutes: z.number().int().min(1).max(1440).nullable(),
  energy: energySchema.nullable(),
};

/** A tracker with these fields too, whose `schedule` is always one of its `scheduleType`. */
function withSchedule<T extends z.ZodRawShape>(shape: T) {
  const [relative, fixedCalendar, none, usage] = trackerScheduleSchema.options;
  return z.discriminatedUnion('scheduleType', [
    relative.extend(shape),
    fixedCalendar.extend(shape),
    none.extend(shape),
    usage.extend(shape),
  ]);
}

/** A tracker as devices hold it. The home it belongs to is the server's to say (ADR 0002). */
export const trackerSchema = withSchedule({
  /** UUIDv7 made on the device. */
  id: idSchema,
  ...fields,
  /** Set while it is deleted. The server's, as the other times are. */
  deletedAt: timestampSchema.nullable(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});
export type Tracker = z.infer<typeof trackerSchema>;

export const createTrackerSchema = withSchedule({ id: idSchema, ...fields });
export type CreateTracker = z.infer<typeof createTrackerSchema>;

/**
 * Only the fields that changed, which apply in the order they reach the server (ADR 0004).
 * `scheduleType` and `schedule` are one field. `deleted` deletes the tracker or restores it.
 */
export const updateTrackerSchema = z
  .object({
    ...fields,
    scheduleType: scheduleTypeSchema,
    schedule: z.union([
      relativeScheduleSchema,
      fixedCalendarScheduleSchema,
      noScheduleSchema,
      usageScheduleSchema,
    ]),
    deleted: z.boolean(),
  })
  .partial()
  .strict()
  .refine((changes) => Object.keys(changes).length > 0, 'Nothing to change')
  .refine(
    ({ scheduleType, schedule }) =>
      (scheduleType === undefined && schedule === undefined) ||
      trackerScheduleSchema.safeParse({ scheduleType, schedule }).success,
    'Send a schedule together with its type',
  );
export type UpdateTracker = z.infer<typeof updateTrackerSchema>;

/**
 * A new tracker's schedule. A calendar one is tracked from the day after Last Done, so that an
 * occurrence on that day counts as handled, or from today when it was never done.
 */
export function newSchedule<T extends TrackerSchedule>(
  schedule: T,
  lastDone: CalendarDate | null,
  today: CalendarDate,
): T {
  return startingOn(schedule, lastDone === null ? today : addDays(lastDone, 1));
}

/**
 * A schedule that replaces another. A new rule is tracked from today, so that it does not invent
 * past misses; one that only has other windows is tracked from where it was.
 */
export function editedSchedule<T extends TrackerSchedule>(
  schedule: T,
  from: TrackerSchedule,
  today: CalendarDate,
): T {
  const kept = from.scheduleType === 'fixed_calendar' && isSameRule(schedule, from);
  return startingOn(schedule, kept ? from.schedule.startsOn : today);
}

function startingOn<T extends TrackerSchedule>(tracker: T, startsOn: CalendarDate): T {
  if (tracker.scheduleType !== 'fixed_calendar') return tracker;
  return { ...tracker, schedule: { ...tracker.schedule, startsOn } };
}

/** Whether two schedules have the same occurrences, going by what they say. */
export function isSameRule(a: TrackerSchedule, b: TrackerSchedule) {
  const rule = ({ schedule }: TrackerSchedule) =>
    JSON.stringify(
      Object.entries({ ...schedule, startsOn: null, earlyDays: null, lateDays: null })
        .map(([field, value]) => [field, Array.isArray(value) ? [...value].sort() : value])
        .sort(([x], [y]) => (String(x) < String(y) ? -1 : 1)),
    );
  return a.scheduleType === b.scheduleType && rule(a) === rule(b);
}
