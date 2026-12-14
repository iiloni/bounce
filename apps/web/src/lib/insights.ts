import {
  type Completion,
  type CompletionRhythm,
  completionRhythm,
  driftRanking,
  hasDueDates,
  type InsightHistory,
  type Tracker,
  type TrackerDrift,
} from '@bounce/shared';

/**
 * Insights from the synced rows, on the device (`docs/spec.md`, "Insights"). The engine counts;
 * this leaves out deleted trackers and words the results, describing and never judging.
 */

export interface Insights {
  drift: (TrackerDrift & { tracker: Tracker })[];
  rhythm: CompletionRhythm;
}

/** The histories of the trackers that are not deleted, in their order. */
function histories(
  trackers: readonly Tracker[],
  byTracker: ReadonlyMap<string, readonly Completion[]>,
): InsightHistory[] {
  return trackers
    .filter(({ deletedAt }) => deletedAt === null)
    .map(({ id }) => ({
      trackerId: id,
      completions: (byTracker.get(id) ?? []).map((row) => ({
        ...row,
        completedAt: new Date(row.completedAt),
      })),
    }));
}

/**
 * Drift and rhythm. Trackers that rank the same keep their order, which is by name. A tracker with
 * no schedule is never due, and a usage one is due by its count, so neither has drift, even from
 * targets left by a schedule it had; their days done count in rhythm all the same, but for uses.
 */
export function insightsOf(
  trackers: readonly Tracker[],
  byTracker: ReadonlyMap<string, readonly Completion[]>,
): Insights {
  const kept = histories(trackers, byTracker);
  const byId = new Map(trackers.map((tracker) => [tracker.id, tracker]));
  const scheduled = kept.filter(({ trackerId }) => {
    const tracker = byId.get(trackerId);
    return tracker !== undefined && hasDueDates(tracker);
  });
  return {
    drift: driftRanking(scheduled).map((drift) => ({
      ...drift,
      tracker: byId.get(drift.trackerId)!,
    })),
    rhythm: completionRhythm(kept),
  };
}

const tenths = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });

/** Days to a tenth, as text, or null when that rounds to none. */
function roundedDays(days: number) {
  const rounded = Math.round(Math.abs(days) * 10) / 10;
  return rounded === 0 ? null : tenths.format(rounded);
}

/** An average drift, described: "3.2d after due", "On due date", "1.5d before due". */
export function averageDriftText(days: number) {
  const amount = roundedDays(days);
  if (amount === null) return 'On due date';
  return days > 0 ? `${amount}d after due` : `${amount}d before due`;
}

/** The same for a screen reader: "3.2 days after due on average". */
export function averageDriftPhrase(days: number) {
  const amount = roundedDays(days);
  if (amount === null) return 'On due date on average';
  const unit = amount === '1' ? 'day' : 'days';
  return `${amount} ${unit} ${days > 0 ? 'after' : 'before'} due on average`;
}

/** "1 completion", "5 completions". */
export function completionCount(count: number) {
  return count === 1 ? '1 completion' : `${count} completions`;
}

const hourShort = new Intl.DateTimeFormat(undefined, { hour: 'numeric', timeZone: 'UTC' });

/** An hour of the day as the device's clock shows it: "6 AM" or "06". */
export function hourText(hour: number) {
  return hourShort.format(Date.UTC(2023, 0, 1, hour));
}

/** "7 AM to 8 AM", for the hour that starts at `hour`. */
export function hourSpanText(hour: number) {
  return `${hourText(hour)} to ${hourText((hour + 1) % 24)}`;
}

/** Where the counts are highest: one or two places, or none when nothing stands out. */
export function peaks(counts: readonly number[]): number[] {
  const most = Math.max(0, ...counts);
  if (most === 0) return [];
  const found = counts.flatMap((count, index) => (count === most ? [index] : []));
  return found.length <= 2 ? found : [];
}

/** "Saturday", "Saturday and Sunday". */
export function joinNames(names: readonly string[]) {
  return names.length < 2
    ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}
