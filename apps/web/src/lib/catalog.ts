import {
  type CalendarDate,
  type Completion,
  type Energy,
  energySchema,
  type Priority,
  type ScheduleType,
  type Tag,
  type Tracker,
  type TrackerState,
  tagPath,
  tagSubtreeIds,
  trackerState,
} from '@bounce/shared';
import { useCallback } from 'react';
import { z } from 'zod';
import { getSignedInUser } from './auth';
import { usePersistentState } from './storage';
import { SCHEDULE_TYPE_TEXT } from './trackerText';

/** What the Trackers catalog reads of trackers, and how it groups and filters them (spec, Trackers). */

export const GROUPINGS = ['tag', 'scheduleType', 'priority'] as const;
export type Grouping = (typeof GROUPINGS)[number];

/** Durations in bands, so a filter asks "quick ones" rather than an exact number of minutes. */
export const DURATION_BANDS = ['short', 'medium', 'long'] as const;
export type DurationBand = (typeof DURATION_BANDS)[number];

export const DURATION_BAND_NAMES: Record<DurationBand, string> = {
  short: 'Up to 15 min',
  medium: '15 min to 1 h',
  long: 'Over 1 h',
};

export function durationBand(minutes: number): DurationBand {
  if (minutes <= 15) return 'short';
  if (minutes <= 60) return 'medium';
  return 'long';
}

export const TAG_MATCHES = ['any', 'all'] as const;
export type TagMatch = (typeof TAG_MATCHES)[number];

/** How the catalog is grouped and filtered. Search is left out: it is for the moment. */
export const catalogViewSchema = z.preprocess(
  // A view kept before several tags could be chosen named its one tag as `tagId`.
  (stored) => {
    if (typeof stored !== 'object' || stored === null || 'tagIds' in stored) return stored;
    const { tagId, ...rest } = stored as { tagId?: unknown };
    return typeof tagId === 'string' ? { ...rest, tagIds: [tagId] } : rest;
  },
  z.object({
    groupBy: z.enum(GROUPINGS).catch('tag'),
    /**
     * Tags whose whole subtree, as a primary or secondary tag, a tracker must reach: any one of
     * them, or each of them, by `match`.
     */
    tagIds: z.array(z.string()).catch([]),
    match: z.enum(TAG_MATCHES).catch('any'),
    energy: z.array(energySchema).catch([]),
    duration: z.array(z.enum(DURATION_BANDS)).catch([]),
  }),
);
export type CatalogView = z.infer<typeof catalogViewSchema>;

export const DEFAULT_CATALOG_VIEW: CatalogView = {
  groupBy: 'tag',
  tagIds: [],
  match: 'any',
  energy: [],
  duration: [],
};

/** Taking every filter off, the grouping aside. */
export const NO_FILTERS = {
  tagIds: [],
  match: 'any',
  energy: [],
  duration: [],
} as const satisfies Partial<CatalogView>;

/**
 * Where a device keeps an account's view. Named after the account because it names its tags;
 * `clearLocalData` deletes it with the rest.
 */
export const catalogViewKey = (userId: string) => `bounce-catalog-view:${userId}`;

/** The catalog's grouping and filters, remembered on this device for the signed-in account. */
export function useCatalogView(): [CatalogView, (changes: Partial<CatalogView>) => void] {
  const key = catalogViewKey(getSignedInUser()?.id ?? 'none');
  const [view, setView] = usePersistentState(key, catalogViewSchema, DEFAULT_CATALOG_VIEW);
  const change = useCallback(
    (changes: Partial<CatalogView>) => setView({ ...view, ...changes }),
    [view, setView],
  );
  return [view, change];
}

/** A tracker as the catalog shows it. */
export interface CatalogEntry {
  tracker: Tracker;
  state: TrackerState;
  /** Its secondary tags. */
  tagIds: readonly string[];
}

const noCompletions: Completion[] = [];
const noTagIds: string[] = [];

/** Every tracker with its state on the home's date `today`, the deleted ones apart. */
export function catalogEntries(
  trackers: readonly Tracker[],
  completions: ReadonlyMap<string, readonly Completion[]>,
  tagIds: ReadonlyMap<string, readonly string[]>,
  today: CalendarDate,
): { active: CatalogEntry[]; deleted: CatalogEntry[] } {
  const active: CatalogEntry[] = [];
  const deleted: CatalogEntry[] = [];
  for (const tracker of trackers) {
    const entry = {
      tracker,
      state: trackerState(tracker, completions.get(tracker.id) ?? noCompletions, today),
      tagIds: tagIds.get(tracker.id) ?? noTagIds,
    };
    (tracker.deletedAt === null ? active : deleted).push(entry);
  }
  return { active, deleted };
}

/** Text as search compares it: without case or accents, so "cafe" finds "Café". */
export function folded(text: string) {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase();
}

/** The chosen tags that still exist; one deleted on another device filters nothing. */
export function chosenTags(view: CatalogView, tags: readonly Pick<Tag, 'id'>[]) {
  const ids = new Set(tags.map(({ id }) => id));
  return view.tagIds.filter((id) => ids.has(id));
}

/** How many filters are on, for a count beside the filter button. The grouping is not one. */
export function filterCount(view: CatalogView, tags: readonly Pick<Tag, 'id'>[]) {
  return chosenTags(view, tags).length + view.energy.length + view.duration.length;
}

/** Whether the view filters anything out, search aside. */
export function isFiltered(view: CatalogView, tags: readonly Pick<Tag, 'id'>[]) {
  return filterCount(view, tags) > 0;
}

/**
 * What a view and a search keep. A tag keeps a tracker whose primary or any secondary tag is
 * anywhere in its subtree; with several, a tracker must reach any one of them or, matching all,
 * each of them.
 */
export function filterEntries(
  entries: readonly CatalogEntry[],
  view: CatalogView,
  search: string,
  tags: readonly Pick<Tag, 'id' | 'parentId'>[],
): CatalogEntry[] {
  const query = folded(search.trim());
  const subtrees = chosenTags(view, tags).map((id) => tagSubtreeIds(tags, id));
  const energy = new Set<Energy>(view.energy);
  const duration = new Set<DurationBand>(view.duration);
  return entries.filter(({ tracker, tagIds }) => {
    if (query && !folded(tracker.name).includes(query)) return false;
    if (subtrees.length) {
      const reaches = (subtree: ReadonlySet<string>) =>
        (tracker.primaryTagId !== null && subtree.has(tracker.primaryTagId)) ||
        tagIds.some((id) => subtree.has(id));
      if (view.match === 'all' ? !subtrees.every(reaches) : !subtrees.some(reaches)) return false;
    }
    if (energy.size && (tracker.energy === null || !energy.has(tracker.energy))) return false;
    if (
      duration.size &&
      (tracker.durationMinutes === null || !duration.has(durationBand(tracker.durationMinutes)))
    )
      return false;
    return true;
  });
}

/** How many trackers each filter's option would leave, with the other filters as they are. */
export interface FacetCounts {
  /** By tag, counting a tracker once under each tag its tags sit beneath. */
  tags: ReadonlyMap<string, number>;
  energy: ReadonlyMap<Energy, number>;
  duration: ReadonlyMap<DurationBand, number>;
}

export function facetCounts(
  entries: readonly CatalogEntry[],
  view: CatalogView,
  search: string,
  tags: readonly Pick<Tag, 'id' | 'parentId'>[],
): FacetCounts {
  const counted = <T>(map: Map<T, number>, key: T) => map.set(key, (map.get(key) ?? 0) + 1);
  const byTag = new Map<string, number>();
  const parents = new Map(tags.map(({ id, parentId }) => [id, parentId]));
  // Matching any, another tag adds what it reaches; matching all, it narrows what the chosen
  // tags already leave.
  const tagBase = view.match === 'all' ? view : { ...view, tagIds: [] };
  for (const { tracker, tagIds } of filterEntries(entries, tagBase, search, tags)) {
    const reached = new Set<string>();
    for (const start of tracker.primaryTagId ? [tracker.primaryTagId, ...tagIds] : tagIds) {
      for (let id: string | null | undefined = start; id && !reached.has(id); id = parents.get(id))
        reached.add(id);
    }
    for (const id of reached) if (parents.has(id)) counted(byTag, id);
  }
  const energy = new Map<Energy, number>();
  for (const { tracker } of filterEntries(entries, { ...view, energy: [] }, search, tags))
    if (tracker.energy !== null) counted(energy, tracker.energy);
  const duration = new Map<DurationBand, number>();
  for (const { tracker } of filterEntries(entries, { ...view, duration: [] }, search, tags))
    if (tracker.durationMinutes !== null) counted(duration, durationBand(tracker.durationMinutes));
  return { tags: byTag, energy, duration };
}

export type CatalogGroup =
  | { kind: 'tag'; key: string; title: string; tag: Tag; entries: CatalogEntry[] }
  | { kind: 'noTag'; key: string; title: string; entries: CatalogEntry[] }
  | {
      kind: 'scheduleType';
      key: string;
      title: string;
      type: ScheduleType;
      entries: CatalogEntry[];
    }
  | { kind: 'priority'; key: string; title: string; priority: Priority; entries: CatalogEntry[] }
  /** By priority, the trackers with no schedule, whose priority weighs nothing. */
  | { kind: 'noSchedule'; key: string; title: string; entries: CatalogEntry[] };

export const NO_PRIMARY_TAG = 'No primary tag';

const SCHEDULE_TYPE_GROUPS: { type: ScheduleType; title: string }[] = [
  { type: 'relative', title: SCHEDULE_TYPE_TEXT.relative.name },
  { type: 'fixed_calendar', title: SCHEDULE_TYPE_TEXT.fixed_calendar.name },
  { type: 'usage', title: SCHEDULE_TYPE_TEXT.usage.name },
  { type: 'none', title: SCHEDULE_TYPE_TEXT.none.name },
];

const PRIORITY_GROUPS: { priority: Priority; title: string }[] = [
  { priority: 'high', title: 'High priority' },
  { priority: 'normal', title: 'Normal priority' },
  { priority: 'low', title: 'Low priority' },
];

/**
 * The entries in their groups, each once, in the order they came. By tag, a tracker goes under its
 * primary tag's root, the roots in the tree's order (`tags` as `useTags` gives them), and those
 * without one last. By priority, trackers with no schedule are under No schedule, last. Groups
 * with nothing in them are left out.
 */
export function groupEntries(
  entries: readonly CatalogEntry[],
  groupBy: Grouping,
  tags: readonly Tag[],
): CatalogGroup[] {
  if (groupBy === 'scheduleType') {
    return SCHEDULE_TYPE_GROUPS.map(({ type, title }) => ({
      kind: 'scheduleType' as const,
      key: type,
      title,
      type,
      entries: entries.filter(({ tracker }) => tracker.scheduleType === type),
    })).filter((group) => group.entries.length > 0);
  }
  if (groupBy === 'priority') {
    const scheduled = entries.filter(({ tracker }) => tracker.scheduleType !== 'none');
    const groups: CatalogGroup[] = PRIORITY_GROUPS.map(({ priority, title }) => ({
      kind: 'priority' as const,
      key: priority,
      title,
      priority,
      entries: scheduled.filter(({ tracker }) => tracker.priority === priority),
    }));
    // Priority only ranks what comes due, so these are apart from it, last.
    groups.push({
      kind: 'noSchedule',
      key: 'none',
      title: SCHEDULE_TYPE_TEXT.none.name,
      entries: entries.filter(({ tracker }) => tracker.scheduleType === 'none'),
    });
    return groups.filter((group) => group.entries.length > 0);
  }
  const byRoot = new Map<string, CatalogEntry[]>();
  const untagged: CatalogEntry[] = [];
  for (const entry of entries) {
    const { primaryTagId } = entry.tracker;
    const root = primaryTagId ? tagPath(tags, primaryTagId)[0] : undefined;
    // During a partial sync the tag may not be here yet.
    if (!root) {
      untagged.push(entry);
      continue;
    }
    const group = byRoot.get(root.id);
    if (group) group.push(entry);
    else byRoot.set(root.id, [entry]);
  }
  const groups: CatalogGroup[] = [];
  for (const tag of tags) {
    const group = byRoot.get(tag.id);
    if (group) groups.push({ kind: 'tag', key: tag.id, title: tag.name, tag, entries: group });
  }
  if (untagged.length) {
    groups.push({ kind: 'noTag', key: 'none', title: NO_PRIMARY_TAG, entries: untagged });
  }
  return groups;
}
