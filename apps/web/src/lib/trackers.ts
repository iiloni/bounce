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
import { trackersCollection, trackerTagKey, trackerTagsCollection, write } from './collections';
import { homeZone, insertInitial } from './completions';
import { sameNotes, storedNotes } from './notes';

export type NewTracker = TrackerSchedule & Partial<CreateTracker> & Pick<CreateTracker, 'name'>;

/**
 * Adds a tracker and returns its id. With the date it was last done, that entry is part of the
 * same write, and so are its tags, after it. The times are placeholders until the server's
 * arrive.
 */
export function createTracker(
  { scheduleType, schedule, ...fields }: NewTracker,
  lastDone: CalendarDate | null,
  tagIds: readonly string[] = [],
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
    primaryTagId: null,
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
    if (lastDone !== null) insertInitial(tracker.id, lastDone, now);
    for (const tagId of new Set(tagIds))
      trackerTagsCollection.insert({ trackerId: tracker.id, tagId });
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

/**
 * Saves a tracker's notes on their own, so an edit another device made to its other fields
 * meanwhile stays. A document with no text clears them. Returns false when they did not change
 * or the tracker is gone, and writes nothing.
 */
export function saveNotes(id: string, document: readonly Record<string, unknown>[]) {
  const tracker = trackersCollection.get(id);
  if (!tracker) return false;
  const notes = storedNotes(document);
  if (sameNotes(notes, tracker.notes)) return false;
  write(() =>
    trackersCollection.update(id, (draft) => {
      draft.notes = notes;
    }),
  );
  return true;
}

/** The same value, whatever order an object's fields were written in. */
function same(a: unknown, b: unknown): boolean {
  const canonical = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(canonical)
      : typeof value === 'object' && value !== null
        ? Object.fromEntries(
            Object.entries(value)
              .sort(([x], [y]) => (x < y ? -1 : 1))
              .map(([key, each]) => [key, canonical(each)]),
          )
        : value;
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

export interface TrackerEdit {
  changes?: TrackerChanges;
  /** The schedule as edited. A new rule is tracked from today, new windows from where it was. */
  schedule?: TrackerSchedule;
  /**
   * The tags the form added and took away. Only those change, so a tag another device added
   * meanwhile stays.
   */
  tags?: { added: readonly string[]; removed: readonly string[] };
}

/**
 * Saves what an edit form changed, as one write: the fields that differ, the schedule if it
 * does, and the tags added and removed. The form passes only what it changed, so what another
 * device changed meanwhile stays. Returns false when nothing differed and nothing was written,
 * or when the tracker is gone.
 */
export function editTracker(id: string, { changes = {}, schedule, tags }: TrackerEdit) {
  const tracker = trackersCollection.get(id);
  if (!tracker) return false;
  const changed = Object.fromEntries(
    Object.entries(changes).filter(
      ([field, value]) => !same(tracker[field as keyof typeof tracker], value),
    ),
  );
  const today = dateInZone(new Date(), homeZone());
  const edited = schedule && editedSchedule(schedule, tracker, today);
  const rescheduled =
    edited &&
    (edited.scheduleType !== tracker.scheduleType || !same(edited.schedule, tracker.schedule))
      ? edited
      : null;
  const had = new Set(
    [...trackerTagsCollection.values()]
      .filter(({ trackerId }) => trackerId === id)
      .map(({ tagId }) => tagId),
  );
  const added = [...new Set(tags?.added)].filter((tagId) => !had.has(tagId));
  const removed = [...new Set(tags?.removed)].filter((tagId) => had.has(tagId));
  const updated = Object.keys(changed).length > 0 || rescheduled !== null;
  if (!updated && added.length === 0 && removed.length === 0) return false;
  write(() => {
    if (updated) {
      trackersCollection.update(id, (draft) => {
        Object.assign(draft, changed, rescheduled);
      });
    }
    for (const tagId of added) trackerTagsCollection.insert({ trackerId: id, tagId });
    for (const tagId of removed)
      trackerTagsCollection.delete(trackerTagKey({ trackerId: id, tagId }));
  });
  return true;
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
