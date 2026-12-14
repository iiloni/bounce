import { type CalendarDate, type Day, fromDay, toDay } from './dates';
import { compileRule, firstTracked, type Rule, ruleAfter, ruleAtOrBefore } from './occurrences';
import type { FixedCalendarSchedule } from './schedule';
import type { CompletionKind } from './usage';

/** Which occurrence of a calendar rule is active, and when its windows open (ADR 0005). */

/** What a completion says about the schedule: when it was done and what for. */
export interface CompletedTarget {
  completedOn: CalendarDate;
  dueOn: CalendarDate | null;
  /** A use never has a target, so nothing here counts it. Missing is `complete`. */
  kind?: CompletionKind;
}

/** `P`, `D` and `N` around the active occurrence, and the dates its windows turn on. */
export interface ActiveOccurrence {
  /** The tracked occurrence before it. Null for the first. */
  previous: Day | null;
  previousSatisfied: boolean;
  due: Day;
  /** The first date a tap satisfies it. */
  opensOn: Day;
  /** The last date of its late window. */
  closesOn: Day;
  /** When the next occurrence takes over if it is still not done. */
  nextOpensOn: Day;
}

/** The last day of an occurrence's late window, given the occurrence after it. */
function closesOn(rule: Rule, due: Day, next: Day): Day {
  return rule.lateDays === null ? next - 1 : Math.min(next - 1, due + rule.lateDays);
}

/** The day an occurrence opens when the one before it was not done. */
function opensAfterMiss(rule: Rule, previous: Day, due: Day): Day {
  if (rule.earlyDays === null) return due;
  return Math.max(due - rule.earlyDays, closesOn(rule, previous, due) + 1);
}

/** The day an occurrence opens when the one before it was done, last on `doneOn`. */
function opensAfterDone(rule: Rule, previous: Day, doneOn: Day, due: Day): Day {
  if (rule.earlyDays !== null) return due - rule.earlyDays;
  const from = Math.max(previous, doneOn);
  return Math.min(due, from + Math.ceil((due - from) / 2));
}

/** The day the occurrence after `due` takes over from it if `due` is still not done. */
export function takesOverOn(rule: Rule, due: Day): Day {
  return opensAfterMiss(rule, due, ruleAfter(rule, due));
}

/** The first tracked occurrence that, done or not, has not been passed over by a day. */
function firstNotPassedOver(rule: Rule, day: Day): Day {
  const first = firstTracked(rule);
  let due = Math.max(first, ruleAtOrBefore(rule, day));
  // A set early window can have opened the ones ahead already.
  for (let next = ruleAfter(rule, due); opensAfterMiss(rule, due, next) <= day; ) {
    due = next;
    next = ruleAfter(rule, due);
  }
  return due;
}

/** The latest day each occurrence from `since` on was done, by occurrence. */
function doneDays(completions: Iterable<CompletedTarget>, since: Day): Map<Day, Day> {
  const oldest = fromDay(since);
  const done = new Map<Day, Day>();
  for (const { dueOn, completedOn } of completions) {
    if (dueOn === null || dueOn < oldest) continue;
    const occurrence = toDay(dueOn);
    const day = toDay(completedOn);
    const latest = done.get(occurrence);
    if (latest === undefined || day > latest) done.set(occurrence, day);
  }
  return done;
}

/** The earliest occurrence that is neither done nor passed over on a day. */
export function activeOccurrence(
  rule: Rule,
  completions: Iterable<CompletedTarget>,
  day: Day,
): ActiveOccurrence {
  let due = firstNotPassedOver(rule, day);
  const before = ruleAtOrBefore(rule, due - 1);
  let previous = before < rule.startsOn ? null : before;
  const done = doneDays(completions, before);
  while (done.has(due)) {
    previous = due;
    due = ruleAfter(rule, due);
  }

  const next = ruleAfter(rule, due);
  const previousDone = previous === null ? undefined : done.get(previous);
  let opensOn: Day;
  if (previous === null) {
    // Nothing before `startsOn` counts, however early the window was set to open.
    opensOn =
      rule.earlyDays === null ? rule.startsOn : Math.max(rule.startsOn, due - rule.earlyDays);
  } else if (previousDone === undefined) {
    opensOn = opensAfterMiss(rule, previous, due);
  } else {
    opensOn = opensAfterDone(rule, previous, previousDone, due);
  }
  return {
    previous,
    previousSatisfied: previousDone !== undefined,
    due,
    opensOn,
    closesOn: closesOn(rule, due, next),
    nextOpensOn: takesOverOn(rule, due),
  };
}

/**
 * The occurrences that were passed over without being done, earliest first. One whose late
 * window has closed is not a miss until the next one takes over.
 */
export function missedOccurrences(
  schedule: FixedCalendarSchedule,
  completions: Iterable<CompletedTarget>,
  today: CalendarDate,
): CalendarDate[] {
  const rule = compileRule(schedule);
  const satisfied = new Set<CalendarDate | null>();
  for (const { dueOn } of completions) satisfied.add(dueOn);
  const end = firstNotPassedOver(rule, toDay(today));
  const missed: CalendarDate[] = [];
  for (let day = firstTracked(rule); day < end; day = ruleAfter(rule, day)) {
    const date = fromDay(day);
    if (!satisfied.has(date)) missed.push(date);
  }
  return missed;
}
