import {
  type CalendarDate,
  type CreateTracker,
  dateInZone,
  editedSchedule,
  newSchedule,
  type Tracker,
  type TrackerSchedule,
  type TrackerTag,
} from '@bounce/shared';
import { uuidv7 } from 'uuidv7';
import {
  tagsCollection,
  trackersCollection,
  trackerTagKey,
  trackerTagsCollection,
  write,
} from './collections';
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

/** What a bulk edit sets on each tracker: some fields, and secondary tags to add or take away. */
export interface BulkEdit {
  changes?: TrackerChanges;
  /**
   * The trackers a lead in `changes` is for, when not all of them: a lead counts days on a tracker
   * with due dates and uses on a usage one, so one number is never both.
   */
  leadFor?: ReadonlySet<string>;
  /** Only these change, so the other tags each tracker has stay as they are. */
  tags?: { added: readonly string[]; removed: readonly string[] };
}

/** What a bulk edit replaced, which `undoBulkEdit` puts back. */
export interface BulkUndo {
  /** Each tracker the edit changed a field of, with what those fields were. */
  fields: { id: string; was: TrackerChanges }[];
  /** The assignments it made, and those it took away. */
  added: TrackerTag[];
  removed: TrackerTag[];
}

/**
 * Applies one edit to many trackers as one write: on each, only the fields that differ and the
 * tags it lacks or has. Returns what it replaced, for Undo, or null when nothing differed and
 * nothing was written. Trackers that are gone are skipped.
 */
export function editTrackers(ids: readonly string[], { changes = {}, tags, leadFor }: BulkEdit) {
  const undo: BulkUndo = { fields: [], added: [], removed: [] };
  const updates: { id: string; changed: TrackerChanges }[] = [];
  for (const id of new Set(ids)) {
    const tracker = trackersCollection.get(id);
    if (!tracker) continue;
    const fields = (Object.keys(changes) as (keyof TrackerChanges)[]).filter(
      (field) =>
        !same(tracker[field], changes[field]) &&
        !(field === 'leadDays' && leadFor && !leadFor.has(id)),
    );
    if (fields.length > 0) {
      const pick = (from: TrackerChanges) =>
        Object.fromEntries(fields.map((field) => [field, from[field]])) as TrackerChanges;
      undo.fields.push({ id, was: structuredClone(pick(tracker)) });
      updates.push({ id, changed: pick(changes) });
    }
    for (const tagId of new Set(tags?.added)) {
      const row = { trackerId: id, tagId };
      if (!trackerTagsCollection.has(trackerTagKey(row)) && tagsCollection.has(tagId))
        undo.added.push(row);
    }
    for (const tagId of new Set(tags?.removed)) {
      const row = { trackerId: id, tagId };
      if (trackerTagsCollection.has(trackerTagKey(row))) undo.removed.push(row);
    }
  }
  if (updates.length === 0 && undo.added.length === 0 && undo.removed.length === 0) return null;
  write(() => {
    for (const { id, changed } of updates)
      trackersCollection.update(id, (draft) => {
        Object.assign(draft, changed);
      });
    for (const row of undo.added) trackerTagsCollection.insert(row);
    for (const row of undo.removed) trackerTagsCollection.delete(trackerTagKey(row));
  });
  return undo;
}

/**
 * Puts back what a bulk edit replaced, as one write: each field as it was, and each tag as it
 * was assigned. What is already as it was, a tracker removed for good and a tag deleted since
 * are left alone. Returns false when there was nothing to put back.
 */
export function undoBulkEdit({ fields, added, removed }: BulkUndo) {
  const restores = fields.flatMap(({ id, was }) => {
    const tracker = trackersCollection.get(id);
    if (!tracker) return [];
    const changed = Object.fromEntries(
      Object.entries(was).filter(([field, value]) => !same(tracker[field as keyof Tracker], value)),
    );
    return Object.keys(changed).length > 0 ? [{ id, changed }] : [];
  });
  const unassign = added.filter((row) => trackerTagsCollection.has(trackerTagKey(row)));
  const reassign = removed.filter(
    (row) =>
      !trackerTagsCollection.has(trackerTagKey(row)) &&
      trackersCollection.has(row.trackerId) &&
      tagsCollection.has(row.tagId),
  );
  if (restores.length === 0 && unassign.length === 0 && reassign.length === 0) return false;
  write(() => {
    for (const { id, changed } of restores)
      trackersCollection.update(id, (draft) => {
        Object.assign(draft, changed);
      });
    for (const row of unassign) trackerTagsCollection.delete(trackerTagKey(row));
    for (const row of reassign) trackerTagsCollection.insert(row);
  });
  return true;
}

/** Applies `change` to each of `ids` that `when` holds for, as one write, and returns those. */
function eachTracker(
  ids: readonly string[],
  when: (tracker: Tracker) => boolean,
  change: (ids: string[]) => void,
) {
  const chosen = [...new Set(ids)].filter((id) => {
    const tracker = trackersCollection.get(id);
    return tracker !== undefined && when(tracker);
  });
  if (chosen.length > 0) write(() => change(chosen));
  return chosen;
}

/** Deletes those of the trackers that are not deleted yet, as one write, and returns them. */
export function deleteTrackers(ids: readonly string[]) {
  const now = new Date().toISOString();
  return eachTracker(
    ids,
    (tracker) => tracker.deletedAt === null,
    (chosen) =>
      trackersCollection.update(chosen, (drafts) => {
        for (const draft of drafts) draft.deletedAt = now;
      }),
  );
}

/** Restores those of the trackers that are deleted, as one write, and returns them. */
export function restoreTrackers(ids: readonly string[]) {
  return eachTracker(
    ids,
    (tracker) => tracker.deletedAt !== null,
    (chosen) =>
      trackersCollection.update(chosen, (drafts) => {
        for (const draft of drafts) draft.deletedAt = null;
      }),
  );
}

/**
 * Removes those of the trackers that are deleted for good, as one write, and returns them. Each
 * one's history goes with it, as `removeTracker`'s does.
 */
export function removeTrackers(ids: readonly string[]) {
  return eachTracker(
    ids,
    (tracker) => tracker.deletedAt !== null,
    (chosen) => trackersCollection.delete(chosen),
  );
}
