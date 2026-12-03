import {
  type EngineReminder,
  nextReminderRing,
  type ReminderContext,
  trackerScheduleSchema,
} from '@bounce/shared';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { Db, Transaction } from '../db/client';
import { completions, homes, reminders, trackers } from '../db/schema';
import { lockTracker, trackerIn } from './trackers';

/**
 * When reminders ring (ADR 0007). `fire_at` is worked out again in the transaction of every write
 * it depends on, under the tracker's lock, which is how a reminder is cancelled: there is no flag.
 */

export type ReminderRow = typeof reminders.$inferSelect;

export const reminderIn = (homeId: string, id: string) =>
  and(eq(reminders.homeId, homeId), eq(reminders.id, id));

/** A stored reminder as the engine reads it. The table's check sees that its kind's fields are set. */
export function engineReminder(row: ReminderRow): EngineReminder {
  const { snoozedUntil, firedAt } = row;
  if (row.kind === 'due') {
    return {
      kind: 'due',
      daysBefore: row.daysBefore!,
      time: row.time!,
      repeatDaily: row.repeatDaily!,
      snoozedFor: row.snoozedFor,
      snoozedUntil,
      firedAt,
    };
  }
  return {
    kind: 'once',
    localAt: row.localAt!,
    timeZone: row.timeZone!,
    setOn: row.setOn!,
    setAt: row.setAt!,
    snoozedUntil,
    firedAt,
  };
}

/**
 * What a tracker's reminders depend on besides themselves: its schedule, whether it is deleted,
 * its completions and the home's zone. Read under the tracker's lock, and before a reminder's.
 * Null when it is gone.
 *
 * It holds the home's row in share mode. A zone change holds the trackers it knows of, but not
 * one made since, so a write to such a tracker waits here for the new zone instead.
 */
export async function reminderContext(
  tx: Transaction,
  homeId: string,
  trackerId: string,
): Promise<ReminderContext | null> {
  const [tracker] = await tx
    .select({
      scheduleType: trackers.scheduleType,
      schedule: trackers.schedule,
      deletedAt: trackers.deletedAt,
      timeZone: homes.timeZone,
    })
    .from(trackers)
    .innerJoin(homes, eq(homes.id, trackers.homeId))
    .where(trackerIn(homeId, trackerId))
    .for('share', { of: homes });
  if (!tracker) return null;
  const history = await tx
    .select({
      completedOn: completions.completedOn,
      dueOn: completions.dueOn,
      createdAt: completions.createdAt,
    })
    .from(completions)
    .where(and(eq(completions.homeId, homeId), eq(completions.trackerId, trackerId)));
  return {
    tracker: trackerScheduleSchema.parse(tracker),
    deleted: tracker.deletedAt !== null,
    completions: history,
    timeZone: tracker.timeZone,
  };
}

/**
 * The ring a stored reminder waits for, keeping the one the scheduler already waits for unless
 * told not to.
 */
export function ringOf(
  row: ReminderRow,
  context: ReminderContext | null,
  now: Date,
  { keepWaiting = true } = {},
) {
  if (!context) return null;
  return nextReminderRing(engineReminder(row), context, now, keepWaiting ? row.fireAt : null);
}

const sameInstant = (a: Date | null, b: Date | null) =>
  (a?.getTime() ?? null) === (b?.getTime() ?? null);

/**
 * Works out again when each of a tracker's reminders rings, every user's. Call it under the
 * tracker's lock, after the write that changed what they depend on. Only `fire_at` changes, which
 * no device syncs, so the rows keep their `updated_at`.
 */
export async function rescheduleReminders(
  tx: Transaction,
  homeId: string,
  trackerId: string,
  now: Date,
  { keepWaiting = true } = {},
) {
  const rows = await tx
    .select()
    .from(reminders)
    .where(and(eq(reminders.homeId, homeId), eq(reminders.trackerId, trackerId)))
    .orderBy(asc(reminders.id));
  if (rows.length === 0) return;
  const context = await reminderContext(tx, homeId, trackerId);
  for (const row of rows) {
    const fireAt = ringOf(row, context, now, { keepWaiting })?.at ?? null;
    if (sameInstant(fireAt, row.fireAt)) continue;
    await tx
      .update(reminders)
      .set({ fireAt, updatedAt: sql`${reminders.updatedAt}` })
      .where(reminderIn(homeId, row.id));
  }
}

/**
 * Holds every tracker of a home, in id order, before a write that changes what all their reminders
 * depend on, such as the home's zone. Writes to one tracker take its lock first, so they wait for
 * this one or it waits for them, and either way the last to commit sees the other.
 */
export async function lockHomeTrackers(tx: Transaction, homeId: string) {
  return tx
    .select({ id: trackers.id })
    .from(trackers)
    .where(eq(trackers.homeId, homeId))
    .orderBy(asc(trackers.id))
    .for('no key update');
}

/** Works out again every reminder of a home's trackers, held by `lockHomeTrackers`. */
export async function rescheduleHome(tx: Transaction, homeId: string, now: Date) {
  const under = await tx
    .selectDistinct({ trackerId: reminders.trackerId })
    .from(reminders)
    .where(eq(reminders.homeId, homeId))
    .orderBy(asc(reminders.trackerId));
  for (const { trackerId } of under) await rescheduleReminders(tx, homeId, trackerId, now);
}

/**
 * Works out every reminder on the server again, after a restore. Its rows are as they were when
 * the backup was made, and a ring they waited for then may have rung since, so a time that has
 * passed is not kept: a restore loses a ring rather than repeating one, as the scheduler does
 * (ADR 0007). Each tracker is held in its own transaction, as any write to it is. Ringing must be
 * paused meanwhile (`pauseReminders`), and the server's routes are closed.
 */
export async function rescheduleEverything(database: Db, now: Date) {
  const under = await database
    .selectDistinct({ homeId: reminders.homeId, trackerId: reminders.trackerId })
    .from(reminders)
    .orderBy(asc(reminders.homeId), asc(reminders.trackerId));
  for (const { homeId, trackerId } of under) {
    await database.transaction(async (tx) => {
      if (!(await lockTracker(tx, homeId, trackerId))) return;
      await rescheduleReminders(tx, homeId, trackerId, now, { keepWaiting: false });
    });
  }
}
