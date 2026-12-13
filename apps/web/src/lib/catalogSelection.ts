/**
 * The catalog's multi-select: which trackers are chosen for a bulk action, and the one a range
 * runs from. A selection outlives a search or filter that hides some of it, so trackers can be
 * gathered across several searches; it never holds a tracker that is deleted or gone.
 */
export interface Selection {
  ids: ReadonlySet<string>;
  /** The tracker last toggled, where Shift extends a range from. */
  anchor: string | null;
}

export const NO_SELECTION: Selection = { ids: new Set(), anchor: null };

/** Adds the tracker, or takes it away, and makes it the anchor. */
export function toggle({ ids }: Selection, id: string): Selection {
  const next = new Set(ids);
  if (!next.delete(id)) next.add(id);
  return { ids: next, anchor: id };
}

/**
 * Adds every tracker from the anchor to this one, in the order they are shown, keeping the
 * anchor. Without an anchor that is shown, it toggles the tracker instead.
 */
export function selectRange(selection: Selection, shown: readonly string[], id: string): Selection {
  const from = selection.anchor === null ? -1 : shown.indexOf(selection.anchor);
  const to = shown.indexOf(id);
  if (from === -1 || to === -1) return toggle(selection, id);
  const next = new Set(selection.ids);
  for (const each of shown.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(each);
  return { ids: next, anchor: selection.anchor };
}

/** Adds every tracker shown to what is selected already. */
export function selectAll(selection: Selection, shown: readonly string[]): Selection {
  if (shown.every((id) => selection.ids.has(id))) return selection;
  return { ids: new Set([...selection.ids, ...shown]), anchor: selection.anchor };
}

/** Lets go of what is no longer `present`. The same selection when nothing went. */
export function keepPresent(selection: Selection, present: ReadonlySet<string>): Selection {
  if ([...selection.ids].every((id) => present.has(id))) return selection;
  const ids = new Set([...selection.ids].filter((id) => present.has(id)));
  const anchor = selection.anchor !== null && ids.has(selection.anchor) ? selection.anchor : null;
  return ids.size === 0 ? NO_SELECTION : { ids, anchor };
}

/**
 * The value every one of `values` shares, or `MIXED` when they differ, which a bulk editor
 * shows as neither.
 */
export const MIXED = Symbol('mixed');
export function sharedValue<T>(values: readonly T[]): T | typeof MIXED {
  const [first, ...rest] = values;
  return rest.every((value) => value === first) ? (first as T) : MIXED;
}
