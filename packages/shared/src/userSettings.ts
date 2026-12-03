import { z } from 'zod';
import { timeOfDaySchema } from './engine/dates';
import { timestampSchema } from './sync';

/** The times of day the quick choices (Morning, Afternoon, Evening) stand for, as `HH:MM`. */
export const reminderTimesSchema = z
  .object({ morning: timeOfDaySchema, afternoon: timeOfDaySchema, evening: timeOfDaySchema })
  .strict();
export type ReminderTimes = z.infer<typeof reminderTimesSchema>;

/** What the quick choices stand for while a user has not set their own: Catch's. */
export const DEFAULT_REMINDER_TIMES: ReminderTimes = {
  morning: '08:00',
  afternoon: '13:00',
  evening: '18:00',
};

/** How long Snooze puts a reminder off, in minutes. */
export const snoozeMinutesSchema = z.union([z.literal(15), z.literal(30), z.literal(60)]);
export type SnoozeMinutes = z.infer<typeof snoozeMinutesSchema>;

/** What each field is while a user has no row, and what the server's columns start as. */
export const DEFAULT_USER_SETTINGS = {
  showHomeFreshness: true,
  sound: true,
  snoozeMinutes: 30,
  reminderTimes: null,
} as const satisfies UserSettingsFields;

const fields = {
  /** Pulse shows Home Freshness %. */
  showHomeFreshness: z.boolean(),
  /** Bounce and Undo play a quiet sound, and reminders ring with one. */
  sound: z.boolean(),
  snoozeMinutes: snoozeMinutesSchema,
  /** Null uses `DEFAULT_REMINDER_TIMES`. */
  reminderTimes: reminderTimesSchema.nullable(),
};
type UserSettingsFields = z.infer<z.ZodObject<typeof fields>>;

/**
 * A user's own settings, one row each, as their devices hold it. Theme and other choices of a
 * device are not here. A value the server took is read even where it is not one this device
 * would send, so it can still show and change the row.
 */
export const userSettingsSchema = z.object({
  /** Whose they are: the key. The server's. */
  userId: z.string().min(1),
  showHomeFreshness: z.boolean(),
  sound: z.boolean(),
  snoozeMinutes: z.number().int(),
  reminderTimes: z
    .object({ morning: z.string(), afternoon: z.string(), evening: z.string() })
    .nullable(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});
export type UserSettings = z.infer<typeof userSettingsSchema>;

/**
 * Only the fields that changed: the last write wins per field. The server knows whose they are,
 * and makes the row on the first write.
 */
export const updateUserSettingsSchema = z
  .object(fields)
  .partial()
  .strict()
  .refine((changes) => Object.keys(changes).length > 0, 'Nothing to change');
export type UpdateUserSettings = z.infer<typeof updateUserSettingsSchema>;
