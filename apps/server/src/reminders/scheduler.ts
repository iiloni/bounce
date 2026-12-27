import { dateInZone, moveOn } from '@bounce/shared';
import { and, asc, lte, sql } from 'drizzle-orm';
import { db, type Transaction } from '../db/client';
import { reminders, trackers } from '../db/schema';
import {
  engineReminder,
  reminderContext,
  reminderIn,
  rescheduleSilent,
  ringOf,
} from '../lib/reminders';
import { lockTracker, trackerIn } from '../lib/trackers';
import { notifyUser } from '../push';
import { reminderMessage } from './message';

/**
 * A reminder that comes due while the server is off rings when it starts again, unless it is
 * older than this: a day-old "due today" is noise.
 */
export const LATE_MS = 24 * 60 * 60 * 1000;
const TICK_MS = 10_000;
const BATCH = 200;
/** A stop for a pass that somehow keeps finding the same rows due. */
const MAX_BATCHES = 500;

let pauses = 0;
let pass: Promise<void> | null = null;

/**
 * Stops ringing, for a restore that replaces the tables: resolves once a pass under way has
 * stopped, with the function that lets ringing go on. Pauses can overlap; ringing goes on when
 * the last is over.
 */
export async function pauseReminders(): Promise<() => void> {
  pauses += 1;
  await pass;
  let resumed = false;
  return () => {
    if (resumed) return;
    resumed = true;
    pauses -= 1;
  };
}

type Due = { homeId: string; id: string; trackerId: string };

/**
 * Rings one reminder that has come due, and moves it on to what it waits for next. Its tracker is
 * held first, then the home and the reminder, as every write to them takes them, and the reminder
 * is checked again: a write since it was read may have changed what it waits for. What it waited
 * for must still stand, and be under a day late, to ring.
 */
async function ringOne(tx: Transaction, { homeId, id, trackerId }: Due, now: Date) {
  if (!(await lockTracker(tx, homeId, trackerId))) return null;
  const context = await reminderContext(tx, homeId, trackerId);
  if (!context) return null;
  const [row] = await tx
    .select()
    .from(reminders)
    .where(and(reminderIn(homeId, id), lte(reminders.fireAt, now)))
    .for('update');
  if (!row?.fireAt) return null;
  const ring = ringOf(row, context, now);
  const stands = ring !== null && ring.at.getTime() === row.fireAt.getTime();
  const rings = stands && now.getTime() - row.fireAt.getTime() <= LATE_MS;
  const { reminder, next } = moveOn(engineReminder(row), context, now, rings);
  const synced = rings || (row.snoozedUntil !== null && reminder.snoozedUntil === null);
  await tx
    .update(reminders)
    .set({
      firedAt: reminder.firedAt,
      snoozedUntil: reminder.snoozedUntil,
      snoozedFor: reminder.kind === 'due' ? reminder.snoozedFor : null,
      fireAt: next?.at ?? null,
      // Only `fire_at` changed otherwise, which no device syncs.
      ...(synced ? {} : { updatedAt: sql`${reminders.updatedAt}` }),
    })
    .where(reminderIn(homeId, id));
  if (!rings) return null;
  const [tracker] = await tx
    .select({ id: trackers.id, name: trackers.name })
    .from(trackers)
    .where(trackerIn(homeId, trackerId));
  const today = dateInZone(now, context.timeZone);
  return { userId: row.userId, message: reminderMessage(tracker!, ring.dueOn, today) };
}

async function fireBatch(now: Date) {
  const due = await db
    .select({ homeId: reminders.homeId, id: reminders.id, trackerId: reminders.trackerId })
    .from(reminders)
    .where(lte(reminders.fireAt, now))
    .orderBy(asc(reminders.fireAt), asc(reminders.homeId), asc(reminders.id))
    .limit(BATCH);
  // A push service can take seconds to answer, so one slow browser holds up no other ring.
  const sending: Promise<unknown>[] = [];
  try {
    for (const reminder of due) {
      if (pauses > 0) return 0;
      // Moved on and committed before it is sent: a crash in between loses this ring rather than
      // repeating it on every start.
      const ringing = await db.transaction((tx) => ringOne(tx, reminder, now));
      if (!ringing) continue;
      sending.push(
        notifyUser(ringing.userId, ringing.message).catch((error: unknown) =>
          console.error('Could not send a reminder', error),
        ),
      );
    }
    return due.length;
  } finally {
    await Promise.all(sending);
  }
}

/**
 * Rings every reminder that has come due and moves each on. Everything due is worked through in
 * this pass: left for later ticks, the end of a long backlog would cross the day after which a
 * reminder no longer rings.
 */
export async function fireDueReminders(now = new Date()) {
  for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
    if (pauses > 0 || (await fireBatch(now)) < BATCH) return;
  }
}

/** The first pass after a start, which also mends what a restore left (`rescheduleSilent`). */
async function firstPass(now = new Date()) {
  await fireDueReminders(now);
  await rescheduleSilent(db, new Date(), () => pauses > 0);
}

/** One pass, unless one is under way or ringing is paused. A pause waits for it. */
export async function checkReminders(now = new Date(), run = fireDueReminders) {
  if (pass || pauses > 0) return;
  pass = run(now)
    .catch((error: unknown) => console.error('Could not check reminders', error))
    .finally(() => {
      pass = null;
    });
  await pass;
}

/** Checks for due reminders every few seconds while the server runs. */
export function startReminderSchedule() {
  const timer = setInterval(() => void checkReminders(), TICK_MS).unref();
  void checkReminders(new Date(), firstPass);
  return {
    /**
     * Rings no more, and waits for those moved on already: only their notifications can still ring
     * them. The rest ring at the next start. Like a pause, it gives what lets ringing go on.
     */
    stop() {
      clearInterval(timer);
      return pauseReminders();
    },
  };
}
