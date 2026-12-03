import { type Category, comparePositions, positionBetween } from '@bounce/shared';
import { uuidv7 } from 'uuidv7';
import { categoriesCollection, write } from './collections';

/**
 * Adds a category after the others and returns its id. Its times are placeholders until the
 * server's arrive.
 */
export function createCategory(
  name: string,
  { icon = null, color = null }: Partial<Pick<Category, 'icon' | 'color'>> = {},
) {
  const positions = [...categoriesCollection.values()].map(({ position }) => position);
  const now = new Date().toISOString();
  const category: Category = {
    id: uuidv7(),
    name,
    icon,
    color,
    position: positionBetween(positions.sort(comparePositions).at(-1) ?? null, null),
    createdAt: now,
    updatedAt: now,
  };
  write(() => categoriesCollection.insert(category));
  return category.id;
}

export function renameCategory(id: string, name: string) {
  return write(() =>
    categoriesCollection.update(id, (category) => {
      category.name = name;
    }),
  );
}

export function deleteCategory(id: string) {
  return write(() => categoriesCollection.delete(id));
}
