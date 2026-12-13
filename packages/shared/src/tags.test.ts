import { describe, expect, it } from 'vitest';
import {
  addTrackerTagSchema,
  createTagSchema,
  type Tag,
  tagPath,
  tagSubtreeIds,
  tagTree,
  tagWriteIssue,
  trackerTagColor,
  trackerTagSchema,
  updateTagSchema,
} from './tags';

const tag = {
  id: '01980000-0000-7000-8000-000000000001',
  name: 'Upstairs',
  parentId: null,
  icon: null,
  color: null,
  position: null,
};

it('trims tag names, and takes out what Postgres cannot store', () => {
  expect(createTagSchema.parse({ ...tag, name: ' Up\u0000stairs ' })).toEqual(tag);
  for (const name of ['', ' \u0000 ', 'x'.repeat(101), null]) {
    expect(createTagSchema.safeParse({ ...tag, name }).success).toBe(false);
  }
});

it('updates just the supplied fields', () => {
  expect(updateTagSchema.parse({ name: ' Garden ' })).toEqual({ name: 'Garden' });
  for (const changes of [{}, { id: tag.id }, { homeId: tag.id }, { name: 'Fine', id: tag.id }]) {
    expect(updateTagSchema.safeParse(changes).success).toBe(false);
  }
});

describe('ids', () => {
  it('are in lower case, as Postgres prints them', () => {
    const id = '01980000-ABCD-7000-8000-00000000000F';
    expect(createTagSchema.parse({ ...tag, id }).id).toBe(id.toLowerCase());
    expect(addTrackerTagSchema.parse({ tagId: id })).toEqual({ tagId: id.toLowerCase() });
    expect(trackerTagSchema.parse({ tagId: id, trackerId: id }).trackerId).toBe(id.toLowerCase());
  });

  it.each(['', 'upstairs', '01980000-0000-7000-8000', 1, null])('refuse %j', (id) => {
    expect(createTagSchema.safeParse({ ...tag, id }).success).toBe(false);
  });
});

const id = (n: number) => `0199a0a0-0000-7000-8000-${String(n).padStart(12, '0')}`;
const treeTag = (n: number, fields: Partial<Tag> = {}): Tag => ({
  id: id(n),
  name: `Tag ${n}`,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  position: null,
  parentId: null,
  icon: null,
  color: null,
  ...fields,
});
const root = treeTag(1, { name: 'Product', color: 'teal', icon: 'rocket' });
const child = treeTag(2, { name: 'Mobile', parentId: root.id });
const leaf = treeTag(3, { name: 'Android', parentId: child.id });
const tags = [root, child, leaf];

describe('tree operations ported from Catch', () => {
  it('refuses self/descendant moves, missing parents, child appearance and duplicate colors', () => {
    expect(tagWriteIssue({ ...root, parentId: leaf.id, color: null, icon: null }, tags)).toMatch(
      /own branch/,
    );
    expect(tagWriteIssue({ ...child, parentId: child.id }, tags)).toMatch(/own branch/);
    expect(tagWriteIssue({ ...child, parentId: id(80) }, tags)).toMatch(/Parent/);
    expect(tagWriteIssue({ ...child, color: 'red' }, tags)).toMatch(/top-level/);
    expect(tagWriteIssue(treeTag(4, { color: 'teal' }), tags)).toMatch(/already linked/);
    expect(tagWriteIssue(treeTag(4, { name: root.name }), tags)).toBeNull();
  });
  it('sorts siblings by name then id, and finds branches and paths', () => {
    expect(
      tagTree([leaf, treeTag(5, { name: root.name }), root, child]).map(({ tag }) => tag.id),
    ).toEqual([root.id, child.id, leaf.id, id(5)]);
    expect([...tagSubtreeIds(tags, child.id)]).toEqual([child.id, leaf.id]);
    expect(tagPath(tags, leaf.id).map((tag) => tag.name)).toEqual(['Product', 'Mobile', 'Android']);
  });
  it('uses manual positions within each sibling group and keeps unpositioned tags alphabetical', () => {
    const positionedRoot = treeTag(4, { name: 'Zebra', position: 'a1' });
    const positionedChild = treeTag(5, { name: 'Web', parentId: root.id, position: 'a0' });
    const earlyRoot = treeTag(6, { name: 'Alpha' });
    expect(
      tagTree([root, child, leaf, earlyRoot, positionedChild, positionedRoot]).map(
        ({ tag }) => tag.id,
      ),
    ).toEqual([positionedRoot.id, earlyRoot.id, root.id, positionedChild.id, child.id, leaf.id]);
  });
  it('handles deep trees iteratively and partial/cyclic snapshots without looping', () => {
    const deep = Array.from({ length: 12000 }, (_, n) =>
      treeTag(n + 1, { parentId: n ? id(n) : null }),
    );
    expect(tagPath(deep, id(12000))).toHaveLength(12000);
    expect(tagTree(deep)).toHaveLength(12000);
    expect(tagSubtreeIds(deep, id(1)).size).toBe(12000);
    expect(tagPath([{ ...root, parentId: child.id }, child], child.id)).toHaveLength(2);
    expect(tagTree([child, leaf])).toHaveLength(2);
  });
});
describe('tracker color helper', () => {
  const task = { primaryTagId: leaf.id };
  it('derives from the root and follows recolors and branch moves without rewriting tasks', () => {
    expect(trackerTagColor(task, tags)).toBe('teal');
    expect(trackerTagColor(task, [{ ...root, color: 'amber' }, child, leaf])).toBe('amber');
    const other = treeTag(4, { color: 'red' });
    expect(trackerTagColor(task, [root, { ...child, parentId: other.id }, leaf, other])).toBe(
      'red',
    );
  });
  it('returns no color for untagged, missing, incomplete and cyclic paths', () => {
    expect(trackerTagColor({ ...task, primaryTagId: null }, tags)).toBeNull();
    expect(trackerTagColor(task, [child, leaf])).toBeNull();
    expect(trackerTagColor(task, [{ ...root, parentId: leaf.id }, child, leaf])).toBeNull();
    expect(
      trackerTagColor(
        task,
        tags.map((tag) => ({ ...tag, color: null })),
      ),
    ).toBeNull();
  });
});
