import {
  DEFAULT_LEAD_FRACTION,
  DEFAULT_LEAD_MAX_DAYS,
  ESCALATION_K,
  FRESH_LEAD_DROP,
  FRESHNESS_AT_DUE,
} from './constants';
import { addMonthsToDay, type CalendarDate, type Day, fromDay, toDay } from './dates';
import { compileRule, firstTracked, ruleAtOrBefore } from './occurrences';
import type { EngineTracker, RelativeSchedule, TrackerSchedule } from './schedule';
import { isUse, type UsageEntry, usageCount } from './usage';
import { activeOccurrence, type CompletedTarget } from './windows';

/** The section of Pulse a tracker is in. */
export type Phase = 'fresh' | 'comingUp' | 'needsBounce';

/** What a row says, and the marker it wears. */
export type TrackerStatus =
  | 'fresh'
  | 'comingUp'
  | 'dueToday'
  | 'overdue'
  | 'missed'
  | 'neverLogged'
  /** A tracker with no schedule, which is never due. */
  | 'unscheduled';

/** Where a usage tracker stands: its uses since it was last replaced, and how many it lasts. */
export interface UsageState {
  uses: number;
  every: number;
  /** The latest use, counted or not. */
  lastUsedOn: CalendarDate | null;
}

export interface OccurrenceWindow {
  /** The first date a tap satisfies the occurrence. */
  opensOn: CalendarDate;
  /** The last date of the late window. Later taps are flagged. */
  closesOn: CalendarDate;
  /** When the next occurrence takes over if this one is still not done. */
  nextOpensOn: CalendarDate;
}

/** Everything the app shows of a tracker on a date (ADR 0006). None of it is stored. */
export interface TrackerState {
  /** Null for a tracker with no schedule, which is on no section of Pulse. */
  phase: Phase | null;
  status: TrackerStatus;
  /** Null when never logged. A usage tracker's last replacement, which its uses do not move. */
  lastCompletedOn: CalendarDate | null;
  /** The due date to show. Null while a tracker reads as never logged. */
  dueOn: CalendarDate | null;
  /** Days until `dueOn`, negative when overdue. */
  daysUntilDue: number | null;
  /**
   * `e` and `I`, as in "17d / 14d". Null when `dueOn` is, but for a tracker with no schedule,
   * whose days since it was last done are known once it is logged.
   */
  elapsedDays: number | null;
  intervalDays: number | null;
  /** Calendar only: the active occurrence, known before anything is logged. */
  occurrence: CalendarDate | null;
  /** Calendar only: the active occurrence's window. */
  window: OccurrenceWindow | null;
  /** The occurrence that "Missed Dec 1" names, as the status or on the line below it. */
  missedOn: CalendarDate | null;
  /** 1 (just done) to 0 (due). */
  lead: number;
  /** 0 (not overdue) to 1. */
  severity: number;
  /**
   * Null until the first completion, which also leaves it out of Home Freshness %, and always
   * for a tracker with no schedule.
   */
  freshness: number | null;
  /**
   * A usage tracker's count, which its phase, status, `lead` and `severity` go by as the others'
   * go by days: at its count it reads `dueToday`, past it `overdue`. Null for any other.
   */
  usage: UsageState | null;
}

/** The day a relative tracker last done on `from` is next due. */
export function relativeDueDay({ every, unit }: RelativeSchedule, from: Day): Day {
  switch (unit) {
    case 'day':
      return from + every;
    case 'week':
      return from + every * 7;
    case 'month':
      return addMonthsToDay(from, every);
  }
}

/** The latest date anything was done on. A use is not the tracker done. */
export function lastCompletedOn(
  completions: Iterable<Pick<CompletedTarget, 'completedOn' | 'kind'>>,
): CalendarDate | null {
  let last: CalendarDate | null = null;
  for (const completion of completions) {
    if (isUse(completion)) continue;
    if (last === null || completion.completedOn > last) last = completion.completedOn;
  }
  return last;
}

/**
 * The date a tracker is due on a given day, which its reminders hang on (ADR 0007): a relative
 * tracker's next due date, null until it is logged, or a calendar one's active occurrence,
 * also before anything is logged. A tracker with no schedule is never due on a date, and nor is a
 * usage one, which is due by its count.
 */
export function currentDueOn(
  tracker: TrackerSchedule,
  completions: Iterable<CompletedTarget>,
  on: CalendarDate,
): CalendarDate | null {
  switch (tracker.scheduleType) {
    case 'relative': {
      const last = lastCompletedOn(completions);
      return last === null ? null : fromDay(relativeDueDay(tracker.schedule, toDay(last)));
    }
    case 'fixed_calendar':
      return fromDay(activeOccurrence(compileRule(tracker.schedule), completions, toDay(on)).due);
    case 'none':
    case 'usage':
      return null;
  }
}

/**
 * `exp(-x)` for a positive x. `Math.exp` may differ in its last bits from one engine to the
 * next, and severity has to be the same number on every device for its ranking to be.
 */
export function decay(x: number): number {
  // Less than a double can tell from zero next to 1.
  if (x > 40) return 0;
  const halvings = Math.floor(x / Math.LN2);
  const rest = x - halvings * Math.LN2;
  let term = 1;
  let sum = 1;
  for (let n = 1; n <= 18; n += 1) {
    term *= -rest / n;
    sum += term;
  }
  for (let left = halvings; left > 0; left -= 1) sum /= 2;
  return sum;
}

/** The lead and severity `elapsed` days into an interval. */
export function curve(
  elapsed: number,
  interval: number,
  tracker: Pick<EngineTracker, 'leadDays' | 'escalation'>,
) {
  // On the due date both are 0, also with no lead window to be a share of.
  if (elapsed >= interval) {
    const scale = ESCALATION_K[tracker.escalation] * Math.sqrt(interval);
    return { lead: 0, severity: 1 - decay((elapsed - interval) / scale) };
  }
  const leadDays = leadLength(interval, tracker.leadDays);
  const opens = interval - leadDays;
  // With no fresh part to fall from, the lead window starts full, so a tracker just done
  // reads fully fresh whatever its Lead Time.
  if (opens === 0) return { lead: 1 - elapsed / interval, severity: 0 };
  if (elapsed < opens) {
    const share = elapsed / opens;
    return { lead: 1 - FRESH_LEAD_DROP * share * share, severity: 0 };
  }
  return { lead: (1 - FRESH_LEAD_DROP) * (1 - (elapsed - opens) / leadDays), severity: 0 };
}

/** `L`: how many days before the due date a tracker is coming up. */
function leadLength(interval: number, override: number | null) {
  if (override !== null) return Math.min(override, interval);
  return Math.min(DEFAULT_LEAD_MAX_DAYS, DEFAULT_LEAD_FRACTION * interval);
}

interface Timing {
  phase: Phase;
  status: TrackerStatus;
  lead: number;
  severity: number;
  freshness: number;
  elapsedDays: number;
  intervalDays: number;
  daysUntilDue: number;
}

/** What a cycle from `start` to `due` looks like on a day. */
function timing(tracker: EngineTracker, start: Day, due: Day, today: Day, closesOn?: Day): Timing {
  const intervalDays = due - start;
  // Negative after a move west, or when a calendar occurrence was done early.
  const elapsedDays = Math.max(0, today - start);
  const { lead, severity } = curve(elapsedDays, intervalDays, tracker);
  const overdue = elapsedDays > intervalDays;

  let phase: Phase = 'needsBounce';
  let status: TrackerStatus;
  if (elapsedDays < intervalDays) {
    const opens = intervalDays - leadLength(intervalDays, tracker.leadDays);
    phase = elapsedDays < opens ? 'fresh' : 'comingUp';
    status = phase;
  } else if (!overdue) {
    status = 'dueToday';
  } else {
    status = closesOn !== undefined && today > closesOn ? 'missed' : 'overdue';
  }
  return {
    phase,
    status,
    lead,
    severity,
    freshness: overdue
      ? FRESHNESS_AT_DUE * (1 - severity)
      : FRESHNESS_AT_DUE + (1 - FRESHNESS_AT_DUE) * lead,
    elapsedDays,
    intervalDays,
    daysUntilDue: due - today,
  };
}

/** A tracker nothing was logged for, while no deadline of its is overdue. */
const NEVER_LOGGED = {
  phase: 'needsBounce',
  status: 'neverLogged',
  lastCompletedOn: null,
  dueOn: null,
  daysUntilDue: null,
  elapsedDays: null,
  intervalDays: null,
  occurrence: null,
  window: null,
  missedOn: null,
  lead: 0,
  severity: 0,
  freshness: null,
  usage: null,
} as const satisfies TrackerState;

/**
 * A tracker on a date. `today` is the home's date: `dateInZone(new Date(), home.timeZone)`.
 * The completions are all of the tracker's, in any order. A usage tracker's count orders those on
 * one date by their instant and id, when they have them.
 */
export function trackerState(
  tracker: EngineTracker,
  completions: readonly UsageEntry[],
  today: CalendarDate,
): TrackerState {
  const day = toDay(today);
  const last = lastCompletedOn(completions);
  switch (tracker.scheduleType) {
    case 'relative': {
      if (last === null) return { ...NEVER_LOGGED };
      const start = toDay(last);
      const due = relativeDueDay(tracker.schedule, start);
      return {
        ...NEVER_LOGGED,
        ...timing(tracker, start, due, day),
        lastCompletedOn: last,
        dueOn: fromDay(due),
      };
    }
    case 'fixed_calendar': {
      const rule = compileRule(tracker.schedule);
      const active = activeOccurrence(rule, completions, day);
      const occurrence = fromDay(active.due);
      const window: OccurrenceWindow = {
        opensOn: fromDay(active.opensOn),
        closesOn: fromDay(active.closesOn),
        nextOpensOn: fromDay(active.nextOpensOn),
      };
      if (last === null && day <= firstTracked(rule)) {
        return { ...NEVER_LOGGED, occurrence, window };
      }
      const start = ruleAtOrBefore(rule, active.due - 1);
      const now = timing(tracker, start, active.due, day, active.closesOn);
      let missedOn: CalendarDate | null = null;
      if (now.status === 'missed') missedOn = occurrence;
      else if (active.previous !== null && !active.previousSatisfied) {
        missedOn = fromDay(active.previous);
      }
      return {
        ...now,
        phase: last === null ? 'needsBounce' : now.phase,
        freshness: last === null ? null : now.freshness,
        lastCompletedOn: last,
        dueOn: occurrence,
        occurrence,
        window,
        missedOn,
        usage: null,
      };
    }
    case 'none':
      return {
        ...NEVER_LOGGED,
        phase: null,
        status: 'unscheduled',
        lastCompletedOn: last,
        // Never negative, as after a move west.
        elapsedDays: last === null ? null : Math.max(0, day - toDay(last)),
      };
    case 'usage': {
      const { uses, replacedOn, lastUsedOn } = usageCount(completions);
      const usage = { uses, every: tracker.schedule.every, lastUsedOn };
      if (replacedOn === null && lastUsedOn === null) return { ...NEVER_LOGGED, usage };
      // The same curves, with uses for days: a cycle from 0 to `every`, `uses` into it.
      const counted = { ...tracker, leadDays: tracker.schedule.lead ?? null };
      const { phase, status, lead, severity, freshness } = timing(counted, 0, usage.every, uses);
      return {
        ...NEVER_LOGGED,
        phase,
        status,
        lead,
        severity,
        freshness,
        lastCompletedOn: replacedOn,
        usage,
      };
    }
  }
}
