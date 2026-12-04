import { and, eq } from 'drizzle-orm';
import type { Transaction } from '../db/client';
import { tags, trackers } from '../db/schema';

export const trackerIn = (homeId: string, id: string) =>
  and(eq(trackers.homeId, homeId), eq(trackers.id, id));

/**
 * Holds a tracker's row until the transaction ends, and reads its schedule. Everything that
 * judges completions takes this first, so that two devices' writes to one tracker take turns and
 * the second sees the first. Null when there is no such tracker, or no more.
 */
export async function lockTracker(tx: Transaction, homeId: string, id: string) {
  const [tracker] = await tx
    .select({ scheduleType: trackers.scheduleType, schedule: trackers.schedule })
    .from(trackers)
    .where(trackerIn(homeId, id))
    .for('no key update');
  return tracker ?? null;
}

/**
 * The tag a write names, or null when the home has none of that id, also when it was just
 * deleted. One that is there stays until the transaction ends. Ask before locking a tracker:
 * deleting a tag takes the two in that order.
 */
export async function existingTag(tx: Transaction, homeId: string, primaryTagId: string | null) {
  if (primaryTagId === null) return null;
  const [tag] = await tx
    .select({ id: tags.id })
    .from(tags)
    .where(and(eq(tags.homeId, homeId), eq(tags.id, primaryTagId)))
    .for('key share');
  return tag?.id ?? null;
}
