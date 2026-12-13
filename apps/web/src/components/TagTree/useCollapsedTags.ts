import { z } from 'zod';
import { readPreference, usePersistentState, writePreference } from '@/lib/storage';

/**
 * One device-wide set of collapsed tag branches, shared by every tag tree (the tracker form's
 * picker and Settings' tags). Tag ids are UUIDs, so the homes of different accounts never
 * collide in it.
 */
export const COLLAPSED_TAGS_KEY = 'bounce-tag-tree-collapsed';
const collapsedTagsSchema = z.array(z.string());

/**
 * How many collapsed branches a device remembers. Ids of deleted tags are never pruned, since
 * one tree cannot tell a deleted tag from another account's; the oldest choices drop first.
 */
export const COLLAPSED_TAGS_LIMIT = 500;

/** Collapses an expanded branch or expands a collapsed one, remembered across reloads. */
function toggleCollapsedTag(id: string) {
  const ids = readPreference(COLLAPSED_TAGS_KEY, collapsedTagsSchema, []);
  const next = ids.filter((stored) => stored !== id);
  if (next.length === ids.length) next.push(id);
  writePreference(COLLAPSED_TAGS_KEY, next.slice(-COLLAPSED_TAGS_LIMIT));
}

/** The tag branches collapsed on this device; mounted trees follow each other's changes. */
export function useCollapsedTags(): [ReadonlySet<string>, (id: string) => void] {
  const [ids] = usePersistentState(COLLAPSED_TAGS_KEY, collapsedTagsSchema, []);
  return [new Set(ids), toggleCollapsedTag];
}
