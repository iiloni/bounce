import {
  DEFAULT_USER_SETTINGS,
  type ReminderTimes,
  type SnoozeMinutes,
  snoozeMinutesSchema,
  type UpdateUserSettings,
  type UserSettings,
} from '@bounce/shared';
import { useLiveQuery } from '@tanstack/react-db';
import { getSignedInUser } from './auth';
import { userSettingsCollection, write } from './collections';

/** The settings a user has until they change one, and what a field of theirs reads as. */
export type UserSettingsValues = Omit<UserSettings, 'userId' | 'createdAt' | 'updatedAt'>;

function values({ showHomeFreshness, sound, snoozeMinutes, reminderTimes }: UserSettingsValues) {
  return { showHomeFreshness, sound, snoozeMinutes, reminderTimes };
}

/**
 * The signed-in user's settings: their row, or the defaults while they have none. A user has
 * none until they first change one, so the defaults are what they have, not a placeholder.
 */
export function useUserSettings(): UserSettingsValues & { isLoading: boolean } {
  const { data, isLoading } = useLiveQuery((q) => q.from({ settings: userSettingsCollection }));
  const row = data?.[0];
  return { ...values(row ?? DEFAULT_USER_SETTINGS), isLoading };
}

/** Whether Pulse shows Home Freshness %: on unless the user turned it off. */
export function useShowHomeFreshness() {
  return useUserSettings().showHomeFreshness;
}

/**
 * Changes some of the user's settings. Only the fields given are sent, so another device's
 * change to the rest stands. Without a row yet, this makes it from the defaults.
 */
export function updateUserSettings(changes: UpdateUserSettings) {
  const userId = getSignedInUser()?.id;
  if (!userId) throw new Error('Nobody is signed in.');
  const row = userSettingsCollection.get(userId);
  return write(() => {
    if (row) {
      userSettingsCollection.update(userId, (draft) => {
        Object.assign(draft, changes);
      });
      return;
    }
    // The server's times arrive with the row; these are the device's for the time being.
    const now = new Date().toISOString();
    userSettingsCollection.insert({
      userId,
      ...values(DEFAULT_USER_SETTINGS),
      ...changes,
      createdAt: now,
      updatedAt: now,
    });
  });
}

export function setShowHomeFreshness(show: boolean) {
  return updateUserSettings({ showHomeFreshness: show });
}

export function setSound(on: boolean) {
  return updateUserSettings({ sound: on });
}

/** How long Snooze puts a reminder off, on every device the user signs in on. */
export function setSnoozeMinutes(minutes: SnoozeMinutes) {
  return updateUserSettings({ snoozeMinutes: minutes });
}

/** The times the quick choices stand for, on every device the user signs in on. */
export function setReminderTimes(times: ReminderTimes) {
  return updateUserSettings({ reminderTimes: times });
}

/** A snooze length this device offers: the user's, or the default for one it does not. */
export function snoozeMinutesOf(stored: number): SnoozeMinutes {
  const parsed = snoozeMinutesSchema.safeParse(stored);
  return parsed.success ? parsed.data : DEFAULT_USER_SETTINGS.snoozeMinutes;
}

/** Whether the user's taps play a sound, as their settings stand at the moment of a tap. */
export function soundOn() {
  const userId = getSignedInUser()?.id;
  const row = userId === undefined ? undefined : userSettingsCollection.get(userId);
  return values(row ?? DEFAULT_USER_SETTINGS).sound;
}
