import type { Tag } from '@bounce/shared';
import { useLiveQuery } from '@tanstack/react-db';
import { useMemo } from 'react';
import { uuidv7 } from 'uuidv7';
import {
  tagsCollection,
  trackerTagKey,
  trackerTagsCollection,
  useTrackers,
  write,
} from './collections';
import { countTrackersBy } from './trackerCounts';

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
  const tag = { id: uuidv7(), name: name.trim(), createdAt: now, updatedAt: now };
  write(() => tagsCollection.insert(tag));
  return tag.id;
}

/** Answers null when the name is the one it has. */
export function renameTag(id: string, name: string) {
  const tag = tagsCollection.get(id);
  if (!tag || tag.name === name.trim()) return null;
  return write(() =>
    tagsCollection.update(id, (tag) => {
      tag.name = name.trim();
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

/** The trackers that have each tag, by its id. */
export function useTagTrackerCounts() {
  const { trackers } = useTrackers();
  const { data } = useLiveQuery((q) => q.from({ trackerTag: trackerTagsCollection }));
  return useMemo(() => {
    const tagIds = new Map<string, string[]>();
    for (const { trackerId, tagId } of data ?? []) {
      tagIds.set(trackerId, [...(tagIds.get(trackerId) ?? []), tagId]);
    }
    return countTrackersBy(trackers, ({ id }) => tagIds.get(id) ?? []);
  }, [trackers, data]);
}
