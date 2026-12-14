import { z } from 'zod';
import {
  type CalendarDate,
  calendarDateSchema,
  daysBetween,
  timeOfDaySchema,
} from './engine/dates';
import {
  type EngineReminder,
  localDateTimeSchema,
  MAX_DAYS_BEFORE,
  type ReminderContext,
  upcomingRings,
} from './engine/reminders';
import { timeZoneSchema } from './homes';
import { idSchema, timestampSchema } from './sync';

/**
 * A user's reminders on a tracker (ADR 0007). `due` follows the due date; `once` is one date and
 * time. The server keeps when each rings next to itself.
 */

export const reminderKindSchema = z.enum(['due', 'once']);
export type ReminderKind = z.infer<typeof reminderKindSchema>;

/** An instant a snooze can last until, in the years a date may be in. */
const snoozeInstantSchema = timestampSchema.refine((value) => {
  const year = new Date(value).getUTCFullYear();
  return year >= 1900 && year <= 2999;
}, 'Use a time from 1900 to 2999');

const dueFields = {
  daysBefore: z.number().int().min(0).max(MAX_DAYS_BEFORE),
  /** `HH:MM`, read in the home's zone. */
  time: timeOfDaySchema,
  /** Every day from the first ring until that due date is satisfied or passed over. */
  repeatDaily: z.boolean(),
};

/** Written as one field. */
const onceFields = {
  /** `YYYY-MM-DDTHH:MM`, read in `timeZone`. */
  localAt: localDateTimeSchema,
  /** The zone it was set in. */
  timeZone: timeZoneSchema,
  /** The home's date when it was set or its time last changed. */
  setOn: calendarDateSchema,
};

/** Written as one field. `snoozedFor` is the due date a `due` snooze belongs to. */
const snoozeFields = {
  snoozedUntil: snoozeInstantSchema.nullable(),
  snoozedFor: calendarDateSchema.nullable(),
};

/** The fields that travel as one. */
export const REMINDER_ONCE_FIELDS = Object.keys(onceFields) as (keyof typeof onceFields)[];
export const REMINDER_SNOOZE_FIELDS = Object.keys(snoozeFields) as (keyof typeof snoozeFields)[];
const DUE_FIELDS = Object.keys(dueFields) as (keyof typeof dueFields)[];

const rowFields = {
  /** UUIDv7 made on the device. */
  id: idSchema,
  trackerId: idSchema,
  /** Whose it is. The server's. */
  userId: z.string(),
  /** Until the server rings it, when it would. The server's. */
  snoozedUntil: timestampSchema.nullable(),
  snoozedFor: z.iso.date().nullable(),
  /** When it last rang. The server's. */
  firedAt: timestampSchema.nullable(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
};

/**
 * A reminder as devices hold it. Any value the server took is read, as a zone this device does
 * not know, so a device can still show and change the row.
 */
export const reminderSchema = z.discriminatedUnion('kind', [
  z.object({
    ...rowFields,
    kind: z.literal('due'),
    daysBefore: z.number().int().min(0),
    time: z.string(),
    repeatDaily: z.boolean(),
  }),
  z.object({
    ...rowFields,
    kind: z.literal('once'),
    localAt: z.string(),
    timeZone: z.string().min(1),
    setOn: z.iso.date(),
    /** When the server received its time. The server's. */
    setAt: timestampSchema,
  }),
]);
export type Reminder = z.infer<typeof reminderSchema>;

export const createReminderSchema = z.discriminatedUnion('kind', [
  z.object({ id: idSchema, trackerId: idSchema, kind: z.literal('due'), ...dueFields }),
  z.object({ id: idSchema, trackerId: idSchema, kind: z.literal('once'), ...onceFields }),
]);
export type CreateReminder = z.infer<typeof createReminderSchema>;

/**
 * Only the fields that changed, of its own kind. The kind and the tracker are fixed. The one-off's
 * three fields are one, as are the snooze's two.
 */
export const updateReminderSchema = z
  .object({ ...dueFields, ...onceFields, ...snoozeFields })
  .partial()
  .strict()
  .refine((changes) => Object.keys(changes).length > 0, 'Nothing to change')
  .refine(
    (changes) => allOrNone(changes, REMINDER_ONCE_FIELDS),
    'Send the date and time, its zone and the day it was set together',
  )
  .refine(
    (changes) => allOrNone(changes, REMINDER_SNOOZE_FIELDS),
    'Send when a snooze ends and what it is for together',
  )
  .refine(
    (changes) => !(has(changes, DUE_FIELDS) && has(changes, REMINDER_ONCE_FIELDS)),
    'A reminder is either due or once',
  );
export type UpdateReminder = z.infer<typeof updateReminderSchema>;

function has(changes: Record<string, unknown>, fields: readonly string[]) {
  return fields.some((field) => changes[field] !== undefined);
}

function allOrNone(changes: Record<string, unknown>, fields: readonly string[]) {
  const sent = fields.filter((field) => changes[field] !== undefined);
  return sent.length === 0 || sent.length === fields.length;
}

/** Whether an update is one a reminder of this kind takes. */
export function fitsKind(kind: ReminderKind, changes: UpdateReminder) {
  const { snoozedUntil, snoozedFor } = changes;
  if (kind === 'once') return !has(changes, DUE_FIELDS) && (snoozedFor ?? null) === null;
  if (has(changes, REMINDER_ONCE_FIELDS)) return false;
  // A due snooze always says which due date it is for.
  return snoozedUntil === undefined || (snoozedUntil === null) === (snoozedFor === null);
}

/** What a reminder says, beside the tracker's name: when the due date it rang for is. */
export function dueText(dueOn: CalendarDate | null, today: CalendarDate) {
  if (dueOn === null) return 'Reminder';
  const days = daysBetween(today, dueOn);
  if (days === 0) return 'Due today';
  if (days === 1) return 'Due tomorrow';
  if (days > 1) return `Due in ${days} days`;
  if (days === -1) return 'Overdue since yesterday';
  return `Overdue by ${-days} days`;
}

/**
 * How many of a reminder's coming rings a phone is told of. It rings them without the app or the
 * server, so a repeat nobody opens the app for, and that the hourly refresh cannot reach, stops
 * after this many.
 */
export const ALARM_RINGS = 16;

/**
 * A reminder as the Android app's alarms need it (ADR 0007): the instants it rings at, worked out
 * by the engine, and what each says. Every reminder of the user's on a tracker that is not deleted
 * has one, with no rings when it has nothing left to ring for: a reminder the phone no longer
 * hears of was removed, and its notification is withdrawn.
 */
export const reminderAlarmSchema = z.object({
  reminderId: idSchema,
  trackerId: idSchema,
  /** The tracker's name. */
  title: z.string(),
  /**
   * Soonest first, in milliseconds since the epoch, each with the due date it rings for (null for
   * a `once` reminder): a Snooze from the notification names it, as `snoozedFor`.
   */
  rings: z
    .array(
      z.object({
        at: z.number().int(),
        body: z.string(),
        dueOn: calendarDateSchema.nullable(),
        /** A Bounce from it counts for `dueOn` (`AlarmRing`). */
        satisfies: z.boolean(),
      }),
    )
    .max(ALARM_RINGS),
});
export type ReminderAlarm = z.infer<typeof reminderAlarmSchema>;

/**
 * With the home's zone as it is now, which a phone dates a notification's Bounce in before sending
 * it: the app's word may be older.
 */
export const reminderAlarmsSchema = z.object({
  alarms: z.array(reminderAlarmSchema),
  timeZone: timeZoneSchema,
});
export type ReminderAlarms = z.infer<typeof reminderAlarmsSchema>;

/**
 * A Snooze tapped on an Android notification, sent by the phone while the app may be closed. It
 * only ever moves the reminder's snooze later (`POST /api/reminders/:id/snooze`).
 */
export const notificationSnoozeSchema = z.object({
  until: snoozeInstantSchema,
  /** The due date of the ring it put off; null for a `once` reminder. */
  snoozedFor: calendarDateSchema.nullable(),
  /** The ring it put off: a one-off set again since then is not snoozed. */
  ringAt: timestampSchema,
});
export type NotificationSnooze = z.infer<typeof notificationSnoozeSchema>;

/**
 * The server's answer to a phone about to ring: whether that ring still stands, and the reminder's
 * alarm as it is now, null when it is gone or its tracker deleted.
 */
export const reminderRingCheckSchema = z.object({
  stands: z.boolean(),
  alarm: reminderAlarmSchema.nullable(),
});
export type ReminderRingCheck = z.infer<typeof reminderRingCheckSchema>;

/**
 * A reminder's alarm: its coming rings from the one it waits for (`waiting`, the server's
 * `fire_at`, which a device does not know), with the words the server's notification has.
 */
export function reminderAlarm(
  ids: { id: string; trackerId: string },
  title: string,
  reminder: EngineReminder,
  context: ReminderContext,
  now: Date,
  waiting: Date | null = null,
): ReminderAlarm {
  const rings = upcomingRings(reminder, context, now, waiting, ALARM_RINGS);
  return {
    reminderId: ids.id,
    trackerId: ids.trackerId,
    title,
    rings: rings.map(({ at, dueOn, on, satisfies }) => ({
      at: at.getTime(),
      body: dueText(dueOn, on),
      dueOn,
      satisfies,
    })),
  };
}
