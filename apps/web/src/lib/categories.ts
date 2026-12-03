import {
  type Category,
  compareCategories,
  comparePositions,
  positionBetween,
  positionsBetween,
} from '@bounce/shared';
import { useMemo } from 'react';
import { uuidv7 } from 'uuidv7';
import { categoriesCollection, useTrackers, write } from './collections';
import { countTrackersBy } from './trackerCounts';

type Appearance = Partial<Pick<Category, 'icon' | 'color'>>;

/**
 * Adds a category after the others and returns its id. Its times are placeholders until the
 * server's arrive.
 */
export function createCategory(name: string, { icon = null, color = null }: Appearance = {}) {
  const positions = [...categoriesCollection.values()].map(({ position }) => position);
  const now = new Date().toISOString();
  const category: Category = {
    id: uuidv7(),
    name: name.trim(),
    icon,
    color,
    position: positionBetween(positions.sort(comparePositions).at(-1) ?? null, null),
    createdAt: now,
    updatedAt: now,
  };
  write(() => categoriesCollection.insert(category));
  return category.id;
}

/** Changes only the fields that differ, so an edit elsewhere to another field stays. */
export function updateCategory(id: string, changes: Partial<Pick<Category, 'name'>> & Appearance) {
  const category = categoriesCollection.get(id);
  if (!category) return null;
  const name = changes.name?.trim();
  const fields = {
    ...(name !== undefined && name !== category.name && { name }),
    ...(changes.icon !== undefined && changes.icon !== category.icon && { icon: changes.icon }),
    ...(changes.color !== undefined &&
      changes.color !== category.color && { color: changes.color }),
  };
  if (Object.keys(fields).length === 0) return null;
  return write(() =>
    categoriesCollection.update(id, (draft) => {
      Object.assign(draft, fields);
    }),
  );
}

/**
 * Moves a category to `index` of the ordered list. It takes a position between its new
 * neighbours; when they share one, as two devices adding at once can leave them, every category
 * is given a fresh position in the same write.
 */
export function moveCategory(id: string, index: number) {
  const ordered = [...categoriesCollection.values()].sort(compareCategories);
  const from = ordered.findIndex((category) => category.id === id);
  if (from === -1) return null;
  const to = Math.max(0, Math.min(index, ordered.length - 1));
  if (to === from) return null;
  const [moving] = ordered.splice(from, 1);
  if (!moving) return null;
  ordered.splice(to, 0, moving);
  const before = ordered[to - 1]?.position ?? null;
  const after = ordered[to + 1]?.position ?? null;
  if (before === null || after === null || comparePositions(before, after) < 0) {
    const position = positionBetween(before, after);
    return write(() =>
      categoriesCollection.update(id, (draft) => {
        draft.position = position;
      }),
    );
  }
  const positions = positionsBetween(null, null, ordered.length);
  return write(() => {
    ordered.forEach((category, at) => {
      const position = positions[at];
      if (position === undefined || position === category.position) return;
      categoriesCollection.update(category.id, (draft) => {
        draft.position = position;
      });
    });
  });
}

/**
 * Its trackers stay, deleted ones too: the server takes the category off them, and until it
 * says so a category that is gone shows as none.
 */
export function deleteCategory(id: string) {
  return write(() => categoriesCollection.delete(id));
}

/** The trackers of each category, by its id. */
export function useCategoryTrackerCounts() {
  const { trackers } = useTrackers();
  return useMemo(
    () => countTrackersBy(trackers, ({ categoryId }) => (categoryId === null ? [] : [categoryId])),
    [trackers],
  );
}
