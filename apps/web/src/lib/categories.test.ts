import { type Category, compareCategories } from '@bounce/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  writes: [] as { type: string; key: unknown; changes: object }[][],
}));
vi.mock('./collections', async () => {
  const { createCollection, createTransaction, localOnlyCollectionOptions } = await import(
    '@tanstack/react-db'
  );
  const { categorySchema } = await import('@bounce/shared');
  return {
    categoriesCollection: createCollection(
      localOnlyCollectionOptions({
        id: 'categories',
        schema: categorySchema,
        getKey: ({ id }: { id: string }) => id,
      }),
    ),
    useTrackers: () => ({ trackers: [] }),
    write: (mutate: () => void) => {
      const transaction = createTransaction({
        mutationFn: async () => new Promise(() => {}),
        autoCommit: false,
      });
      transaction.mutate(mutate);
      mocks.writes.push(
        transaction.mutations.map(({ type, key, changes }) => ({ type, key, changes })),
      );
      void transaction.commit();
      return transaction;
    },
  };
});
const { categoriesCollection } = await import('./collections');
const { createCategory, deleteCategory, moveCategory, updateCategory } = await import(
  './categories'
);

const names = () =>
  [...categoriesCollection.values()].sort(compareCategories).map(({ name }) => name);

beforeEach(() => {
  mocks.writes = [];
});

function clear() {
  for (const id of [...categoriesCollection.keys()]) deleteCategory(String(id));
}

function fresh(...list: string[]) {
  const ids = list.map((name) => createCategory(name));
  mocks.writes = [];
  return ids;
}

describe('a category', () => {
  it('is added after the others, with its name trimmed', () => {
    const [first] = fresh('Kitchen');
    const id = createCategory(' Garden ', { color: 'green', icon: 'leaf' });
    expect(categoriesCollection.get(id)).toMatchObject({
      name: 'Garden',
      color: 'green',
      icon: 'leaf',
    });
    expect(
      compareCategories(categoriesCollection.get(first!)!, categoriesCollection.get(id)!),
    ).toBeLessThan(0);
  });

  it('sends only the fields that changed, and nothing when none did', () => {
    const id = createCategory('Car', { color: 'blue', icon: 'car' });
    mocks.writes = [];
    expect(updateCategory(id, { name: ' Car ', color: 'blue', icon: 'car' })).toBeNull();
    updateCategory(id, { name: 'Garage', color: 'blue', icon: null });
    expect(mocks.writes).toEqual([
      [{ type: 'update', key: id, changes: { name: 'Garage', icon: null } }],
    ]);
  });

  it('is deleted in one write', () => {
    const id = createCategory('Attic');
    mocks.writes = [];
    deleteCategory(id);
    expect(mocks.writes).toEqual([[expect.objectContaining({ type: 'delete', key: id })]]);
  });
});

describe('moving a category', () => {
  it('changes only its own position, and nothing past the ends', () => {
    clear();
    const [a, b, c] = fresh('A', 'B', 'C');
    moveCategory(c!, 0);
    expect(names()).toEqual(['C', 'A', 'B']);
    moveCategory(c!, 1);
    expect(names()).toEqual(['A', 'C', 'B']);
    moveCategory(a!, 9);
    expect(names()).toEqual(['C', 'B', 'A']);
    expect(mocks.writes.every((write) => write.length === 1)).toBe(true);
    expect(mocks.writes.flat().map(({ key }) => key)).toEqual([c, c, a]);
    mocks.writes = [];
    expect(moveCategory(c!, -1)).toBeNull();
    expect(moveCategory(b!, 1)).toBeNull();
    expect(mocks.writes).toEqual([]);
  });

  it('gives every category a fresh position when its neighbours share one', () => {
    clear();
    const [a, b, c] = fresh('A', 'B', 'C');
    // As two devices adding at once can leave them.
    const position = categoriesCollection.get(a!)!.position;
    categoriesCollection.update(b!, (draft: Category) => {
      draft.position = position;
    });
    mocks.writes = [];
    moveCategory(c!, 1);
    expect(names()).toEqual(['A', 'C', 'B']);
    expect(mocks.writes).toHaveLength(1);
    const positions = [...categoriesCollection.values()].map(({ position }) => position);
    expect(new Set(positions).size).toBe(3);
  });
});
