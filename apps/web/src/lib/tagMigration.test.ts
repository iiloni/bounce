import { expect, it } from 'vitest';
import { migrateTagWrites } from './tagMigration';

it('replays independent category and flat tag ids, field patches and transaction keys across the upgrade', () => {
  const id = '019bd4c0-0000-7000-8000-000000000001';
  const primaryTagId = 'f19bd4c0-0000-7000-8000-000000000001';
  const category = { id, name: 'Kitchen', icon: 'house', color: 'blue', position: 'a0' };
  const mutations = [
    {
      collectionId: 'categories',
      globalKey: `KEY::categories/${id}`,
      modified: category,
      changes: { name: 'Kitchen' },
    },
    { collectionId: 'tags', globalKey: `KEY::tags/${id}`, modified: { id, name: 'Quick' } },
    {
      collectionId: 'trackers',
      globalKey: `KEY::trackers/${id}`,
      modified: { id, categoryId: id },
      original: { id, categoryId: null },
      changes: { categoryId: id },
    },
  ];
  const migrated = migrateTagWrites(
    JSON.stringify({ mutations, keys: mutations.map((m) => m.globalKey) }),
  );
  expect(JSON.parse(migrated)).toEqual({
    mutations: [
      {
        collectionId: 'tags',
        globalKey: `KEY::tags/${primaryTagId}`,
        modified: { ...category, id: primaryTagId, parentId: null },
        changes: { name: 'Kitchen' },
      },
      {
        ...mutations[1],
        modified: { id, name: 'Quick', parentId: null, color: null, icon: null, position: null },
      },
      {
        ...mutations[2],
        modified: { id, primaryTagId },
        original: { id, primaryTagId: null },
        changes: { primaryTagId },
      },
    ],
    keys: [`KEY::tags/${primaryTagId}`, `KEY::tags/${id}`, `KEY::trackers/${id}`],
  });
  expect(migrateTagWrites(migrated)).toBe(migrated);
});

it('drops unsupported legacy icons while keeping the category and its other fields', () => {
  const id = '019bd4c0-0000-7000-8000-000000000002';
  const migrated = migrateTagWrites(
    JSON.stringify({
      mutations: [
        {
          type: 'insert',
          collectionId: 'categories',
          globalKey: `KEY::categories/${id}`,
          modified: { id, name: 'Car', icon: 'unknown-legacy-icon', color: 'red' },
        },
      ],
    }),
  );
  expect(JSON.parse(migrated)).toMatchObject({
    mutations: [{ collectionId: 'tags', modified: { name: 'Car', icon: null, color: 'red' } }],
    metadata: { legacyColorKeys: ['KEY::tags/f19bd4c0-0000-7000-8000-000000000002'] },
  });
  expect(migrateTagWrites(migrated)).toBe(migrated);
});
