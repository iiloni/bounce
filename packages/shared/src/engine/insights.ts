import { averageDrift, type EngineCompletion, orderCompletions } from './completions';
import { timeInZone, weekdayOf } from './dates';
import { withoutUses } from './usage';

/**
 * Insights (`docs/spec.md`, "Insights"): what the history says, described and never scored. Each
 * reads a tracker's days done, which are the primary completion on each date but the Last Done
 * entry made at creation: a second one on a date is the same day done again. A use of a usage
 * tracker is not a day it was done, and neither reads it.
 */

/** A completion as Insights reads it: the engine's, and how its time of day is known. */
export interface InsightCompletion extends EngineCompletion {
  timeKnown: boolean;
  /** The home's zone `completedOn` was read in, which its time of day is read in too. */
  zone: string;
}

/** A tracker's completions, in no order. */
export interface InsightHistory<T extends EngineCompletion = InsightCompletion> {
  trackerId: string;
  completions: readonly T[];
}

export interface TrackerDrift {
  trackerId: string;
  /** Average days from the target to when it was done, negative when early. */
  days: number;
  /** The completions behind it. */
  count: number;
}

/**
 * Trackers by how late they are done on average, latest first (`averageDrift`), with those that
 * have no completion with a target left out. Ties keep the order they are given in.
 */
export function driftRanking(
  histories: Iterable<InsightHistory<EngineCompletion>>,
): TrackerDrift[] {
  const ranked: TrackerDrift[] = [];
  for (const { trackerId, completions } of histories) {
    const drift = averageDrift(completions);
    if (drift) ranked.push({ trackerId, ...drift });
  }
  return ranked.sort((a, b) => b.days - a.days);
}

export interface CompletionRhythm {
  /** Days done on each weekday, from Sunday (0). */
  byWeekday: number[];
  /** Days done with a known time, at each hour of the day (0 to 23). */
  byHour: number[];
  /** All the days done, as `byWeekday` counts them. */
  total: number;
  /** Those without a time of day, which `byHour` leaves out. */
  untimed: number;
}

/**
 * When trackers are done: the weekday of each day done, by its stored date, and the hour of each
 * that has a time, in the zone its date was read in.
 */
export function completionRhythm(histories: Iterable<InsightHistory>): CompletionRhythm {
  const byWeekday = Array.from({ length: 7 }, () => 0);
  const byHour = Array.from({ length: 24 }, () => 0);
  let total = 0;
  let untimed = 0;
  for (const { completions } of histories) {
    for (const { completion, duplicate } of orderCompletions(withoutUses(completions))) {
      if (duplicate || completion.initial) continue;
      total += 1;
      byWeekday[weekdayOf(completion.completedOn)]! += 1;
      if (!completion.timeKnown) {
        untimed += 1;
        continue;
      }
      byHour[Number(timeInZone(completion.completedAt, completion.zone).slice(0, 2))]! += 1;
    }
  }
  return { byWeekday, byHour, total, untimed };
}
