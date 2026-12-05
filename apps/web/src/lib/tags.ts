import {
  type Tag,
  type TrackerTag,
  tagSchema,
  tagSubtreeIds,
  tagTree,
  tagWriteIssue,
  type UpdateTag,
  updateTagSchema,
} from '@bounce/shared';
import { useLiveQuery } from '@tanstack/react-db';
import { useMemo } from 'react';
import { uuidv7 } from 'uuidv7';
import {
  tagsCollection,
  trackersCollection,
  trackerTagKey,
  trackerTagsCollection,
  useTrackers,
  write,
} from './collections';
import { siblingMove, trackersAffectedByTagDelete } from './tagTree';

const noTags: Tag[] = [];

/** The home's tags in tree order. */
export function useTags() {
  const { data = noTags, isLoading } = useLiveQuery((q) => q.from({ tag: tagsCollection }));
  const tags = useMemo(() => tagTree(data).map(({ tag }) => tag), [data]);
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

const noTrackerTags: TrackerTag[] = [];

/** Every tracker's secondary tag ids, from one query, for a list of many trackers. */
export function useTagIdsByTracker() {
  const { data = noTrackerTags, isLoading } = useLiveQuery((q) =>
    q.from({ trackerTag: trackerTagsCollection }),
  );
  const byTracker = useMemo(() => {
    const groups = new Map<string, string[]>();
    for (const { trackerId, tagId } of data) {
      const group = groups.get(trackerId);
      if (group) group.push(tagId);
      else groups.set(trackerId, [tagId]);
    }
    return groups;
  }, [data]);
  return { byTracker, isLoading };
}

/** How many trackers lose a tag when it and its branch are deleted, each counted once. */
export function useTagDeleteImpact(id: string | null) {
  const { trackers } = useTrackers();
  const { data: trackerTags = noTrackerTags } = useLiveQuery((q) =>
    q.from({ trackerTag: trackerTagsCollection }),
  );
  const { tags } = useTags();
  return useMemo(
    () => (id ? trackersAffectedByTagDelete(tags, trackers, trackerTags, id) : 0),
    [id, tags, trackers, trackerTags],
  );
}

/** Every tracker's secondary tags. */
export function useTrackerTags() {
  const { data = noTrackerTags, isLoading } = useLiveQuery((q) =>
    q.from({ trackerTag: trackerTagsCollection }),
  );
  return { trackerTags: data, isLoading };
}

function validate(tag: Tag) {
  const issue = tagWriteIssue(tag, [...tagsCollection.values()]);
  if (issue) throw new Error(issue);
}

export function createTag(
  name: string,
  fields: Partial<Pick<Tag, 'parentId' | 'color' | 'icon' | 'position'>> = {},
) {
  const now = new Date().toISOString();
  const tag = tagSchema.parse({
    id: uuidv7(),
    name,
    parentId: null,
    icon: null,
    color: null,
    position: null,
    ...fields,
    createdAt: now,
    updatedAt: now,
  });
  validate(tag);
  write(() => tagsCollection.insert(tag));
  return tag.id;
}

export function updateTag(id: string, fields: UpdateTag) {
  const current = tagsCollection.get(id);
  if (!current) throw new Error('Tag not found');
  const changes = updateTagSchema.parse(fields);
  if (changes.parentId !== undefined && changes.parentId !== current.parentId)
    changes.position ??= null;
  validate({ ...current, ...changes });
  return write(() =>
    tagsCollection.update(id, (draft) => {
      Object.assign(draft, changes);
    }),
  );
}

export function deleteTag(id: string) {
  if (!tagsCollection.has(id)) return;
  const removed = tagSubtreeIds([...tagsCollection.values()], id);
  // Only the selected root is sent. A descendant or tracker may have moved on another device.
  return write(
    () => {
      for (const tagId of removed) tagsCollection.delete(tagId);
      for (const tracker of trackersCollection.values()) {
        if (tracker.primaryTagId && removed.has(tracker.primaryTagId))
          trackersCollection.update(tracker.id, (draft) => {
            draft.primaryTagId = null;
          });
      }
      for (const assignment of trackerTagsCollection.values())
        if (removed.has(assignment.tagId)) trackerTagsCollection.delete(trackerTagKey(assignment));
    },
    { deleteTagBranch: id },
  );
}

export function setPrimaryTag(trackerId: string, tagId: string | null) {
  const tracker = trackersCollection.get(trackerId);
  if (!tracker) throw new Error('Tracker not found');
  if (tagId !== null && !tagsCollection.has(tagId)) throw new Error('Tag not found');
  if (tracker.primaryTagId === tagId) return;
  return write(() =>
    trackersCollection.update(trackerId, (draft) => {
      draft.primaryTagId = tagId;
    }),
  );
}

export function setSecondaryTag(trackerId: string, tagId: string, present: boolean) {
  const row = { trackerId, tagId };
  const key = trackerTagKey(row);
  if (trackerTagsCollection.has(key) === present) return;
  if (present && !tagsCollection.has(tagId)) throw new Error('Tag not found');
  return write(() => {
    if (present) trackerTagsCollection.insert(row);
    else trackerTagsCollection.delete(key);
  });
}

/**
 * Moves a tag `offset` places among its siblings. Usually only its own position changes; one
 * moved among siblings that were never ordered also orders those that stay ahead of it.
 */
export function moveTag(id: string, offset: number) {
  const moves = siblingMove([...tagsCollection.values()], id, offset);
  if (!moves.length) return;
  return write(() => {
    for (const [tagId, position] of moves)
      tagsCollection.update(tagId, (draft) => {
        draft.position = position;
      });
  });
}
