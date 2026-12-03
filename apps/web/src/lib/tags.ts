import type { Tag } from '@bounce/shared';
import { useLiveQuery } from '@tanstack/react-db';
import { useMemo } from 'react';
import { uuidv7 } from 'uuidv7';
import { tagsCollection, trackerTagKey, trackerTagsCollection, write } from './collections';

const noTags: Tag[] = [];

/** The home's tags by name. */
export function useTags() {
  const { data = noTags, isLoading } = useLiveQuery((q) => q.from({ tag: tagsCollection }));
  const tags = useMemo(
    () => [...data].sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1)),
    [data],
  );
  return { tags, isLoading };
}

const noTagIds: string[] = [];

/** The ids of the tags a tracker has. */
export function useTrackerTagIds(trackerId: string) {
  const { data, isLoading } = useLiveQuery((q) => q.from({ trackerTag: trackerTagsCollection }));
  const tagIds = useMemo(
    () => data?.filter((row) => row.trackerId === trackerId).map(({ tagId }) => tagId) ?? noTagIds,
    [data, trackerId],
  );
  return { tagIds, isLoading };
}

/** Adds a tag and returns its id. Its times are placeholders until the server's arrive. */
export function createTag(name: string) {
  const now = new Date().toISOString();
  const tag = { id: uuidv7(), name, createdAt: now, updatedAt: now };
  write(() => tagsCollection.insert(tag));
  return tag.id;
}

export function renameTag(id: string, name: string) {
  return write(() =>
    tagsCollection.update(id, (tag) => {
      tag.name = name;
    }),
  );
}

/** Its trackers stay. The rows that say they have it go with it once the server's arrive. */
export function deleteTag(id: string) {
  return write(() => tagsCollection.delete(id));
}

export function addTrackerTag(trackerId: string, tagId: string) {
  if (trackerTagsCollection.has(trackerTagKey({ trackerId, tagId }))) return;
  write(() => trackerTagsCollection.insert({ trackerId, tagId }));
}

export function removeTrackerTag(trackerId: string, tagId: string) {
  const key = trackerTagKey({ trackerId, tagId });
  if (!trackerTagsCollection.has(key)) return;
  write(() => trackerTagsCollection.delete(key));
}
