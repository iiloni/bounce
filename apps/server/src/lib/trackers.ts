import { and, eq } from 'drizzle-orm';
import type { Transaction } from '../db/client';
import { categories, trackers } from '../db/schema';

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
 * The category a write names, or null when the home has none of that id, also when it was just
 * deleted. One that is there stays until the transaction ends. Ask before locking a tracker:
 * deleting a category takes the two in that order.
 */
export async function existingCategory(tx: Transaction, homeId: string, categoryId: string | null) {
  if (categoryId === null) return null;
  const [category] = await tx
    .select({ id: categories.id })
    .from(categories)
    .where(and(eq(categories.homeId, homeId), eq(categories.id, categoryId)))
    .for('key share');
  return category?.id ?? null;
}
