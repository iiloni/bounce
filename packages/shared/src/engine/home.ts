import { PRIORITY_WEIGHT } from './constants';
import type { Priority } from './schedule';
import type { TrackerState } from './state';

/** Values over many trackers. */

export interface RankedTracker {
  tracker: { id: string; name: string; priority: Priority };
  state: Pick<TrackerState, 'status' | 'severity' | 'dueOn'>;
}

/**
 * The order of Needs Bounce: severity times the priority weight, then priority, then the
 * earliest due date, then name. Rows that read as never logged come last.
 */
export function compareNeedsBounce(a: RankedTracker, b: RankedTracker): number {
  const never = Number(a.state.status === 'neverLogged') - Number(b.state.status === 'neverLogged');
  if (never !== 0) return never;
  const weightA = PRIORITY_WEIGHT[a.tracker.priority];
  const weightB = PRIORITY_WEIGHT[b.tracker.priority];
  const rank = b.state.severity * weightB - a.state.severity * weightA;
  if (rank !== 0) return rank;
  if (weightA !== weightB) return weightB - weightA;
  return (
    compareText(a.state.dueOn ?? '9999', b.state.dueOn ?? '9999') ||
    // Not by locale, whose order differs between browsers.
    compareText(a.tracker.name.toLowerCase(), b.tracker.name.toLowerCase()) ||
    compareText(a.tracker.id, b.tracker.id)
  );
}

const compareText = (a: string, b: string) => (a === b ? 0 : a < b ? -1 : 1);

export interface WeighedTracker {
  tracker: { priority: Priority; deletedAt: Date | string | null };
  state: Pick<TrackerState, 'freshness'>;
}

/**
 * Home Freshness % (0 to 100), or null when nothing counts. Trackers that were deleted or
 * never completed are left out, whatever the caller passes.
 *
 * Lost freshness is squared so that fresh trackers do not hide a neglected one. It is not part
 * of the weight, where a gain in freshness could lower the result.
 */
export function homeFreshness(trackers: Iterable<WeighedTracker>): number | null {
  let lost = 0;
  let weights = 0;
  for (const { tracker, state } of trackers) {
    if (tracker.deletedAt || state.freshness === null) continue;
    const weight = PRIORITY_WEIGHT[tracker.priority];
    const own = 1 - state.freshness;
    lost += weight * own * own;
    weights += weight;
  }
  return weights === 0 ? null : 100 * (1 - Math.sqrt(lost / weights));
}
