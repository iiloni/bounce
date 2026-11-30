import {
  type CalendarDate,
  type Day,
  dateParts,
  dayNumber,
  daysInMonth,
  dayWeekday,
  fromDay,
  toDay,
} from './dates';
import type { FixedCalendarSchedule } from './schedule';

/**
 * The dates of a calendar rule. A rule is cut into periods of `interval` days, weeks, months
 * or years, numbered from the one `anchor` is in, so the dates near any day are found without
 * walking there from the anchor.
 */
export interface Rule {
  startsOn: Day;
  earlyDays: number | null;
  lateDays: number | null;
  /** The number of the period a day is in. */
  periodOf(day: Day): number;
  /** The rule's dates in a period, earliest first. There is always at least one. */
  datesIn(period: number): Day[];
}

type MonthlySchedule = Extract<FixedCalendarSchedule, { frequency: 'monthly' }>;

const ascending = (a: number, b: number) => a - b;

/** The days a monthly rule names in a month, earliest first. */
function monthlyDates(schedule: MonthlySchedule): (year: number, month: number) => Day[] {
  if ('monthDays' in schedule) {
    const monthDays = [...schedule.monthDays].sort(ascending);
    return (year, month) => {
      const last = daysInMonth(year, month);
      const beforeFirst = dayNumber(year, month, 1) - 1;
      // Those past the month's end all fall on its last day, which is one occurrence.
      const days = monthDays.filter((day) => day < last);
      if (days.length < monthDays.length) days.push(last);
      return days.map((day) => beforeFirst + day);
    };
  }
  const { ordinal, weekday } = schedule.weekdayOfMonth;
  return (year, month) => {
    if (ordinal === -1) {
      const end = dayNumber(year, month, daysInMonth(year, month));
      return [end - ((dayWeekday(end) - weekday + 7) % 7)];
    }
    const first = dayNumber(year, month, 1);
    return [first + ((weekday - dayWeekday(first) + 7) % 7) + (ordinal - 1) * 7];
  };
}

/** Weeks start on Sunday and are numbered from the one 1970-01-04 starts. */
const weekOf = (day: Day) => Math.floor((day - 3) / 7);

function periods(schedule: FixedCalendarSchedule): Pick<Rule, 'periodOf' | 'datesIn'> {
  const { interval } = schedule;
  const anchor = toDay(schedule.anchor);
  switch (schedule.frequency) {
    case 'daily':
      return {
        periodOf: (day) => Math.floor((day - anchor) / interval),
        datesIn: (period) => [anchor + period * interval],
      };
    case 'weekly': {
      const weekdays = [...schedule.weekdays].sort(ascending);
      const first = weekOf(anchor);
      return {
        periodOf: (day) => Math.floor((weekOf(day) - first) / interval),
        datesIn: (period) => {
          const sunday = (first + period * interval) * 7 + 3;
          return weekdays.map((weekday) => sunday + weekday);
        },
      };
    }
    case 'monthly': {
      const monthOf = (day: Day) => {
        const { year, month } = dateParts(day);
        return year * 12 + month - 1;
      };
      const first = monthOf(anchor);
      const datesOf = monthlyDates(schedule);
      return {
        periodOf: (day) => Math.floor((monthOf(day) - first) / interval),
        datesIn: (period) => {
          const index = first + period * interval;
          const year = Math.floor(index / 12);
          return datesOf(year, index - year * 12 + 1);
        },
      };
    }
    case 'yearly': {
      const { year: first, month, dayOfMonth } = dateParts(anchor);
      return {
        periodOf: (day) => Math.floor((dateParts(day).year - first) / interval),
        datesIn: (period) => {
          const year = first + period * interval;
          return [dayNumber(year, month, Math.min(dayOfMonth, daysInMonth(year, month)))];
        },
      };
    }
  }
}

export function compileRule(schedule: FixedCalendarSchedule): Rule {
  return {
    startsOn: toDay(schedule.startsOn),
    earlyDays: schedule.earlyDays,
    lateDays: schedule.lateDays,
    ...periods(schedule),
  };
}

/** The rule's last date on or before a day, tracked or not. */
export function ruleAtOrBefore(rule: Rule, day: Day): Day {
  const period = rule.periodOf(day);
  // Only the first of the period's dates can still be ahead, so one step back is enough.
  return rule.datesIn(period).findLast((date) => date <= day) ?? rule.datesIn(period - 1).at(-1)!;
}

/** The rule's first date after a day, tracked or not. */
export function ruleAfter(rule: Rule, day: Day): Day {
  const period = rule.periodOf(day);
  return rule.datesIn(period).find((date) => date > day) ?? rule.datesIn(period + 1)[0]!;
}

/** The first occurrence that is tracked. */
export function firstTracked(rule: Rule): Day {
  return ruleAfter(rule, rule.startsOn - 1);
}

/** The last occurrence on or before a date, or null when none is tracked by then. */
export function occurrenceAtOrBefore(
  schedule: FixedCalendarSchedule,
  date: CalendarDate,
): CalendarDate | null {
  const rule = compileRule(schedule);
  const found = ruleAtOrBefore(rule, toDay(date));
  return found < rule.startsOn ? null : fromDay(found);
}

/** The first occurrence after a date. A rule never runs out. */
export function occurrenceAfter(schedule: FixedCalendarSchedule, date: CalendarDate): CalendarDate {
  const rule = compileRule(schedule);
  return fromDay(ruleAfter(rule, Math.max(toDay(date), rule.startsOn - 1)));
}

/** The occurrences from one date to another, both included, earliest first. */
export function occurrencesBetween(
  schedule: FixedCalendarSchedule,
  from: CalendarDate,
  to: CalendarDate,
): CalendarDate[] {
  const rule = compileRule(schedule);
  const last = toDay(to);
  const found: CalendarDate[] = [];
  let day = ruleAfter(rule, Math.max(toDay(from), rule.startsOn) - 1);
  for (; day <= last; day = ruleAfter(rule, day)) found.push(fromDay(day));
  return found;
}
