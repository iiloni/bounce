import { type CalendarDate, dateInZone, daysBetween, fromDay, instantInZone, toDay } from './dates';
import { compileRule } from './occurrences';
import { hasDueDates, type TrackerSchedule } from './schedule';
import { currentDueOn, lastCompletedOn, relativeDueDay } from './state';
import { type CompletionKind, isUse, withoutUses } from './usage';
import { activeOccurrence, type CompletedTarget } from './windows';

/**
 * What each completion was for (ADR 0004). The server stores it and the device's optimistic
 * rows carry the same values, so both call this.
 */

export interface CompletionTarget {
  dueOn: CalendarDate | null;
  /** Calendar only: logged before an early window or after a late one. */
  outsideWindow: boolean;
}

export interface EngineCompletion extends CompletionTarget {
  id: string;
  completedOn: CalendarDate;
  completedAt: Date;
  /** The Last Done entry made at creation. */
  initial: boolean;
  /** Missing is `complete`. A use is never for anything, and nothing is judged by it. */
  kind?: CompletionKind;
}

/** When something was done: the four fields of a completion that are written as one. */
export interface CompletionDates {
  completedAt: Date;
  /** False when only a day was picked. */
  timeKnown: boolean;
  completedOn: CalendarDate;
  /** The home's zone, which `completedOn` was read in. */
  zone: string;
}

/**
 * A completion's dates as they are stored, at `now` by the clock of whoever stores them: none is
 * ahead of it (ADR 0003). With a known time the date is that instant's in the zone; with only a
 * day the instant is its noon, a placeholder to order by. A placeholder the device already moved
 * earlier that day, to its own clock, stays: a server that stores it later would otherwise put it
 * at noon, after what the device logged since, and the order would change as it syncs.
 */
export function completionDates(given: CompletionDates, now: Date): CompletionDates {
  const { timeKnown, zone } = given;
  const capped = (instant: Date) => (instant < now ? instant : now);
  if (timeKnown) {
    const completedAt = capped(given.completedAt);
    return { completedAt, timeKnown, completedOn: dateInZone(completedAt, zone), zone };
  }
  const today = dateInZone(now, zone);
  const completedOn = given.completedOn < today ? given.completedOn : today;
  const noon = instantInZone(completedOn, '12:00', zone);
  const sent = given.completedAt;
  const kept = sent < noon && dateInZone(sent, zone) === completedOn;
  const completedAt = capped(kept ? sent : noon);
  return { completedAt, timeKnown, completedOn, zone };
}

const NO_TARGET: CompletionTarget = { dueOn: null, outsideWindow: false };

type Ordered = Pick<EngineCompletion, 'id' | 'completedOn' | 'completedAt'>;

/** The order of completions, earliest first: their date, then their instant, then their id. */
export function compareCompletions(a: Ordered, b: Ordered): number {
  if (a.completedOn !== b.completedOn) return a.completedOn < b.completedOn ? -1 : 1;
  const instants = a.completedAt.getTime() - b.completedAt.getTime();
  if (instants !== 0) return instants;
  return a.id === b.id ? 0 : a.id < b.id ? -1 : 1;
}

/** The completions in order. The first on a date is primary and the others are duplicates. */
export function orderCompletions<T extends Ordered>(
  completions: Iterable<T>,
): { completion: T; duplicate: boolean }[] {
  const sorted = [...completions].sort(compareCompletions);
  return sorted.map((completion, index) => ({
    completion,
    duplicate: sorted[index - 1]?.completedOn === completion.completedOn,
  }));
}

/**
 * Whether a completion on `on` would count for `dueOn`: not before that due date's window, nor
 * for another. A reminder's Bounce from a notification silences only what it would.
 */
export function countsFor(
  tracker: TrackerSchedule,
  completions: Iterable<CompletedTarget>,
  on: CalendarDate,
  dueOn: CalendarDate,
): boolean {
  return judge(tracker, completions, on).dueOn === dueOn;
}

/** What a completion on a tracked date is for, going by the ones on earlier dates only. */
function judge(
  tracker: TrackerSchedule,
  completions: Iterable<CompletedTarget>,
  on: CalendarDate,
): CompletionTarget {
  const earlier: CompletedTarget[] = [];
  for (const completion of completions) {
    if (completion.completedOn < on) earlier.push(completion);
  }
  const day = toDay(on);
  switch (tracker.scheduleType) {
    case 'relative': {
      const last = lastCompletedOn(earlier);
      if (last === null) return NO_TARGET;
      return {
        dueOn: fromDay(relativeDueDay(tracker.schedule, toDay(last))),
        outsideWindow: false,
      };
    }
    case 'fixed_calendar': {
      const rule = compileRule(tracker.schedule);
      const active = activeOccurrence(rule, earlier, day);
      if (day < active.opensOn) return { dueOn: null, outsideWindow: true };
      return { dueOn: fromDay(active.due), outsideWindow: day > active.closesOn };
    }
    case 'none':
    case 'usage':
      return NO_TARGET;
  }
}

/**
 * All that `judge` goes by besides the schedule, as text to compare: the last date of a relative
 * tracker, or the occurrences of a calendar one that are done and when each last was. Nothing,
 * for a tracker with no schedule.
 */
function judgedBy(
  tracker: TrackerSchedule,
  completions: readonly CompletedTarget[],
  on: CalendarDate,
): string {
  const earlier = completions.filter(({ completedOn }) => completedOn < on);
  switch (tracker.scheduleType) {
    case 'relative':
      return lastCompletedOn(earlier) ?? '';
    case 'fixed_calendar': {
      const done = new Map<CalendarDate, CalendarDate>();
      for (const { dueOn, completedOn } of earlier) {
        if (dueOn === null || dueOn < tracker.schedule.startsOn) continue;
        if (completedOn > (done.get(dueOn) ?? '')) done.set(dueOn, completedOn);
      }
      return [...done]
        .map((pair) => pair.join())
        .sort()
        .join(' ');
    }
    case 'none':
    case 'usage':
      return '';
  }
}

export type CompletionChange =
  | { type: 'add'; completion: Omit<EngineCompletion, keyof CompletionTarget> }
  /** A new date or time. `zone`, `timeKnown` and the note change no target. */
  | { type: 'edit'; id: string; completedOn: CalendarDate; completedAt: Date }
  | { type: 'remove'; id: string }
  /** The undo of a removal: the same entry with a new id, and what its removal returned. */
  | {
      type: 'restore';
      completion: Omit<EngineCompletion, keyof CompletionTarget>;
      removed: RemovedCompletion;
    };

/** What a removal took away: the entry's own target, and what it changed around it. */
export interface RemovedCompletion extends CompletionTarget {
  /**
   * The targets of the other completions on its date, and of those on the next one, before the
   * removal and after it. Also when they stayed, so that undoing it leaves them alone too.
   */
  neighbors: { completedOn: CalendarDate; was: CompletionTarget; became: CompletionTarget }[];
}

export interface CompletionRecompute {
  /** The added or edited completion's target. Null for a removal. */
  own: CompletionTarget | null;
  /** The other completions whose target is now different, and what it is. */
  others: ({ id: string } & CompletionTarget)[];
  /** For the undo of a removal. Null for any other change. */
  removed: RemovedCompletion | null;
}

const sameTarget = (a: CompletionTarget, b: CompletionTarget) =>
  a.dueOn === b.dueOn && a.outsideWindow === b.outsideWindow;

const targetOf = ({ dueOn, outsideWindow }: CompletionTarget): CompletionTarget => ({
  dueOn,
  outsideWindow,
});

/**
 * What a change to a tracker's completions does to their targets. `completions` are the
 * tracker's rows before it, with their stored targets; the caller applies the change itself
 * and writes the targets returned.
 *
 * Only the changed completion and the next one are judged again, with the schedule as it is
 * now (`docs/data-model.md`). The next one is the first on a later date: those on the changed
 * one's own date are its duplicates, or it is theirs, and share what that date is for. A date
 * that has a completion is judged again only when what it is judged by has changed.
 *
 * Undoing a removal judges nothing it can put back: the entry has its own target again, unless
 * its date now has another, and each neighbor the one it had, while it still has the one the
 * removal gave it.
 *
 * Uses are not there for any of it: a use is for nothing, and a change to one changes nothing else.
 * Nor is a tracker with no due dates, which judges nothing.
 */
export function recomputeCompletions(
  tracker: TrackerSchedule,
  all: readonly EngineCompletion[],
  change: CompletionChange,
): CompletionRecompute {
  const adds = change.type === 'add' || change.type === 'restore';
  const id = adds ? change.completion.id : change.id;
  const before = all.find((row) => row.id === id);
  if (adds && before) throw new Error('That completion already exists');
  if (!adds && !before) throw new Error('No such completion');
  if (isUse(adds ? change.completion : before!)) {
    return {
      own: change.type === 'remove' ? null : NO_TARGET,
      others: [],
      removed: change.type === 'remove' ? { ...NO_TARGET, neighbors: [] } : null,
    };
  }
  const completions = withoutUses(all);
  // With no due dates nothing is judged, so entries on one date need not share a target: a new
  // or moved entry is for nothing, one only retimed or restored keeps what it was for, and no
  // other entry changes. A dated target is history from a schedule it had.
  if (!hasDueDates(tracker)) {
    if (change.type === 'remove') {
      return { own: null, others: [], removed: { ...targetOf(before!), neighbors: [] } };
    }
    const retimed = change.type === 'edit' && before!.completedOn === change.completedOn;
    const own = change.type === 'restore' ? change.removed : retimed ? before! : NO_TARGET;
    return { own: targetOf(own), others: [], removed: null };
  }

  const stored = [...completions].sort(compareCompletions);
  // Copies, so each judgement sees the targets settled before it.
  const rows = stored.filter((row) => row !== before).map((row) => ({ ...row }));
  let changed: EngineCompletion | null = null;
  if (adds) changed = { ...change.completion, ...NO_TARGET };
  if (change.type === 'edit' && before) {
    changed = { ...before, completedOn: change.completedOn, completedAt: change.completedAt };
  }
  if (changed) {
    rows.push(changed);
    rows.sort(compareCompletions);
  }

  const on = (list: EngineCompletion[], date: CalendarDate) =>
    list.filter((row) => row.completedOn === date);
  /** What a date is for: the Last Done entry never says, and the others share it. */
  const targetOn = (list: EngineCompletion[], date: CalendarDate) =>
    targetOf(on(list, date).find(({ initial }) => !initial) ?? NO_TARGET);
  const isTracked = (date: CalendarDate) =>
    tracker.scheduleType !== 'fixed_calendar' || date >= tracker.schedule.startsOn;

  /** Gives the completions on a date a target, through the primary they share it with. */
  const settle = (date: CalendarDate, target: CompletionTarget) => {
    const group = on(rows, date);
    const { dueOn, outsideWindow } = group[0]?.initial ? NO_TARGET : target;
    for (const row of group) {
      Object.assign(row, row.initial ? NO_TARGET : { dueOn, outsideWindow });
    }
  };

  /** Gives a date what it was for before the removal, if it is still as that left it. */
  const putBack = (date: CalendarDate) => {
    if (change.type !== 'restore' || on(stored, date).length === 0) return false;
    const kept = change.removed.neighbors.find(({ completedOn }) => completedOn === date);
    if (!kept || !sameTarget(targetOn(stored, date), kept.became)) return false;
    for (const row of on(rows, date)) {
      Object.assign(row, row.initial ? NO_TARGET : targetOf(kept.was));
    }
    return true;
  };

  /** Whether the change altered what a date is judged by. */
  const isAffected = (date: CalendarDate) =>
    judgedBy(tracker, stored, date) !== judgedBy(tracker, rows, date);

  // The date an edit took it from. Its duplicates there keep their target.
  const place = (changed ?? before!).completedOn;
  const left = before && before.completedOn !== place ? before.completedOn : null;
  if (left) settle(left, on(rows, left)[0] ?? NO_TARGET);

  const [oldPrimary] = on(stored, place);
  if (change.type === 'restore') {
    const own = oldPrimary && !oldPrimary.initial ? oldPrimary : change.removed;
    if (!putBack(place)) settle(place, own);
  } else if (!isTracked(place)) {
    // Another rule's history. A date there, or a completion moved within it, keeps its target.
    const moved = before && !isTracked(before.completedOn) ? before : NO_TARGET;
    settle(place, oldPrimary ?? moved);
  } else if (oldPrimary && !oldPrimary.initial && !isAffected(place)) {
    // Whichever of its completions is now the first, the date is for what it was for.
    settle(place, oldPrimary);
  } else {
    settle(place, judge(tracker, rows, place));
  }

  const next = rows.find((row) => row.completedOn > place)?.completedOn;
  if (next && !putBack(next) && isTracked(next) && isAffected(next)) {
    settle(next, judge(tracker, rows, next));
  }

  let removed: RemovedCompletion | null = null;
  if (before && !changed) {
    const neighbors = [place, next]
      .filter((date) => date !== undefined)
      .filter((date) => on(rows, date).length > 0)
      .map((completedOn) => ({
        completedOn,
        was: targetOn(stored, completedOn),
        became: targetOn(rows, completedOn),
      }));
    removed = { ...targetOf(before), neighbors };
  }

  const targets = new Map(stored.map((row) => [row.id, row]));
  return {
    own: changed && targetOf(changed),
    others: rows
      .filter((row) => row !== changed && !sameTarget(row, targets.get(row.id)!))
      .map((row) => ({ id: row.id, ...targetOf(row) })),
    removed,
  };
}

export interface CompletionOutcome {
  /**
   * `satisfies`: it counts for `dueOn`, and is flagged when `outsideWindow`. A relative
   * tracker's first completion has no `dueOn` and counts all the same, as does every completion
   * of a tracker with no schedule, which is only ever logged. Nothing stored tells it
   * from a tap before `startsOn`, so a tracker that is now a calendar one reads both as
   * `satisfiesNothing`.
   *
   * `duplicate`: the date already has a completion, and it shares that one's target.
   *
   * `satisfiesNothing`: it is only logged, and `nextDueOn` is still due.
   *
   * `initial`: the Last Done entry made at creation.
   *
   * `use`: a use of a usage tracker, which is for nothing.
   */
  kind: 'satisfies' | 'duplicate' | 'satisfiesNothing' | 'initial' | 'use';
  dueOn: CalendarDate | null;
  outsideWindow: boolean;
  /** The tracker's due date with the completion logged. */
  nextDueOn: CalendarDate | null;
}

/** What a completion in the history did. */
export function completionOutcome(
  tracker: TrackerSchedule,
  completions: readonly EngineCompletion[],
  id: string,
  today: CalendarDate,
): CompletionOutcome {
  const nextDueOn = currentDueOn(tracker, completions, today);
  const use = completions.find((completion) => completion.id === id && isUse(completion));
  if (use) return { kind: 'use', dueOn: null, outsideWindow: false, nextDueOn };
  const found = orderCompletions(withoutUses(completions)).find(
    ({ completion }) => completion.id === id,
  );
  if (!found) throw new Error('No such completion');
  const { dueOn, outsideWindow, initial } = found.completion;
  let kind: CompletionOutcome['kind'] = 'satisfies';
  if (initial) kind = 'initial';
  else if (found.duplicate) kind = 'duplicate';
  else if (
    // A target left from a schedule it had before does not make a log-only entry miss, nor a
    // replacement.
    tracker.scheduleType !== 'none' &&
    tracker.scheduleType !== 'usage' &&
    dueOn === null &&
    (outsideWindow || tracker.scheduleType === 'fixed_calendar')
  ) {
    kind = 'satisfiesNothing';
  }
  return { kind, dueOn, outsideWindow, nextDueOn };
}

/** What logging a completion would do. Once logged, `completionOutcome` says the same. */
export function previewCompletion(
  tracker: TrackerSchedule,
  completions: readonly EngineCompletion[],
  {
    completedOn,
    completedAt,
    kind,
  }: Pick<EngineCompletion, 'completedOn' | 'completedAt' | 'kind'>,
  today: CalendarDate,
): CompletionOutcome {
  // Sorts after any id it might share an instant with, as a newer one would.
  const completion = { id: '~', completedOn, completedAt, initial: false, kind };
  const { own, others } = recomputeCompletions(tracker, completions, { type: 'add', completion });
  const targets = new Map(others.map((other) => [other.id, other]));
  const logged = completions.map((row) => ({ ...row, ...targets.get(row.id) }));
  logged.push({ ...completion, ...own! });
  return completionOutcome(tracker, logged, completion.id, today);
}

/** Days from the target to when it was done, negative when early. Null without a target. */
export function completionDrift({ completedOn, dueOn }: CompletedTarget): number | null {
  return dueOn === null ? null : daysBetween(dueOn, completedOn);
}

/**
 * A tracker's average drift in days and how many completions are behind it. Duplicates, the
 * entry made at creation, completions without a target and uses are left out.
 */
export function averageDrift(
  completions: Iterable<EngineCompletion>,
): { days: number; count: number } | null {
  let total = 0;
  let count = 0;
  for (const { completion, duplicate } of orderCompletions(withoutUses(completions))) {
    const drift = completionDrift(completion);
    if (duplicate || completion.initial || drift === null) continue;
    total += drift;
    count += 1;
  }
  return count === 0 ? null : { days: total / count, count };
}
