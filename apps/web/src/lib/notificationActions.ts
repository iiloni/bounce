import { onceRangAt } from '@bounce/shared';
import type { Transaction } from '@tanstack/react-db';
import { isWriteLost, isWriteStored, remindersCollection, trackersCollection } from './collections';
import { logNotificationBounce } from './completions';
import type { PendingBounce, PendingSnooze } from './nativeReminders';
import { snoozeReminder } from './reminders';

/**
 * What the Android app's notifications did while the page was away (ADR 0007): a Bounce or a
 * Snooze the phone kept, which counts once it is in this account's outbox. This file opens the
 * account's data, so only `nativeReminders` loads it, with the alarms.
 *
 * Each answers `done` when there is nothing to write, a write to wait on until it is stored, or
 * null to try again later, when the rows the page needs have not arrived.
 */
export type Settled = 'done' | Transaction | null;

/**
 * A Bounce, as a completion under the id the phone made for it: logged once, whoever sends it
 * first, the phone or this page. A tracker gone from rows that have caught up is done with.
 */
export function settleBounce({ id, trackerId, at }: PendingBounce): Settled {
  if (!trackersCollection.has(trackerId)) return trackersCollection.isReady() ? 'done' : null;
  const logged = logNotificationBounce(id, trackerId, new Date(at));
  return logged === 'logged' ? 'done' : logged;
}

/**
 * A Snooze, written as the reminder's snooze unless something newer stands: a snooze as late or
 * later, the scheduler having rung it, or a one-off set again since the ring it put off. The
 * device's row may be older than the server's, which checks again as the outbox sends it
 * (`snoozeFromNotification`), so it is taken from the rows the device has: what the page lists
 * meanwhile goes by it. A reminder the device has no row of waits for the rows to catch up.
 */
export function settleSnooze({ reminderId, until, dueOn, ringAt }: PendingSnooze): Settled {
  if (until <= Date.now()) return 'done';
  const row = remindersCollection.get(reminderId);
  if (!row) return remindersCollection.isReady() ? 'done' : null;
  const later = (instant: string | null) => instant !== null && Date.parse(instant) >= until;
  if (later(row.snoozedUntil) || later(row.firedAt)) return 'done';
  const rang = new Date(ringAt);
  if (
    row.kind === 'once' &&
    !onceRangAt({ localAt: row.localAt, timeZone: row.timeZone, setAt: new Date(row.setAt) }, rang)
  ) {
    return 'done';
  }
  // From a list made before rings named their due date: a due snooze must name one.
  if (row.kind === 'due' && dueOn === null) return 'done';
  return snoozeReminder(reminderId, new Date(until), dueOn, { ringAt: rang }) ?? 'done';
}

const STORED_POLL_MS = 50;

/**
 * Once the write is past being lost with the page. Rejects if `active` stops first, or if the
 * device could not keep it: the phone keeps its own until a later try.
 */
export async function stored(write: Transaction, active: () => boolean) {
  while (!isWriteStored(write.id)) {
    if (!active()) throw new Error('The page stopped before the write was stored.');
    await new Promise((resolve) => setTimeout(resolve, STORED_POLL_MS));
  }
  if (isWriteLost(write.id)) throw new Error('The device could not keep the write.');
}
