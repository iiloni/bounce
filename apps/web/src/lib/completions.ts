import {
  type CalendarDate,
  type Completion,
  type CompletionChange,
  type CompletionKind,
  type CompletionOutcome,
  completionDates,
  completionOutcome,
  completionSchema,
  dateInZone,
  type EngineCompletion,
  instantInZone,
  type RemovedCompletion,
  recomputeCompletions,
  timeInZone,
  usageCount,
} from '@bounce/shared';
import type { Transaction } from '@tanstack/react-db';
import { uuidv7 } from 'uuidv7';
import { getSignedInUser } from './auth';
import { completionsCollection, homesCollection, trackersCollection, write } from './collections';

/** When something was done: at an instant, or some time on a day. */
export type Done = { at: Date } | { on: CalendarDate };

/** The zone of the home, which dates are read in. */
export function homeZone(): string {
  const [home] = homesCollection.values();
  if (!home) throw new Error('The home has not synced to this device yet.');
  return home.timeZone;
}

/**
 * When something was done, from a date and, if it is known, a time of day (`HH:MM`) in the home's
 * zone. Without one it was done some time that day (`docs/data-model.md`).
 */
export function doneOn(on: CalendarDate, time: string | null): Done {
  return time === null ? { on } : { at: instantInZone(on, time, homeZone()) };
}

/** The time of day a completion was logged at, in the zone it was read in, or null if unknown. */
export function completionTime(row: Pick<Completion, 'completedAt' | 'timeKnown' | 'zone'>) {
  return row.timeKnown ? timeInZone(new Date(row.completedAt), row.zone) : null;
}

/** The dates of a completion as the server will have them, unless the device's clock is ahead. */
function datesOf(done: Done, now: Date) {
  const zone = homeZone();
  const given =
    'at' in done
      ? { completedAt: done.at, timeKnown: true, completedOn: '' }
      : { completedAt: now, timeKnown: false, completedOn: done.on };
  const { completedAt, ...dates } = completionDates({ ...given, zone }, now);
  return { ...dates, completedAt: completedAt.toISOString() };
}

/** A new completion, but for what it is for. The times are placeholders until it syncs. */
export function completionAt(
  trackerId: string,
  done: Done,
  now: Date,
  kind: CompletionKind = 'complete',
) {
  return {
    id: uuidv7(),
    trackerId,
    ...datesOf(done, now),
    initial: false,
    kind,
    note: null,
    completedBy: getSignedInUser()?.id ?? null,
    createdAt: now.toISOString(),
  } satisfies Partial<Completion>;
}

/**
 * Adds the Last Done entry of a tracker being made, inside the tracker's own write. It was done for
 * nothing, so nothing is judged (ADR 0004).
 */
export function insertInitial(trackerId: string, on: CalendarDate, now: Date) {
  completionsCollection.insert({
    ...completionAt(trackerId, { on }, now),
    dueOn: null,
    outsideWindow: false,
    initial: true,
  });
}

/** A row as the engine reads it. */
function engineRow<
  T extends Pick<Completion, 'id' | 'completedOn' | 'completedAt' | 'initial' | 'kind'>,
>(row: T) {
  return { ...row, completedAt: new Date(row.completedAt) };
}

/** A tracker's completions, as the engine reads them. */
function historyOf(trackerId: string): EngineCompletion[] {
  return [...completionsCollection.values()]
    .filter((row) => row.trackerId === trackerId)
    .map(engineRow);
}

/** What a change does to a tracker's history. Null when the tracker is gone. */
function recompute(trackerId: string, change: CompletionChange) {
  const tracker = trackersCollection.get(trackerId);
  return tracker ? recomputeCompletions(tracker, historyOf(trackerId), change) : null;
}

/** Shows the other completions' new targets. Nothing is sent: the server has the same from it. */
function writeTargets(others: NonNullable<ReturnType<typeof recompute>>['others']) {
  for (const { id, dueOn, outsideWindow } of others) {
    completionsCollection.update(id, (row) => {
      row.dueOn = dueOn;
      row.outsideWindow = outsideWindow;
    });
  }
}

function insertWrite(
  completion: Omit<Completion, 'dueOn' | 'outsideWindow'>,
  change: CompletionChange,
): Transaction | null {
  const result = recompute(completion.trackerId, change);
  if (!result) return null;
  return write(() => {
    completionsCollection.insert({ ...completion, ...result.own! });
    writeTargets(result.others);
  });
}

function insert(completion: Omit<Completion, 'dueOn' | 'outsideWindow'>, change: CompletionChange) {
  return insertWrite(completion, change) && completion.id;
}

/**
 * Logs that a tracker was done, now unless told otherwise, or with `use` that a usage tracker was
 * used. Returns the completion's id, which undoes it (`removeCompletion`), or null when the tracker
 * is gone.
 */
export function complete(
  trackerId: string,
  done?: Done,
  note: string | null = null,
  kind: CompletionKind = 'complete',
) {
  const now = new Date();
  const completion = { ...completionAt(trackerId, done ?? { at: now }, now, kind), note };
  return insert(completion, { type: 'add', completion: engineRow(completion) });
}

/**
 * Logs a Bounce tapped on an Android notification, under the id the phone made for it and at the
 * tap's instant. The phone may hand it over again, and the server may have it already from the
 * phone, so one this device has is left as it is. Returns the write, `logged` when there is
 * nothing to write, or null while the tracker or the home is not on the device.
 */
export function logNotificationBounce(
  id: string,
  trackerId: string,
  at: Date,
): Transaction | 'logged' | null {
  if (completionsCollection.has(id)) return 'logged';
  if (homesCollection.size === 0) return null;
  const now = new Date();
  const completion = { ...completionAt(trackerId, { at }, now), id };
  return insertWrite(completion, { type: 'add', completion: engineRow(completion) });
}

/** A usage tracker's uses since it was last bounced, as its card counts them. */
export function usesOf(trackerId: string): number {
  return usageCount(historyOf(trackerId)).uses;
}

/**
 * What a completion did, such as a tap that satisfies nothing and the date still due. Null when
 * it or its tracker is gone.
 */
export function outcomeOf(id: string): CompletionOutcome | null {
  const row = completionsCollection.get(id);
  const tracker = row && trackersCollection.get(row.trackerId);
  if (!tracker) return null;
  const today = dateInZone(new Date(), homeZone());
  return completionOutcome(tracker, historyOf(tracker.id), id, today);
}

/** Changes when a completion was done, its note, or both. */
export function editCompletion(id: string, { done, note }: { done?: Done; note?: string | null }) {
  const row = completionsCollection.get(id);
  if (!row) return;
  const dates = done && datesOf(done, new Date());
  const moved =
    dates && (dates.completedOn !== row.completedOn || dates.completedAt !== row.completedAt);
  const result = moved
    ? recompute(row.trackerId, {
        type: 'edit',
        id,
        completedOn: dates.completedOn,
        completedAt: new Date(dates.completedAt),
      })
    : null;
  write(() => {
    completionsCollection.update(id, (draft) => {
      Object.assign(draft, dates, result?.own, note === undefined ? {} : { note });
    });
    writeTargets(result?.others ?? []);
  });
}

/** A completion that was removed, and what its removal changed: enough to undo it. */
export interface Removal {
  completion: Completion;
  removed: RemovedCompletion;
}

/** Removes a completion, which is also how one is undone. Null when it is gone already. */
export function removeCompletion(id: string): Removal | null {
  const row = completionsCollection.get(id);
  const result = row && recompute(row.trackerId, { type: 'remove', id });
  if (!result) return null;
  write(() => {
    completionsCollection.delete(id);
    writeTargets(result.others);
  });
  // Without what the collection adds to its rows.
  const { restores: _, ...completion } = completionSchema.parse(row);
  return { completion, removed: result.removed! };
}

/**
 * Undoes a removal: the same entry, with a new id, as first received. The server restores what it
 * kept of it, and the device what it did (ADR 0004). Returns the new id, or null when the tracker
 * is gone.
 */
export function restoreCompletion({ completion, removed }: Removal) {
  const { dueOn: _, outsideWindow: __, ...entry } = completion;
  const restored = {
    ...entry,
    id: uuidv7(),
    restores: completion.id,
    completedBy: getSignedInUser()?.id ?? null,
  };
  return insert(restored, { type: 'restore', completion: engineRow(restored), removed });
}
