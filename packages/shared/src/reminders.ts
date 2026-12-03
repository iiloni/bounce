import { z } from 'zod';
import { calendarDateSchema, timeOfDaySchema } from './engine/dates';
import { localDateTimeSchema, MAX_DAYS_BEFORE } from './engine/reminders';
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
