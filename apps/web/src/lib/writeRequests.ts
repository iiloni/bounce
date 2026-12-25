import {
  type AddTrackerTag,
  addTrackerTagSchema,
  COMPLETION_DATE_FIELDS,
  type CreateCompletion,
  type CreateReminder,
  type CreateTag,
  type CreateTracker,
  createCompletionSchema,
  createReminderSchema,
  createTagSchema,
  createTrackerSchema,
  DEFAULT_USER_SETTINGS,
  REMINDER_ONCE_FIELDS,
  REMINDER_SNOOZE_FIELDS,
  type UpdateCompletion,
  type UpdateHome,
  type UpdateReminder,
  type UpdateTag,
  type UpdateTracker,
  type UpdateUserSettings,
  updateCompletionSchema,
  updateHomeSchema,
  updateReminderSchema,
  updateTagSchema,
  updateTrackerSchema,
  updateUserSettingsSchema,
  userSettingsSchema,
} from '@bounce/shared';
import type { z } from 'zod';

// What each queued mutation sends. The outbox keeps a mutation's row before (`original`) and
// after (`modified`) and the fields it changed (`changes`) across reloads and app updates, so
// everything a request needs is worked out from those three, and from rows of an older shape.

/** The changed fields the server takes, or null when there are none. */
function changedFields<T extends z.ZodObject>(schema: T, changes: object): z.infer<T> | null {
  const sent = Object.entries(changes).filter(
    ([field, value]) => field in schema.shape && value !== undefined,
  );
  return sent.length === 0 ? null : schema.parse(Object.fromEntries(sent));
}

/** What an update did: the fields it changed, and the row after it. */
interface Update {
  changes: object;
  modified: object;
}

/** Fields that travel as one: all of them as they are in the row, when any of them changed. */
function asOne(fields: readonly string[], { changes, modified }: Update) {
  if (!fields.some((field) => field in changes)) return {};
  return Object.fromEntries(Object.entries(modified).filter(([field]) => fields.includes(field)));
}

const TRACKER_SCHEDULE_FIELDS = ['scheduleType', 'schedule'] as const;

/** What an update set on the server's row: also the unchanged fields that travel with a changed one. */
export const appliedChanges = (update: Update) => ({
  ...update.changes,
  ...asOne(TRACKER_SCHEDULE_FIELDS, update),
  ...asOne(COMPLETION_DATE_FIELDS, update),
  ...asOne(REMINDER_ONCE_FIELDS, update),
  ...asOne(REMINDER_SNOOZE_FIELDS, update),
});

export const homeUpdateRequest = (changes: object): UpdateHome | null =>
  changedFields(updateHomeSchema, changes);

/** Without the times the device stamped for the time being. */
export const tagCreateRequest = (tag: object): CreateTag => createTagSchema.parse(tag);

export const tagUpdateRequest = (changes: object): UpdateTag | null =>
  changedFields(updateTagSchema, changes);

export const trackerTagAddRequest = (trackerTag: object): AddTrackerTag =>
  addTrackerTagSchema.parse(trackerTag);

export const trackerCreateRequest = (tracker: object): CreateTracker =>
  createTrackerSchema.parse(tracker);

/** When it was deleted is the server's to say, so a device sends only whether it is. */
export const trackerUpdateRequest = (update: Update): UpdateTracker | null =>
  changedFields(updateTrackerSchema, {
    ...update.changes,
    ...asOne(TRACKER_SCHEDULE_FIELDS, update),
    ...('deletedAt' in update.changes ? { deleted: update.changes.deletedAt !== null } : {}),
  });

export const completionCreateRequest = (completion: object): CreateCompletion =>
  createCompletionSchema.parse(completion);

/** Null for a change of nothing but the target, which the server works out for itself. */
export const completionUpdateRequest = (update: Update): UpdateCompletion | null =>
  changedFields(updateCompletionSchema, {
    ...update.changes,
    ...asOne(COMPLETION_DATE_FIELDS, update),
  });

/** Without what the server sets: whose it is, when it was set, when it rang. */
export const reminderCreateRequest = (reminder: object): CreateReminder =>
  createReminderSchema.parse(reminder);

/** A one-off's date, time, zone and day set travel as one, as do a snooze's two fields. */
export const reminderUpdateRequest = (update: Update): UpdateReminder | null =>
  changedFields(updateReminderSchema, {
    ...update.changes,
    ...asOne(REMINDER_ONCE_FIELDS, update),
    ...asOne(REMINDER_SNOOZE_FIELDS, update),
  });

export const userSettingsUpdateRequest = (changes: object): UpdateUserSettings | null =>
  changedFields(updateUserSettingsSchema, changes);

/**
 * A device makes the row only when it has none, so it believes every field is at its default:
 * what it sends are the fields it set otherwise. The rest are left as the server has them, which
 * another device may have changed.
 */
export const userSettingsCreateRequest = (settings: object): UpdateUserSettings | null => {
  const row = userSettingsSchema.parse(settings);
  return changedFields(
    updateUserSettingsSchema,
    Object.fromEntries(
      Object.entries(row).filter(
        ([field, value]) =>
          field in DEFAULT_USER_SETTINGS &&
          JSON.stringify(value) !==
            JSON.stringify(DEFAULT_USER_SETTINGS[field as keyof typeof DEFAULT_USER_SETTINGS]),
      ),
    ),
  );
};
