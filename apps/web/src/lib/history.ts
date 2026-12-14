import {
  type CalendarDate,
  type Completion,
  isUse,
  monthStart,
  type Tag,
  type Tracker,
  type TrackerTag,
  tagSubtreeIds,
} from '@bounce/shared';

/**
 * Insights' History (`docs/spec.md`, "Insights"): every entry of the trackers that are not
 * deleted, newest first, filtered by tag subtree, tracker and day, all on the device.
 */

export interface HistoryEntry {
  row: Completion;
  tracker: Tracker;
  /** Not the tracker's first entry that day (`orderCompletions`). A use never is, nor makes one. */
  duplicate: boolean;
}

export interface HistoryFilter {
  /** A tag, whose whole subtree matches as a primary or a secondary tag. */
  tagId: string | null;
  trackerId: string | null;
  day: CalendarDate | null;
}

export const NO_FILTER: HistoryFilter = { tagId: null, trackerId: null, day: null };

const instant = (row: Completion) => Date.parse(row.completedAt);

/** `compareCompletions` turned around, across trackers: date, then instant, then id. */
function newestFirst(a: Completion, b: Completion) {
  if (a.completedOn !== b.completedOn) return a.completedOn < b.completedOn ? 1 : -1;
  const instants = instant(b) - instant(a);
  if (instants !== 0) return instants;
  return a.id === b.id ? 0 : a.id < b.id ? 1 : -1;
}

/**
 * The entries of every tracker that is not deleted, newest first. A tracker's second entry on a
 * date is marked as its tracker detail marks it.
 */
export function historyEntries(
  trackers: readonly Tracker[],
  byTracker: ReadonlyMap<string, readonly Completion[]>,
): HistoryEntry[] {
  const rows: { row: Completion; tracker: Tracker }[] = [];
  for (const tracker of trackers) {
    if (tracker.deletedAt !== null) continue;
    for (const row of byTracker.get(tracker.id) ?? []) rows.push({ row, tracker });
  }
  rows.sort((a, b) => newestFirst(a.row, b.row));
  // Oldest first, the first of a tracker's entries on a date is its primary one.
  const seen = new Set<string>();
  const entries = new Array<HistoryEntry>(rows.length);
  for (let index = rows.length - 1; index >= 0; index--) {
    const { row, tracker } = rows[index]!;
    if (isUse(row)) {
      entries[index] = { row, tracker, duplicate: false };
      continue;
    }
    const key = `${tracker.id}:${row.completedOn}`;
    entries[index] = { row, tracker, duplicate: seen.has(key) };
    seen.add(key);
  }
  return entries;
}

/** The trackers with a tag of the subtree under `tagId`, as their primary or a secondary tag. */
export function trackersTagged(
  tags: readonly Pick<Tag, 'id' | 'parentId'>[],
  trackers: readonly Pick<Tracker, 'id' | 'primaryTagId'>[],
  trackerTags: readonly TrackerTag[],
  tagId: string,
): Set<string> {
  const subtree = tagSubtreeIds(tags, tagId);
  const found = new Set<string>();
  for (const tracker of trackers)
    if (tracker.primaryTagId && subtree.has(tracker.primaryTagId)) found.add(tracker.id);
  for (const row of trackerTags) if (subtree.has(row.tagId)) found.add(row.trackerId);
  return found;
}

/**
 * The entries a filter keeps, but for its day, which the calendar shows among the rest.
 * `tagged` is `trackersTagged` for the filter's tag.
 */
export function filterByTracker(
  entries: readonly HistoryEntry[],
  { tagId, trackerId }: Pick<HistoryFilter, 'tagId' | 'trackerId'>,
  tagged: ReadonlySet<string> | null,
): readonly HistoryEntry[] {
  if (tagId === null && trackerId === null) return entries;
  return entries.filter(
    ({ tracker }) =>
      (trackerId === null || tracker.id === trackerId) &&
      (tagId === null || !!tagged?.has(tracker.id)),
  );
}

/** The entries on a day, or all of them. */
export function filterByDay(entries: readonly HistoryEntry[], day: CalendarDate | null) {
  return day === null ? entries : entries.filter(({ row }) => row.completedOn === day);
}

/** How many entries each date has. */
export function dayCounts(entries: readonly HistoryEntry[]): Map<CalendarDate, number> {
  const counts = new Map<CalendarDate, number>();
  for (const { row } of entries)
    counts.set(row.completedOn, (counts.get(row.completedOn) ?? 0) + 1);
  return counts;
}

/** The month of the newest and the oldest entry, by their first days. */
export function monthSpan(entries: readonly HistoryEntry[]) {
  const newest = entries[0];
  const oldest = entries.at(-1);
  return {
    newest: newest ? monthStart(newest.row.completedOn) : null,
    oldest: oldest ? monthStart(oldest.row.completedOn) : null,
  };
}

/** Entries, newest first, in runs of one date each. */
export function groupByDay(entries: readonly HistoryEntry[]) {
  const days: { date: CalendarDate; entries: HistoryEntry[] }[] = [];
  for (const entry of entries) {
    const last = days.at(-1);
    if (last?.date === entry.row.completedOn) last.entries.push(entry);
    else days.push({ date: entry.row.completedOn, entries: [entry] });
  }
  return days;
}

/** "1 entry", "5 entries". */
export function entryCount(count: number) {
  return count === 1 ? '1 entry' : `${count} entries`;
}
