import { z } from 'zod';
import { countsFor } from './completions';
import {
  type CalendarDate,
  calendarDateSchema,
  type Day,
  dateInZone,
  fromDay,
  instantInZone,
  timeOfDaySchema,
  toDay,
} from './dates';
import { compileRule, ruleAfter } from './occurrences';
import { hasDueDates, type TrackerSchedule } from './schedule';
import { lastCompletedOn, relativeDueDay } from './state';
import { isUse } from './usage';
import { activeOccurrence, type CompletedTarget, takesOverOn } from './windows';

/**
 * When a reminder rings (ADR 0007). The server keeps the next ring as `fireAt` for its scheduler,
 * and a phone that rings its own alarms asks the same rule for them, so this is the only place it
 * is decided.
 */

/** A wall clock date and time, `YYYY-MM-DDTHH:MM`, read in a zone kept beside it. */
export const localDateTimeSchema = z
  .string()
  .refine(
    (value) =>
      value.length === 16 &&
      value[10] === 'T' &&
      calendarDateSchema.safeParse(value.slice(0, 10)).success &&
      timeOfDaySchema.safeParse(value.slice(11)).success,
    'Use a date and time as YYYY-MM-DDTHH:MM',
  );

/** How many days before its due date a reminder can ring **(default)**. */
export const MAX_DAYS_BEFORE = 365;

/** A minute of grace, so a reminder set for the minute now showing still rings. */
export const REMINDER_GRACE_MS = 60_000;

interface ReminderTiming {
  /** Put off until this instant, while what it was snoozed for stands. */
  snoozedUntil: Date | null;
  /** The last ring. Nothing at or before it rings again. */
  firedAt: Date | null;
}

/** Days before each due date, at a time in the home's zone. */
export interface DueReminder extends ReminderTiming {
  kind: 'due';
  daysBefore: number;
  /** `HH:MM`. */
  time: string;
  /** Every day from the first ring until that due date is satisfied or passed over. */
  repeatDaily: boolean;
  /** The due date a snooze belongs to. */
  snoozedFor: CalendarDate | null;
}

/** One date and time, in the zone it was set in. */
export interface OnceReminder extends ReminderTiming {
  kind: 'once';
  localAt: string;
  timeZone: string;
  /** The home's date when it was set or its time last changed. */
  setOn: CalendarDate;
  /** When the server received that. */
  setAt: Date;
}

export type EngineReminder = DueReminder | OnceReminder;

/**
 * A completion as reminders read it: what it was for, and when the server received it. A use rings
 * nothing off: it is not the tracker done.
 */
export interface ReminderCompletion extends CompletedTarget {
  createdAt: Date;
}

/** All a tracker's reminders depend on besides themselves. */
export interface ReminderContext {
  tracker: TrackerSchedule;
  /** A deleted tracker rings nothing. */
  deleted: boolean;
  /** All of the tracker's, in any order. */
  completions: readonly ReminderCompletion[];
  /** The home's zone, which a due reminder's time and the home's today are read in. */
  timeZone: string;
}

export interface ReminderRing {
  at: Date;
  /** The due date it rings for; null for a `once` reminder. */
  dueOn: CalendarDate | null;
}

/** A bound on a hostile schedule: far more due dates than any reminder walks past. */
const MAX_DUE_DATES = 10_000;

interface OpenDueDate {
  due: Day;
  /** The last day it is open, before the next occurrence takes over. */
  until: Day;
}

/**
 * The due dates a `due` reminder rings for, earliest first: every date the tracker will be due on
 * from today if nothing more is done. A calendar tracker's next occurrences are among them while
 * the one before is still open, so a missed occurrence does not silence the next one's reminder.
 * A tracker with no schedule has none, and nor has a usage one, which is due by its count.
 */
function* openDueDates(context: ReminderContext, today: Day): Generator<OpenDueDate> {
  const { tracker, completions } = context;
  switch (tracker.scheduleType) {
    case 'relative': {
      const last = lastCompletedOn(completions);
      if (last === null) return;
      const due = relativeDueDay(tracker.schedule, toDay(last));
      yield { due, until: Number.POSITIVE_INFINITY };
      return;
    }
    case 'fixed_calendar': {
      const rule = compileRule(tracker.schedule);
      for (let due = activeOccurrence(rule, completions, today).due; ; due = ruleAfter(rule, due)) {
        yield { due, until: takesOverOn(rule, due) - 1 };
      }
    }
    // Never due on a date: its `due` reminders, left from a schedule it had, wait without ringing.
    case 'none':
    case 'usage':
      return;
  }
}

/** Whether a due date is one the tracker is still open for. */
function isOpen(context: ReminderContext, today: Day, dueOn: CalendarDate) {
  const wanted = toDay(dueOn);
  let walked = 0;
  for (const { due } of openDueDates(context, today)) {
    if (due >= wanted) return due === wanted;
    if (++walked > MAX_DUE_DATES) break;
  }
  return false;
}

/** The first ring of a `due` reminder after an instant, not counting its snooze. */
function dueRingAfter(
  reminder: DueReminder,
  context: ReminderContext,
  today: Day,
  after: number,
): ReminderRing | null {
  const { daysBefore, time, repeatDaily } = reminder;
  const zone = context.timeZone;
  // From the day before: a time a clock change skips can be pushed past midnight.
  const from = toDay(dateInZone(after, zone)) - 1;
  let walked = 0;
  for (const { due, until } of openDueDates(context, today)) {
    const first = due - daysBefore;
    const last = repeatDaily ? until : first;
    // Two days on from `from` is always after `after`, so this takes at most three steps.
    for (let day = Math.max(first, from); day <= last; day += 1) {
      const at = instantInZone(fromDay(day), time, zone);
      if (at.getTime() > after) return { at, dueOn: fromDay(due) };
    }
    if (++walked > MAX_DUE_DATES) break;
  }
  return null;
}

/**
 * Whether a completion has cancelled a `once` reminder: one dated on or after the day it was set,
 * that the server did not have yet when it was set. A tap that satisfies nothing counts too.
 */
function isCancelled(reminder: OnceReminder, completions: readonly ReminderCompletion[]) {
  return completions.some(
    (completion) =>
      !isUse(completion) &&
      completion.completedOn >= reminder.setOn &&
      completion.createdAt.getTime() > reminder.setAt.getTime(),
  );
}

const instantOf = (localAt: string, timeZone: string) =>
  instantInZone(localAt.slice(0, 10), localAt.slice(11), timeZone);

/**
 * The first time a reminder rings after an instant, or null when it has nothing to ring for. A
 * snooze rings besides its other times, while what it was snoozed for stands: its due date, or a
 * `once` reminder that is not cancelled. `now` sets the home's today, which says which due dates
 * are still open.
 *
 * Calling it again from each ring found lists the ones after it, as long as nothing changes.
 */
export function ringAfter(
  reminder: EngineReminder,
  context: ReminderContext,
  after: Date,
  now: Date,
): ReminderRing | null {
  if (context.deleted) return null;
  const threshold = after.getTime();
  const today = toDay(dateInZone(now, context.timeZone));
  let base: ReminderRing | null;
  let snooze: ReminderRing | null = null;
  const { snoozedUntil } = reminder;
  const snoozeAhead = snoozedUntil !== null && snoozedUntil.getTime() > threshold;
  if (reminder.kind === 'due') {
    base = dueRingAfter(reminder, context, today, threshold);
    const { snoozedFor } = reminder;
    // Open now and still when it rings: the next occurrence may take over before then.
    if (
      snoozeAhead &&
      snoozedFor !== null &&
      isOpen(context, today, snoozedFor) &&
      isOpen(context, toDay(dateInZone(snoozedUntil, context.timeZone)), snoozedFor)
    ) {
      snooze = { at: snoozedUntil, dueOn: snoozedFor };
    }
  } else {
    if (isCancelled(reminder, context.completions)) return null;
    const at = instantOf(reminder.localAt, reminder.timeZone);
    base = at.getTime() > threshold ? { at, dueOn: null } : null;
    if (snoozeAhead) snooze = { at: snoozedUntil, dueOn: null };
  }
  if (base === null || snooze === null) return base ?? snooze;
  return snooze.at < base.at ? snooze : base;
}

/**
 * What a reminder waits for after any write it depends on: the first ring still ahead, with a
 * minute of grace, and never one at or before the last it rang. A time already passed is not rung
 * because of a recompute, except `waiting`, the one the scheduler was already waiting for, which
 * is kept while it still stands.
 */
export function nextReminderRing(
  reminder: EngineReminder,
  context: ReminderContext,
  now: Date,
  waiting: Date | null = null,
): ReminderRing | null {
  const fired = reminder.firedAt?.getTime() ?? Number.NEGATIVE_INFINITY;
  const after = Math.max(now.getTime() - REMINDER_GRACE_MS, fired);
  const next = ringAfter(reminder, context, new Date(after), now);
  if (waiting === null) return next;
  const kept = waiting.getTime();
  if (kept > now.getTime() || kept <= fired || (next !== null && next.at.getTime() <= kept)) {
    return next;
  }
  const still = ringAfter(reminder, context, new Date(kept - 1), now);
  return still?.at.getTime() === kept ? still : next;
}

/** A ring as a phone's alarm needs it: also the home's date it falls on, which its words read from. */
export interface AlarmRing extends ReminderRing {
  on: CalendarDate;
  /**
   * Whether a Bounce on the day it falls on counts for its due date, which a phone's notification
   * then silences the rest of. Not before that date's window, nor for a one-off.
   */
  satisfies: boolean;
}

/**
 * The rings a phone sets its alarms for, soonest first: the one the reminder waits for, as
 * `nextReminderRing` finds it, and those after it as long as nothing changes. At most `limit`.
 */
export function upcomingRings(
  reminder: EngineReminder,
  context: ReminderContext,
  now: Date,
  waiting: Date | null,
  limit: number,
): AlarmRing[] {
  const rings: AlarmRing[] = [];
  let ring = nextReminderRing(reminder, context, now, waiting);
  while (ring !== null && rings.length < limit) {
    const on = dateInZone(ring.at, context.timeZone);
    const satisfies =
      ring.dueOn !== null && countsFor(context.tracker, context.completions, on, ring.dueOn);
    rings.push({ ...ring, on, satisfies });
    ring = ringAfter(reminder, context, ring.at, now);
  }
  return rings;
}

/**
 * Whether a ring a phone is about to give at `at` still stands: the reminder, as it is now, rings
 * then. The scheduler may have reached that ring first and spent its snooze; a ring it gave at or
 * after `at` stood then, and stands until the tracker is done, or a one-off is set again.
 */
export function ringStands(
  reminder: EngineReminder,
  context: ReminderContext,
  at: Date,
  now: Date,
): boolean {
  if (context.deleted) return false;
  // A due reminder waits while its tracker has no due dates, whatever it rang before.
  if (reminder.kind === 'due' && !hasDueDates(context.tracker)) return false;
  const time = at.getTime();
  if (ringAfter(reminder, context, new Date(time - 1), now)?.at.getTime() === time) return true;
  const { firedAt } = reminder;
  if (firedAt === null || firedAt.getTime() < time) return false;
  if (reminder.kind === 'once') {
    // Set again since it rang: that ring was for the time it had then.
    if (firedAt < reminder.setAt || isCancelled(reminder, context.completions)) return false;
  }
  return !context.completions.some(
    (completion) => !isUse(completion) && completion.createdAt.getTime() >= time,
  );
}

/**
 * Whether a one-off as it is set now gave the ring at `ringAt`, which a Snooze from its
 * notification put off: not one set again since. One set for the minute it was set in rings just
 * after, within the grace.
 */
export function onceRangAt(
  reminder: Pick<OnceReminder, 'localAt' | 'timeZone' | 'setAt'>,
  ringAt: Date,
): boolean {
  const since = reminder.setAt.getTime() - ringAt.getTime();
  if (since <= 0) return true;
  return (
    since <= REMINDER_GRACE_MS &&
    instantOf(reminder.localAt, reminder.timeZone).getTime() === ringAt.getTime()
  );
}

/**
 * A reminder the scheduler has reached at `now`, rung or not (too late, or no longer standing):
 * a snooze that has come is spent, and it waits for the next ring. One that rang waits for a ring
 * after `now`, so whatever came due in between is skipped rather than rung one after another.
 */
export function moveOn(
  reminder: EngineReminder,
  context: ReminderContext,
  now: Date,
  rang: boolean,
): { reminder: EngineReminder; next: ReminderRing | null } {
  const moved: EngineReminder = { ...reminder };
  if (rang) moved.firedAt = now;
  if (moved.snoozedUntil !== null && moved.snoozedUntil <= now) {
    moved.snoozedUntil = null;
    if (moved.kind === 'due') moved.snoozedFor = null;
  }
  return { reminder: moved, next: nextReminderRing(moved, context, now) };
}
