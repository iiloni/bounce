import {
  type CalendarDate,
  type CreateTracker,
  dateInZone,
  editedSchedule,
  newSchedule,
  type Tracker,
  type TrackerSchedule,
} from '@bounce/shared';
import { uuidv7 } from 'uuidv7';
import { completionsCollection, trackersCollection, write } from './collections';
import { completionAt, homeZone } from './completions';

export type NewTracker = TrackerSchedule & Partial<CreateTracker> & Pick<CreateTracker, 'name'>;

/**
 * Adds a tracker and returns its id. With the date it was last done, that entry is part of the
 * same write. The times are placeholders until the server's arrive.
 */
export function createTracker(
  { scheduleType, schedule, ...fields }: NewTracker,
  lastDone: CalendarDate | null,
) {
  const now = new Date();
  const zone = homeZone();
  const starting = newSchedule(
    { scheduleType, schedule } as TrackerSchedule,
    lastDone,
    dateInZone(now, zone),
  );
  const tracker: Tracker = {
    notes: null,
    categoryId: null,
    leadDays: null,
    escalation: 'standard',
    priority: 'normal',
    durationMinutes: null,
    energy: null,
    ...fields,
    ...starting,
    id: uuidv7(),
    deletedAt: null,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };
  write(() => {
    trackersCollection.insert(tracker);
    if (lastDone === null) return;
    completionsCollection.insert({
      ...completionAt(tracker.id, { on: lastDone }, now),
      dueOn: null,
      outsideWindow: false,
      initial: true,
    });
  });
  return tracker.id;
}

export type TrackerChanges = Partial<Omit<CreateTracker, 'id' | 'scheduleType' | 'schedule'>>;

export function updateTracker(id: string, changes: TrackerChanges) {
  return write(() =>
    trackersCollection.update(id, (tracker) => {
      Object.assign(tracker, changes);
    }),
  );
}

/** Changes when it is due. What it was done for stays as it is (ADR 0004). */
export function rescheduleTracker(id: string, schedule: TrackerSchedule) {
  const today = dateInZone(new Date(), homeZone());
  return write(() =>
    trackersCollection.update(id, (tracker) => {
      Object.assign(tracker, editedSchedule(schedule, tracker, today));
    }),
  );
}

export function deleteTracker(id: string) {
  return write(() =>
    trackersCollection.update(id, (tracker) => {
      tracker.deletedAt = new Date().toISOString();
    }),
  );
}

export function restoreTracker(id: string) {
  return write(() =>
    trackersCollection.update(id, (tracker) => {
      tracker.deletedAt = null;
    }),
  );
}

/**
 * Removes a deleted tracker for good. Its completions and tags go with it once the server's
 * rows arrive, and it returns if another device has restored it.
 */
export function removeTracker(id: string) {
  return write(() => trackersCollection.delete(id));
}
