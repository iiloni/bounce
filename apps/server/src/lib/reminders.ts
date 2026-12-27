import {
  type EngineReminder,
  nextReminderRing,
  type ReminderAlarm,
  type ReminderCompletion,
  type ReminderContext,
  reminderAlarm,
  ringStands,
  trackerScheduleSchema,
} from '@bounce/shared';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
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
      kind: completions.kind,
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

/**
 * Works out again every reminder that waits for nothing, as each server start does. A restore
 * brings them all in that way and works them out afterwards, so one that was cut off in between, or
 * could not, leaves them silent. One that has nothing to ring for stays so, and those that wait for
 * a ring are left alone. Stops early once `stopped`: the next start goes on.
 */
export async function rescheduleSilent(database: Db, now: Date, stopped: () => boolean) {
  const silent = await database
    .selectDistinct({ homeId: reminders.homeId, trackerId: reminders.trackerId })
    .from(reminders)
    .where(isNull(reminders.fireAt))
    .orderBy(asc(reminders.homeId), asc(reminders.trackerId));
  for (const { homeId, trackerId } of silent) {
    if (stopped()) return;
    await database.transaction(async (tx) => {
      if (!(await lockTracker(tx, homeId, trackerId))) return;
      await rescheduleReminders(tx, homeId, trackerId, now);
    });
  }
}

/**
 * A user's reminders in a home with what they depend on, for the Android app's alarms: on
 * trackers that are not deleted, or the one asked for. Read without locks: a phone's alarms are a
 * copy, and the server's own ringing does not use them.
 */
async function alarmRows(database: Db, homeId: string, userId: string, id?: string) {
  const rows = await database
    .select({
      reminder: reminders,
      name: trackers.name,
      scheduleType: trackers.scheduleType,
      schedule: trackers.schedule,
      timeZone: homes.timeZone,
    })
    .from(reminders)
    .innerJoin(
      trackers,
      and(eq(trackers.homeId, reminders.homeId), eq(trackers.id, reminders.trackerId)),
    )
    .innerJoin(homes, eq(homes.id, reminders.homeId))
    .where(
      and(
        eq(reminders.homeId, homeId),
        eq(reminders.userId, userId),
        isNull(trackers.deletedAt),
        id === undefined ? undefined : eq(reminders.id, id),
      ),
    )
    .orderBy(asc(reminders.id));
  const trackerIds = [...new Set(rows.map(({ reminder }) => reminder.trackerId))];
  const history = new Map<string, ReminderCompletion[]>();
  if (trackerIds.length > 0) {
    const found = await database
      .select({
        trackerId: completions.trackerId,
        completedOn: completions.completedOn,
        dueOn: completions.dueOn,
        kind: completions.kind,
        createdAt: completions.createdAt,
      })
      .from(completions)
      .where(and(eq(completions.homeId, homeId), inArray(completions.trackerId, trackerIds)));
    for (const { trackerId, ...completion } of found) {
      const list = history.get(trackerId);
      if (list) list.push(completion);
      else history.set(trackerId, [completion]);
    }
  }
  return rows.map(({ reminder, name, timeZone, ...schedule }) => ({
    row: reminder,
    name,
    context: {
      tracker: trackerScheduleSchema.parse(schedule),
      deleted: false,
      completions: history.get(reminder.trackerId) ?? [],
      timeZone,
    } satisfies ReminderContext,
  }));
}

const alarmOf = (
  { row, name, context }: Awaited<ReturnType<typeof alarmRows>>[number],
  now: Date,
): ReminderAlarm => reminderAlarm(row, name, engineReminder(row), context, now, row.fireAt);

/** Every alarm the Android app sets for a user's reminders in a home (ADR 0007). */
export async function reminderAlarms(database: Db, homeId: string, userId: string, now: Date) {
  return (await alarmRows(database, homeId, userId)).map((found) => alarmOf(found, now));
}

/**
 * Whether a ring the Android app is about to give at `at` still stands, and the reminder's alarm
 * as it is now. A reminder that is gone, or whose tracker is deleted, rings nothing.
 */
export async function checkRing(
  database: Db,
  homeId: string,
  userId: string,
  id: string,
  at: Date,
  now: Date,
) {
  const [found] = await alarmRows(database, homeId, userId, id);
  if (!found) return { stands: false, alarm: null };
  return {
    stands: ringStands(engineReminder(found.row), found.context, at, now),
    alarm: alarmOf(found, now),
  };
}
