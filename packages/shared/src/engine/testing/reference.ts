import type { CalendarDate } from '../dates';
import type { FixedCalendarSchedule, RelativeSchedule } from '../schedule';
import type { CompletedTarget } from '../windows';

/**
 * The rules of ADRs 0004 to 0006 written the slow, literal way, for the engine to be compared
 * with. It shares no code with the engine: dates are text, and it finds an occurrence by
 * asking each day in turn whether it is one.
 */

const at = (date: CalendarDate) => new Date(`${date}T00:00:00Z`);

export function plus(date: CalendarDate, days: number): CalendarDate {
  const moved = at(date);
  moved.setUTCDate(moved.getUTCDate() + days);
  return moved.toISOString().slice(0, 10);
}

export function between(from: CalendarDate, to: CalendarDate): number {
  return Math.round((at(to).getTime() - at(from).getTime()) / 86_400_000);
}

const max = (...dates: CalendarDate[]) => dates.reduce((a, b) => (a > b ? a : b));
const min = (...dates: CalendarDate[]) => dates.reduce((a, b) => (a < b ? a : b));

const isLastOfMonth = (date: CalendarDate) => plus(date, 1).endsWith('-01');
const monthIndex = (date: CalendarDate) =>
  Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;
const dayOfMonth = (date: CalendarDate) => Number(date.slice(8));
const weekday = (date: CalendarDate) => at(date).getUTCDay();
const sundayOf = (date: CalendarDate) => plus(date, -weekday(date));
const divides = (interval: number, difference: number) => difference % interval === 0;

/** Whether a date is one of the rule's, tracked or not. */
export function isRuleDate(rule: FixedCalendarSchedule, date: CalendarDate): boolean {
  const { interval, anchor } = rule;
  switch (rule.frequency) {
    case 'daily':
      return divides(interval, between(anchor, date));
    case 'weekly':
      return (
        rule.weekdays.includes(weekday(date)) &&
        divides(interval * 7, between(sundayOf(anchor), sundayOf(date)))
      );
    case 'monthly': {
      if (!divides(interval, monthIndex(date) - monthIndex(anchor))) return false;
      if ('monthDays' in rule) {
        return rule.monthDays.some(
          (day) => day === dayOfMonth(date) || (day > dayOfMonth(date) && isLastOfMonth(date)),
        );
      }
      const { ordinal, weekday: wanted } = rule.weekdayOfMonth;
      if (weekday(date) !== wanted) return false;
      if (ordinal === -1) return plus(date, 7).slice(0, 7) !== date.slice(0, 7);
      return Math.ceil(dayOfMonth(date) / 7) === ordinal;
    }
    case 'yearly':
      return (
        divides(interval, Number(date.slice(0, 4)) - Number(anchor.slice(0, 4))) &&
        date.slice(5, 7) === anchor.slice(5, 7) &&
        (date.slice(8) === anchor.slice(8) ||
          (date.slice(8) < anchor.slice(8) && isLastOfMonth(date)))
      );
  }
}

/** The rule's dates from one day to another, asking every day. */
export function ruleDates(rule: FixedCalendarSchedule, from: CalendarDate, to: CalendarDate) {
  const dates: CalendarDate[] = [];
  for (let date = from; date <= to; date = plus(date, 1)) {
    if (isRuleDate(rule, date)) dates.push(date);
  }
  return dates;
}

export function firstRuleDateFrom(rule: FixedCalendarSchedule, from: CalendarDate) {
  let date = from;
  while (!isRuleDate(rule, date)) date = plus(date, 1);
  return date;
}

export function lastRuleDateBefore(rule: FixedCalendarSchedule, before: CalendarDate) {
  let date = plus(before, -1);
  while (!isRuleDate(rule, date)) date = plus(date, -1);
  return date;
}

export interface ReferenceActive {
  due: CalendarDate;
  opensOn: CalendarDate;
  closesOn: CalendarDate;
  nextOpensOn: CalendarDate;
  missedOn: CalendarDate | null;
  /** Every occurrence passed over without being done. */
  misses: CalendarDate[];
}

/** ADR 0005, occurrence by occurrence from the first tracked one. */
export function active(
  rule: FixedCalendarSchedule,
  completions: readonly CompletedTarget[],
  on: CalendarDate,
): ReferenceActive {
  const naming = (date: CalendarDate) => completions.filter(({ dueOn }) => dueOn === date);
  const satisfied = (date: CalendarDate) => naming(date).length > 0;
  const lateWindowEnds = (D: CalendarDate, N: CalendarDate) => {
    const dayBeforeNext = plus(N, -1);
    return rule.lateDays === null ? dayBeforeNext : min(dayBeforeNext, plus(D, rule.lateDays));
  };
  const earlyWindowOpens = (P: CalendarDate | null, D: CalendarDate) => {
    if (P === null) {
      const set = rule.earlyDays === null ? rule.startsOn : plus(D, -rule.earlyDays);
      return max(set, rule.startsOn);
    }
    if (rule.earlyDays === null) {
      if (!satisfied(P)) return D;
      const M = max(P, ...naming(P).map(({ completedOn }) => completedOn));
      return min(D, plus(M, Math.ceil(between(M, D) / 2)));
    }
    const set = plus(D, -rule.earlyDays);
    return satisfied(P) ? set : max(set, plus(lateWindowEnds(P, D), 1));
  };

  const misses: CalendarDate[] = [];
  let P: CalendarDate | null = null;
  let D = firstRuleDateFrom(rule, rule.startsOn);
  for (;;) {
    const N = firstRuleDateFrom(rule, plus(D, 1));
    if (!satisfied(D)) {
      const nextOpensOn = earlyWindowOpens(D, N);
      if (on < nextOpensOn) {
        const closesOn = lateWindowEnds(D, N);
        let missedOn: CalendarDate | null = null;
        if (on > closesOn) missedOn = D;
        else if (P !== null && !satisfied(P)) missedOn = P;
        return { due: D, opensOn: earlyWindowOpens(P, D), closesOn, nextOpensOn, missedOn, misses };
      }
      misses.push(D);
    }
    P = D;
    D = N;
  }
}

/** What a tap dated `on` is for: ADR 0005's table, with earlier completions only. */
export function tap(
  rule: FixedCalendarSchedule,
  completions: readonly CompletedTarget[],
  on: CalendarDate,
): { dueOn: CalendarDate | null; outsideWindow: boolean } {
  if (on < rule.startsOn) return { dueOn: null, outsideWindow: false };
  const earlier = completions.filter(({ completedOn }) => completedOn < on);
  const { due, opensOn, closesOn } = active(rule, earlier, on);
  if (on < opensOn) return { dueOn: null, outsideWindow: true };
  return { dueOn: due, outsideWindow: on > closesOn };
}

export function relativeDue({ every, unit }: RelativeSchedule, from: CalendarDate): CalendarDate {
  if (unit === 'day') return plus(from, every);
  if (unit === 'week') return plus(from, every * 7);
  const month = monthIndex(from) + every;
  const prefix = `${Math.floor(month / 12)}-${String((month % 12) + 1).padStart(2, '0')}`;
  // The day itself, or the last day the month has.
  let date = `${prefix}-01`;
  while (dayOfMonth(date) < dayOfMonth(from) && !isLastOfMonth(date)) date = plus(date, 1);
  return date;
}
