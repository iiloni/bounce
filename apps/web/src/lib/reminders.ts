import {
  type CalendarDate,
  createReminderSchema,
  dateInZone,
  type Reminder,
  updateReminderSchema,
} from '@bounce/shared';
import { useLiveQuery } from '@tanstack/react-db';
import { useMemo } from 'react';
import { uuidv7 } from 'uuidv7';
import { getSignedInUser } from './auth';
import { remindersCollection, write } from './collections';
import { homeZone } from './completions';

/**
 * The signed-in user's reminders (ADR 0007). The server works out when each rings, and cancels
 * them, so these only say what was set. Each is one `write()`.
 */

export interface DueReminderFields {
  daysBefore: number;
  /** `HH:MM`, in the home's zone. */
  time: string;
  repeatDaily: boolean;
}

/** What the server sets. Placeholders from the device's clock until the row syncs. */
function serverFields(now: Date) {
  const at = now.toISOString();
  return {
    userId: getSignedInUser()?.id ?? '',
    snoozedUntil: null,
    snoozedFor: null,
    firedAt: null,
    createdAt: at,
    updatedAt: at,
  };
}

/** When a one-off is set: the home's date, and the zone its time is read in. */
function setNow(localAt: string, timeZone: string, now: Date) {
  return { localAt, timeZone, setOn: dateInZone(now, homeZone()), setAt: now.toISOString() };
}

/** Adds a reminder, refusing at once what the server would refuse after it was queued. */
function insert(reminder: Reminder) {
  createReminderSchema.parse(reminder);
  write(() => remindersCollection.insert(reminder));
  return reminder.id;
}

/** Rings days before each due date, at a time in the home's zone. Returns its id. */
export function addDueReminder(trackerId: string, fields: DueReminderFields) {
  const now = new Date();
  return insert({ ...serverFields(now), id: uuidv7(), trackerId, kind: 'due', ...fields });
}

/**
 * Rings once, at `localAt` (`YYYY-MM-DDTHH:MM`) in the home's zone unless told another. A
 * completion from today on cancels it. Returns its id.
 */
export function addOnceReminder(trackerId: string, localAt: string, timeZone = homeZone()) {
  const now = new Date();
  const set = setNow(localAt, timeZone, now);
  return insert({ ...serverFields(now), id: uuidv7(), trackerId, kind: 'once', ...set });
}

/** Only the fields given, so another device's change to the rest stands. */
export function editDueReminder(id: string, changes: Partial<DueReminderFields>) {
  const row = remindersCollection.get(id);
  if (!row) return;
  // The server would turn it away after it was queued.
  if (row.kind !== 'due') throw new Error('Only a due reminder has these fields.');
  const valid = updateReminderSchema.parse(changes);
  write(() =>
    remindersCollection.update(id, (draft) => {
      Object.assign(draft, valid);
    }),
  );
}

/**
 * Moves a one-off to another date and time. It is set anew, so a completion from today on
 * cancels it again, and a snooze it had is dropped.
 */
export function moveOnceReminder(id: string, localAt: string, timeZone = homeZone()) {
  const now = new Date();
  const { setAt, ...set } = setNow(localAt, timeZone, now);
  const changes = updateReminderSchema.parse({ ...set, snoozedUntil: null, snoozedFor: null });
  write(() =>
    remindersCollection.update(id, (draft) => {
      Object.assign(draft, changes, { setAt });
    }),
  );
}

/**
 * Puts a reminder off until an instant. A `due` reminder's snooze names the due date the ring
 * was for, and stands only while that due date does; a one-off's while it is not cancelled.
 */
export function snoozeReminder(
  id: string,
  until: Date,
  dueOn: CalendarDate | null,
  /** The ring an Android notification's Snooze put off, which the server sends it by. */
  fromNotification?: { ringAt: Date },
) {
  const row = remindersCollection.get(id);
  if (!row) return undefined;
  if (row.kind === 'due' && dueOn === null) throw new Error('A due snooze names its due date.');
  const snooze = {
    snoozedUntil: until.toISOString(),
    snoozedFor: row.kind === 'due' ? dueOn : null,
  };
  updateReminderSchema.parse(snooze);
  const metadata = fromNotification && {
    notificationSnooze: { ringAt: fromNotification.ringAt.toISOString() },
  };
  return write(
    () =>
      remindersCollection.update(id, (draft) => {
        Object.assign(draft, snooze);
      }),
    metadata,
  );
}

export function removeReminder(id: string) {
  if (!remindersCollection.has(id)) return;
  write(() => remindersCollection.delete(id));
}

/**
 * Sets a removed reminder again, as its Undo: a new one with the same settings, since the old
 * id is gone. A one-off is set anew, so a completion from today on cancels it again.
 */
export function restoreReminder(row: Reminder) {
  if (row.kind === 'due') {
    const { daysBefore, time, repeatDaily } = row;
    return addDueReminder(row.trackerId, { daysBefore, time, repeatDaily });
  }
  return addOnceReminder(row.trackerId, row.localAt, row.timeZone);
}

const noReminders: Reminder[] = [];

/** A tracker's reminders, the signed-in user's own: due ones first, each kind oldest first. */
export function useTrackerReminders(trackerId: string) {
  const { data, isLoading } = useLiveQuery((q) => q.from({ reminder: remindersCollection }));
  const reminders = useMemo(() => {
    const own = data?.filter((row) => row.trackerId === trackerId);
    if (!own?.length) return noReminders;
    return own.sort(
      (a, b) =>
        Number(a.kind === 'once') - Number(b.kind === 'once') ||
        a.createdAt.localeCompare(b.createdAt) ||
        a.id.localeCompare(b.id),
    );
  }, [data, trackerId]);
  return { reminders, isLoading };
}
