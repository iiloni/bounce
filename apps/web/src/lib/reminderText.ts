import {
  addDays,
  type CalendarDate,
  type Completion,
  DEFAULT_REMINDER_TIMES,
  dateInZone,
  daysBetween,
  type EngineReminder,
  instantInZone,
  nextReminderRing,
  type Reminder,
  type ReminderRing,
  type ReminderTimes,
  reminderTimesSchema,
  type Tracker,
  timeInZone,
  weekdayOf,
} from '@bounce/shared';
import { formatTime, formatTimeOfDay } from './clock';
import { shortDate, WEEKDAYS_SHORT } from './trackerText';

/**
 * What the app shows of reminders (ADR 0007): when one rings next, as the engine works it out
 * for the server, and the words for it. Every time is the home's, as Pulse shows them.
 */

/** A reminder as the engine reads it. */
export function engineReminder(row: Reminder): EngineReminder {
  const timing = {
    snoozedUntil: row.snoozedUntil ? new Date(row.snoozedUntil) : null,
    firedAt: row.firedAt ? new Date(row.firedAt) : null,
  };
  if (row.kind === 'due') {
    const { daysBefore, time, repeatDaily, snoozedFor } = row;
    return { kind: 'due', daysBefore, time, repeatDaily, snoozedFor, ...timing };
  }
  const { localAt, timeZone, setOn, setAt } = row;
  return { kind: 'once', localAt, timeZone, setOn, setAt: new Date(setAt), ...timing };
}

/**
 * When a reminder rings next, or null when nothing is left for it to ring for: a one-off that
 * has rung or was cancelled by a completion, or a `due` one on a tracker with no due date.
 */
export function reminderRing(
  reminder: EngineReminder,
  tracker: Tracker,
  completions: readonly Completion[],
  zone: string,
  now: Date,
): ReminderRing | null {
  try {
    return nextReminderRing(
      reminder,
      {
        tracker,
        deleted: tracker.deletedAt !== null,
        completions: completions.map((row) => ({ ...row, createdAt: new Date(row.createdAt) })),
        timeZone: zone,
      },
      now,
    );
  } catch {
    // A zone this device does not know: what it would show is left out rather than the page.
    return null;
  }
}

/** A date near today by its name: "Today", "Tomorrow", "Tue", or "Dec 12". */
export function dayText(on: CalendarDate, today: CalendarDate): string {
  const days = daysBetween(today, on);
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days === -1) return 'Yesterday';
  if (days > 1 && days < 7) return WEEKDAYS_SHORT[weekdayOf(on)] ?? '';
  return shortDate(on, today);
}

/** An instant as the home's clock shows it, near dates by their names: "Tue 5:00 PM". */
export function ringText(at: Date, zone: string, today: CalendarDate): string {
  const on = dateInZone(at, zone);
  const day = dayText(on, today);
  // "Dec 12, 5:00 PM", but "Tue 5:00 PM".
  const far = Math.abs(daysBetween(today, on)) >= 7;
  return `${day}${far ? ',' : ''} ${formatTime(at, zone)}`;
}

/** "On the due date", "1 day before", "3 days before". */
export function daysBeforeText(daysBefore: number): string {
  if (daysBefore === 0) return 'On the due date';
  return `${daysBefore} ${daysBefore === 1 ? 'day' : 'days'} before`;
}

/** A `due` reminder in words: "3 days before, 8:00 AM, every day until done". */
export function dueReminderText({
  daysBefore,
  time,
  repeatDaily,
}: {
  daysBefore: number;
  time: string;
  repeatDaily: boolean;
}): string {
  const words = `${daysBeforeText(daysBefore)}, ${formatTimeOfDay(time)}`;
  return repeatDaily ? `${words}, every day until done` : words;
}

/** A one-off's date and time on the home's clock, which it may have been set outside of. */
export function onceInZone(
  row: { localAt: string; timeZone: string },
  zone: string,
): { date: CalendarDate; time: string } {
  const date = row.localAt.slice(0, 10);
  const time = row.localAt.slice(11, 16);
  if (row.timeZone === zone) return { date, time };
  try {
    const at = instantInZone(date, time, row.timeZone);
    return { date: dateInZone(at, zone), time: timeInZone(at, zone) };
  } catch {
    return { date, time };
  }
}

/** The quick choices for a reminder's time, in order through the day. */
export const QUICK_TIMES = [
  { key: 'morning', label: 'Morning' },
  { key: 'afternoon', label: 'Afternoon' },
  { key: 'evening', label: 'Evening' },
] as const satisfies ReadonlyArray<{ key: keyof ReminderTimes; label: string }>;

/** The user's quick times, or the defaults where theirs are not ones this device reads. */
export function quickTimes(stored: unknown): ReminderTimes {
  const parsed = reminderTimesSchema.safeParse(stored);
  return parsed.success ? parsed.data : DEFAULT_REMINDER_TIMES;
}

/**
 * What a new one-off starts as: the first quick time still ahead today, or tomorrow morning.
 * `nowTime` is the home's clock (`HH:MM`).
 */
export function defaultOnceStart(
  today: CalendarDate,
  nowTime: string,
  times: ReminderTimes,
): { date: CalendarDate; time: string } {
  // Nothing makes Morning come before Evening in a user's settings.
  const later = Object.values(times)
    .sort()
    .find((time) => time > nowTime);
  return later
    ? { date: today, time: later }
    : { date: addDays(today, 1), time: [...Object.values(times)].sort()[0] ?? times.morning };
}

/** How long Snooze lasts, from the user's setting, in words: "30 min" or "1 hr". */
export function snoozeText(minutes: number): string {
  return minutes % 60 === 0 ? `${minutes / 60} hr` : `${minutes} min`;
}

/** Why a `due` reminder waits: its tracker has no due date to ring before. */
export function pausedText(tracker: { scheduleType: string }) {
  return tracker.scheduleType === 'usage'
    ? 'Paused while it counts uses'
    : 'Paused while it has no schedule';
}
