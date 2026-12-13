import type { Tag } from '@bounce/shared';

/** A tag for the web app's tests: top-level unless given a parent. */
export function makeTag(
  id: string,
  name: string,
  parentId: string | null = null,
  fields: Partial<Tag> = {},
): Tag {
  return {
    id,
    name,
    parentId,
    icon: null,
    color: null,
    position: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...fields,
  };
}
