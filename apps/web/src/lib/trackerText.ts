import {
  type CalendarDate,
  daysBetween,
  type Energy,
  type Escalation,
  type FixedCalendarSchedule,
  type Priority,
  type TrackerSchedule,
  type TrackerState,
} from '@bounce/shared';

/**
 * How a tracker reads: its status, its schedule and its dates, in the plain words of the spec
 * (`docs/spec.md`, "Rows"). Dates are calendar dates, apart from any zone, so they are
 * formatted in UTC.
 */

const utc = (date: CalendarDate) => new Date(`${date}T00:00:00Z`);

const monthDay = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});
const monthDayYear = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
});
const longDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeZone: 'UTC' });
const weekdayShort = new Intl.DateTimeFormat(undefined, { weekday: 'short', timeZone: 'UTC' });
const weekdayLong = new Intl.DateTimeFormat(undefined, { weekday: 'long', timeZone: 'UTC' });
const monthLong = new Intl.DateTimeFormat(undefined, { month: 'long', timeZone: 'UTC' });

/** "Nov 8", with the year when it is not this one's. */
export function shortDate(date: CalendarDate, today: CalendarDate) {
  return (date.slice(0, 4) === today.slice(0, 4) ? monthDay : monthDayYear).format(utc(date));
}

/** "Sunday, November 8, 2026", for a screen reader or a tooltip. */
export function fullDate(date: CalendarDate) {
  return longDate.format(utc(date));
}

const relativeDays = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
const relativeSpan = new Intl.RelativeTimeFormat(undefined, { numeric: 'always' });

/**
 * How far a date is from today, as a person says it: "Today", "Tomorrow", "In 5 days",
 * "3 weeks ago", "In 2 months". Days up to a fortnight, then weeks, months and years.
 */
export function relativeDate(date: CalendarDate, today: CalendarDate) {
  const days = daysBetween(today, date);
  const size = Math.abs(days);
  const text =
    size < 14
      ? relativeDays.format(days, 'day')
      : size < 60
        ? relativeSpan.format(Math.round(days / 7), 'week')
        : size < 548
          ? relativeSpan.format(Math.round(days / 30.44), 'month')
          : relativeSpan.format(Math.round(days / 365.25), 'year');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// 2023-01-01 was a Sunday.
const sunday = (weekday: number) => utc(`2023-01-0${1 + weekday}`);
/** Weekday names from Sunday (0), short ("Tue") and long ("Tuesday"). */
export const WEEKDAYS_SHORT = Array.from({ length: 7 }, (_, day) =>
  weekdayShort.format(sunday(day)),
);
export const WEEKDAYS_LONG = Array.from({ length: 7 }, (_, day) => weekdayLong.format(sunday(day)));
/** Month names from January (1). */
export const MONTHS = Array.from({ length: 12 }, (_, month) =>
  monthLong.format(utc(`2023-${String(month + 1).padStart(2, '0')}-01`)),
);

const monthShort = new Intl.DateTimeFormat(undefined, { month: 'short', timeZone: 'UTC' });
/** Short month names from January (1): "Jan". */
export const MONTHS_SHORT = Array.from({ length: 12 }, (_, month) =>
  monthShort.format(utc(`2023-${String(month + 1).padStart(2, '0')}-01`)),
);

/** 1st, 2nd, 3rd, 11th, 22nd. */
export function ordinal(value: number) {
  const tens = value % 100;
  const suffix =
    tens >= 11 && tens <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[value % 10] ?? 'th');
  return `${value}${suffix}`;
}

export const ORDINAL_NAMES = { 1: 'first', 2: 'second', 3: 'third', 4: 'fourth', [-1]: 'last' };

/** "a, b and c". */
function list(items: string[]) {
  return items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

function every(count: number, unit: string) {
  return count === 1 ? `Every ${unit}` : `Every ${count} ${unit}s`;
}

function calendarText(schedule: FixedCalendarSchedule) {
  switch (schedule.frequency) {
    case 'daily':
      return every(schedule.interval, 'day');
    case 'weekly': {
      const days = [...schedule.weekdays].sort((a, b) => a - b);
      return `${every(schedule.interval, 'week')} on ${list(days.map((day) => WEEKDAYS_SHORT[day]!))}`;
    }
    case 'monthly': {
      const on =
        'monthDays' in schedule
          ? `the ${list([...schedule.monthDays].sort((a, b) => a - b).map(ordinal))}`
          : `the ${ORDINAL_NAMES[schedule.weekdayOfMonth.ordinal]} ${WEEKDAYS_LONG[schedule.weekdayOfMonth.weekday]}`;
      return `${every(schedule.interval, 'month')} on ${on}`;
    }
    case 'yearly':
      return `${every(schedule.interval, 'year')} on ${monthDay.format(utc(schedule.anchor))}`;
  }
}

/** "Every 14 days", "Every week on Tue and Fri", "Every month on the last Friday", "Every 5 uses". */
export function scheduleText(tracker: TrackerSchedule) {
  switch (tracker.scheduleType) {
    case 'relative':
      return every(tracker.schedule.every, tracker.schedule.unit);
    case 'fixed_calendar':
      return calendarText(tracker.schedule);
    case 'none':
      return SCHEDULE_TYPE_TEXT.none.name;
    case 'usage':
      return every(tracker.schedule.every, 'use');
  }
}

/** Whether doing it late moves the next one, in a sentence for under the schedule. */
export const SCHEDULE_TYPE_TEXT = {
  relative: {
    name: 'Bounce timer',
    explained: 'Resets from when you finish, so doing it late moves the next one.',
  },
  fixed_calendar: {
    name: 'Fixed calendar',
    explained: 'Anchored to the calendar, so doing it late does not move the next one.',
  },
  none: {
    name: 'No schedule',
    explained: 'Just log when it’s done, with no due date.',
  },
  usage: {
    name: 'Usage counter',
    explained: 'Counts each use, and is due again after so many.',
  },
} as const;

/** "1 use", "3 uses". */
export const usesText = (count: number) => (count === 1 ? '1 use' : `${count} uses`);

/**
 * The status a usage tracker leads with, by its count rather than days: "3 uses left", "Due now",
 * "2 uses over". Null for any other tracker, or one with nothing logged.
 */
export function usageStatus({
  status,
  usage,
}: Pick<TrackerState, 'status' | 'usage'>): string | null {
  if (usage === null) return null;
  const left = usage.every - usage.uses;
  switch (status) {
    case 'fresh':
    case 'comingUp':
      return `${usesText(left)} left`;
    case 'dueToday':
      return 'Due now';
    case 'overdue':
      return `${usesText(-left)} over`;
    default:
      return null;
  }
}

/** `usageStatus` for a screen reader, which also hears the phase. */
export function usagePhrase({
  status,
  usage,
}: Pick<TrackerState, 'status' | 'usage'>): string | null {
  if (usage === null) return null;
  const used = `${usage.uses} of ${usesText(usage.every)}`;
  switch (status) {
    case 'fresh':
      return `Fresh, ${used}`;
    case 'comingUp':
      return `Coming up, ${used}`;
    case 'dueToday':
      return `Due now, ${used}`;
    case 'overdue':
      return `${usesText(usage.uses - usage.every)} past due, ${used}`;
    default:
      return null;
  }
}

/** A usage tracker's count against its target, "3 / 5 uses", while anything is logged. */
export function usageCountText({ usage, status }: Pick<TrackerState, 'usage' | 'status'>) {
  if (usage === null || status === 'neverLogged') return null;
  return `${usage.uses} / ${usesText(usage.every)}`;
}

/**
 * How long ago a tracker with no schedule was done, the status it leads with: "Done today",
 * "Done yesterday", "5d ago". It is never due, so nothing about it is late.
 */
export function elapsedStatus(elapsedDays: number | null) {
  if (elapsedDays === null) return 'Not logged yet';
  if (elapsedDays === 0) return 'Done today';
  if (elapsedDays === 1) return 'Done yesterday';
  return `${elapsedDays}d ago`;
}

/** `elapsedStatus` in full words, for a screen reader. */
export function elapsedPhrase(elapsedDays: number | null) {
  if (elapsedDays === null || elapsedDays < 2) return elapsedStatus(elapsedDays);
  return `Done ${elapsedDays} days ago`;
}

/** The bold status a tracker leads with: "In 19d", "3d overdue", "Missed Dec 1", "2 uses left". */
export function statusText(
  {
    status,
    daysUntilDue,
    missedOn,
    elapsedDays,
    usage = null,
  }: Pick<TrackerState, 'status' | 'daysUntilDue' | 'missedOn' | 'elapsedDays'> &
    Partial<Pick<TrackerState, 'usage'>>,
  today: CalendarDate,
) {
  const counted = usageStatus({ status, usage });
  if (counted !== null) return counted;
  switch (status) {
    case 'fresh':
      return `In ${daysUntilDue}d`;
    case 'comingUp':
      return `Due in ${daysUntilDue}d`;
    case 'dueToday':
      return 'Due today';
    case 'overdue':
      return `${-(daysUntilDue ?? 0)}d overdue`;
    case 'missed':
      return missedOn ? `Missed ${shortDate(missedOn, today)}` : 'Missed';
    case 'neverLogged':
      return 'Not logged yet';
    case 'unscheduled':
      return elapsedStatus(elapsedDays);
  }
}

/**
 * The line under the status. Elapsed time and the interval with the last date for a relative
 * tracker (`17d / 14d · Last Nov 12`); the rule and the next date for a calendar one; the last
 * date for one with no schedule (`No schedule · Last Nov 12`); the count and the date it started
 * from for a usage one (`3 / 5 uses · Since Nov 12`).
 */
export function timingText(tracker: TrackerSchedule, state: TrackerState, today: CalendarDate) {
  const last = state.lastCompletedOn && `Last ${shortDate(state.lastCompletedOn, today)}`;
  if (tracker.scheduleType === 'usage') {
    const since = state.lastCompletedOn && `Since ${shortDate(state.lastCompletedOn, today)}`;
    return [usageCountText(state) ?? scheduleText(tracker), since].filter(Boolean).join(' · ');
  }
  if (tracker.scheduleType === 'none') {
    return [scheduleText(tracker), last].filter(Boolean).join(' · ');
  }
  if (tracker.scheduleType === 'relative') {
    if (state.elapsedDays === null || state.intervalDays === null) {
      return [scheduleText(tracker), last].filter(Boolean).join(' · ');
    }
    return [`${state.elapsedDays}d / ${state.intervalDays}d`, last].filter(Boolean).join(' · ');
  }
  const next = state.dueOn ?? state.occurrence;
  return [scheduleText(tracker), next && `Next ${shortDate(next, today)}`]
    .filter(Boolean)
    .join(' · ');
}

/** "Missed Dec 1" for the line below the status, unless the status says it already. */
export function missedText(
  { status, missedOn }: Pick<TrackerState, 'status' | 'missedOn'>,
  today: CalendarDate,
) {
  return missedOn && status !== 'missed' ? `Missed ${shortDate(missedOn, today)}` : null;
}

/** "15 min", "1 h", "1 h 30 min". */
export function durationText(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} min`;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

export const ENERGY_NAMES: Record<Energy, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
};

export const PRIORITY_NAMES: Record<Priority, string> = {
  low: 'Low',
  normal: 'Normal',
  high: 'High',
};

/** Escalation is never called priority (spec, "The row indicator"). */
export const ESCALATION_NAMES: Record<Escalation, string> = {
  gentle: 'Gentle',
  standard: 'Standard',
  steep: 'Steep',
};

const days = (count: number) => (count === 1 ? '1 day' : `${count} days`);

/**
 * How a completion stood to its target, described rather than judged: "3 days after due", "On
 * due date", "2 days before due". Null without a target.
 */
export function driftText(drift: number | null) {
  if (drift === null) return null;
  if (drift === 0) return 'On due date';
  return drift > 0 ? `${days(drift)} after due` : `${days(-drift)} before due`;
}
