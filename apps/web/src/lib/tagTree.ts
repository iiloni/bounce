import {
  compareTags,
  positionBetween,
  positionsBetween,
  type Tag,
  type Tracker,
  type TrackerTag,
  tagSubtreeIds,
  tagTree,
} from '@bounce/shared';

/** Throw's index: reuses hierarchy data across search and collapse changes, not per row. */
export function indexTagTree(tags: readonly Tag[]) {
  const byId = new Map(tags.map((tag) => [tag.id, tag]));
  const parents = new Set(tags.flatMap((tag) => (tag.parentId ? [tag.parentId] : [])));
  const rows = tagTree(tags);
  const paths = new Map<string, readonly Tag[]>();
  function pathFor(id: string): readonly Tag[] {
    const cached = paths.get(id);
    if (cached) return cached;
    const path: Tag[] = [];
    const seen = new Set<string>();
    let current = byId.get(id);
    while (current && !seen.has(current.id)) {
      seen.add(current.id);
      path.push(current);
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }
    path.reverse();
    // Bound retained path memory when scrolling through an extremely deep tree.
    if (paths.size >= 128) paths.delete(paths.keys().next().value!);
    paths.set(id, path);
    return path;
  }
  function visibleRows(query: string, collapsed: ReadonlySet<string>) {
    const ancestry: { hidden: boolean; collapsed: boolean; matches: boolean }[] = [];
    return rows.filter(({ tag, depth }) => {
      const parent = ancestry[depth - 1];
      const hidden = !!parent && (parent.hidden || parent.collapsed);
      const matches = !!parent?.matches || tag.name.toLowerCase().includes(query);
      ancestry[depth] = { hidden, matches, collapsed: collapsed.has(tag.id) };
      return query ? matches : !hidden;
    });
  }
  return { pathFor, visibleRows, hasChildren: (id: string) => parents.has(id) };
}

/**
 * The trackers that lose a tag when it and its branch are deleted: those whose primary tag or
 * one of whose secondary tags is in the branch, each counted once. Deleted trackers are left
 * out, as nobody sees them.
 */
export function trackersAffectedByTagDelete(
  tags: readonly Pick<Tag, 'id' | 'parentId'>[],
  trackers: readonly Pick<Tracker, 'id' | 'primaryTagId' | 'deletedAt'>[],
  trackerTags: readonly TrackerTag[],
  id: string,
) {
  const branch = tagSubtreeIds(tags, id);
  const affected = new Set<string>();
  for (const tracker of trackers)
    if (tracker.primaryTagId && branch.has(tracker.primaryTagId)) affected.add(tracker.id);
  for (const row of trackerTags) if (branch.has(row.tagId)) affected.add(row.trackerId);
  const live = new Set(trackers.filter((tracker) => !tracker.deletedAt).map(({ id }) => id));
  return [...affected].filter((trackerId) => live.has(trackerId)).length;
}

/** A tag's siblings, itself included, in the order they show. */
export function siblingsOf(tags: readonly Tag[], id: string) {
  const tag = tags.find((each) => each.id === id);
  if (!tag) return [];
  const present = new Set(tags.map(({ id }) => id));
  // A tag whose parent has not synced yet shows at the top level, as `tagTree` puts it.
  const level = (each: Tag) =>
    each.parentId !== null && present.has(each.parentId) ? each.parentId : null;
  return tags.filter((each) => level(each) === level(tag)).sort(compareTags);
}

/**
 * The positions that move a tag `offset` places among its siblings, as `[id, position]`
 * pairs. Siblings without a position sort after the rest by name, so moving one among them
 * gives it, and those that must stay ahead of it, positions in their order. Every other row
 * keeps its own, so a move writes as few rows as it can.
 */
export function siblingMove(tags: readonly Tag[], id: string, offset: number) {
  const siblings = siblingsOf(tags, id);
  const from = siblings.findIndex((tag) => tag.id === id);
  const to = Math.max(0, Math.min(siblings.length - 1, from + offset));
  if (from < 0 || from === to) return [];
  const order = siblings.filter((tag) => tag.id !== id);
  order.splice(to, 0, siblings[from]!);
  const after = order[to + 1]?.position ?? null;
  const before = order[to - 1];
  if (!before || before.position !== null)
    return [[id, positionBetween(before?.position ?? null, after)] as const];
  // The rows ahead of it from the first one without a position need one too.
  const first = order.findIndex((tag) => tag.position === null);
  const placed = order.slice(first, to + 1);
  const positions = positionsBetween(order[first - 1]?.position ?? null, null, placed.length);
  return placed.map((tag, index) => [tag.id, positions[index]!] as const);
}
