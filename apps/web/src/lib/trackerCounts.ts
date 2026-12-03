import type { Tracker } from '@bounce/shared';

/** How many trackers a category or tag is on: those in use, and those deleted. */
export type TrackerCount = { active: number; deleted: number };

const none: TrackerCount = { active: 0, deleted: 0 };

/** Counts trackers under the keys `keysOf` gives each, and answers a key's count. */
export function countTrackersBy<T extends Pick<Tracker, 'deletedAt'>>(
  trackers: Iterable<T>,
  keysOf: (tracker: T) => Iterable<string>,
) {
  const counts = new Map<string, TrackerCount>();
  for (const tracker of trackers) {
    for (const key of keysOf(tracker)) {
      const count = counts.get(key) ?? { active: 0, deleted: 0 };
      if (tracker.deletedAt === null) count.active++;
      else count.deleted++;
      counts.set(key, count);
    }
  }
  return (key: string) => counts.get(key) ?? none;
}

/** "3 trackers", or "1 tracker". */
export function trackerCountText(count: number) {
  return `${count} ${count === 1 ? 'tracker' : 'trackers'}`;
}
