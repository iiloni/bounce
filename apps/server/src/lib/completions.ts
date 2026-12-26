import {
  type CompletionDates,
  type CompletionTarget,
  type CreateCompletion,
  completionDates,
  recomputeCompletions,
  trackerScheduleSchema,
  type UpdateCompletion,
} from '@bounce/shared';
import { and, eq, isNotNull } from 'drizzle-orm';
import type { Transaction } from '../db/client';
import { type CompletionRemoval, completions, completionTombstones } from '../db/schema';
import { rescheduleReminders } from './reminders';
import { lockTracker } from './trackers';
import { alreadyApplied } from './txid';

/**
 * The writes of completions (ADR 0004). Each holds its tracker's row, judges with the engine the
 * devices use, works out its reminders again (ADR 0007), and is safe to replay and to arrive in
 * any order.
 *
 * They answer `written`, `unchanged` when there was nothing left to do, or `missing`.
 */
export type CompletionWrite = 'written' | 'unchanged' | 'missing';

/** Who writes to which tracker, and when the server received it. */
export interface CompletionContext {
  homeId: string;
  userId: string;
  trackerId: string;
  now: Date;
}

const completionIn = (homeId: string, id: string) =>
  and(eq(completions.homeId, homeId), eq(completions.id, id));

const tombstoneIn = (homeId: string, id: string) =>
  and(eq(completionTombstones.homeId, homeId), eq(completionTombstones.id, id));

/** A tracker's schedule and completions, held until the transaction ends. */
async function lockHistory(tx: Transaction, { homeId, trackerId }: CompletionContext) {
  const row = await lockTracker(tx, homeId, trackerId);
  if (!row) return null;
  const history = await tx
    .select()
    .from(completions)
    .where(and(eq(completions.homeId, homeId), eq(completions.trackerId, trackerId)));
  return { tracker: trackerScheduleSchema.parse(row), history };
}

/** Writes the other completions' new targets, then what the tracker's reminders wait for. */
async function writeTargets(
  tx: Transaction,
  { homeId, trackerId, now }: CompletionContext,
  others: readonly ({ id: string } & CompletionTarget)[],
) {
  for (const { id, dueOn, outsideWindow } of others) {
    await tx.update(completions).set({ dueOn, outsideWindow }).where(completionIn(homeId, id));
  }
  await rescheduleReminders(tx, homeId, trackerId, now);
}

const fromWire = (dates: Omit<CompletionDates, 'completedAt'> & { completedAt: string }) => ({
  completedAt: new Date(dates.completedAt),
  timeKnown: dates.timeKnown,
  completedOn: dates.completedOn,
  zone: dates.zone,
});

/** What the home removed under this id, if it was one of this tracker's. */
async function removedFrom(tx: Transaction, { homeId, trackerId }: CompletionContext, id: string) {
  const [tombstone] = await tx
    .select({ removed: completionTombstones.removed })
    .from(completionTombstones)
    .where(tombstoneIn(homeId, id));
  return tombstone?.removed?.trackerId === trackerId ? tombstone.removed : null;
}

/**
 * Adds a completion. One with a tombstone was undone already and stays so. Undoing a removal
 * gives it the dates and targets its tombstone kept, whatever the request says they were.
 */
export async function addCompletion(
  tx: Transaction,
  context: CompletionContext,
  { restores, ...values }: CreateCompletion,
): Promise<CompletionWrite> {
  const { homeId, trackerId, userId, now } = context;
  const locked = await lockHistory(tx, context);
  const [undone] = await tx
    .select({ id: completionTombstones.id })
    .from(completionTombstones)
    .where(tombstoneIn(homeId, values.id));
  if (undone) return 'unchanged';
  if (!locked) return 'missing';
  const { id, initial, kind, note } = values;
  if (locked.history.some((row) => row.id === id)) return 'unchanged';

  const removed = restores ? await removedFrom(tx, context, restores) : null;
  const dates = removed ? fromWire(removed) : completionDates(fromWire(values), now);
  const completion = { ...dates, id, initial, kind };
  const { own, others } = recomputeCompletions(
    locked.tracker,
    locked.history,
    removed ? { type: 'restore', completion, removed } : { type: 'add', completion },
  );
  const inserted = await tx
    .insert(completions)
    .values({
      ...completion,
      ...own!,
      homeId,
      trackerId,
      note,
      completedBy: userId,
      // A restored entry was had since it was first received, which a one-off reminder set in
      // between goes by (ADR 0007).
      createdAt: removed?.createdAt ? new Date(removed.createdAt) : now,
    })
    // Another tracker of the home can have the id: no device would, and none loses by it.
    .onConflictDoNothing({ target: [completions.homeId, completions.id] })
    .returning({ id: completions.id });
  if (inserted.length === 0) return 'unchanged';
  await writeTargets(tx, context, others);
  return 'written';
}

/** Changes a completion's dates, its note, or both. */
export async function editCompletion(
  tx: Transaction,
  context: CompletionContext,
  id: string,
  { note, ...sent }: UpdateCompletion,
): Promise<'written' | 'missing'> {
  const locked = await lockHistory(tx, context);
  const row = locked?.history.find((each) => each.id === id);
  if (!locked || !row) return 'missing';

  const { completedAt, timeKnown, completedOn, zone } = sent;
  const dates =
    completedAt !== undefined &&
    timeKnown !== undefined &&
    completedOn !== undefined &&
    zone !== undefined
      ? completionDates(fromWire({ completedAt, timeKnown, completedOn, zone }), context.now)
      : null;
  const moved =
    dates && (dates.completedOn !== row.completedOn || +dates.completedAt !== +row.completedAt)
      ? dates
      : null;
  const { own, others } = moved
    ? recomputeCompletions(locked.tracker, locked.history, { type: 'edit', id, ...moved })
    : { own: null, others: [] };
  // Also when it is all as it was, as when the answer to a first try was lost. Electric streams
  // that update too (`docs/sync.md`), so the device has a transaction to keep the edit until.
  await tx
    .update(completions)
    .set({ ...dates, ...own, ...(note === undefined ? {} : { note }) })
    .where(completionIn(context.homeId, id));
  await writeTargets(tx, context, others);
  return 'written';
}

/**
 * Removes a completion, which is also how one is undone, and leaves a tombstone: also when it is
 * not there, since its create may still be on its way. Without a tracker nothing more can be
 * made under it, and nothing is missing that was not meant to be.
 */
export async function removeCompletion(
  tx: Transaction,
  context: CompletionContext,
  id: string,
): Promise<'written' | 'unchanged'> {
  const { homeId, trackerId } = context;
  const locked = await lockHistory(tx, context);
  const row = locked?.history.find((each) => each.id === id);
  if (!locked || !row) {
    await tx.insert(completionTombstones).values({ homeId, id }).onConflictDoNothing();
    return 'unchanged';
  }

  const change = { type: 'remove', id } as const;
  const { others, removed } = recomputeCompletions(locked.tracker, locked.history, change);
  const { completedAt, timeKnown, completedOn, zone, createdAt } = row;
  const kept: CompletionRemoval = {
    ...removed!,
    trackerId,
    completedAt: completedAt.toISOString(),
    timeKnown,
    completedOn,
    zone,
    createdAt: createdAt.toISOString(),
  };
  await tx.delete(completions).where(completionIn(homeId, id));
  await tx
    .insert(completionTombstones)
    .values({ homeId, id, removed: kept })
    .onConflictDoUpdate({
      target: [completionTombstones.homeId, completionTombstones.id],
      set: { removed: kept },
    });
  await writeTargets(tx, context, others);
  return 'written';
}

/** The answer to a create that finds its completion there. One undone since names nothing. */
export const alreadyAdded = (
  tx: Transaction,
  { homeId, trackerId }: CompletionContext,
  id: string,
) =>
  alreadyApplied(
    tx,
    completions,
    and(completionIn(homeId, id), eq(completions.trackerId, trackerId)),
  );

/**
 * The answer to an undo that finds it done. The tombstone was written along with the removal, and
 * nothing writes it again. One that kept nothing was left for a completion that was never there, so
 * no removal streamed.
 */
export const alreadyRemoved = (tx: Transaction, { homeId }: CompletionContext, id: string) =>
  alreadyApplied(
    tx,
    completionTombstones,
    and(tombstoneIn(homeId, id), isNotNull(completionTombstones.removed)),
  );
