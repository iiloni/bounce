import { uuidv7 } from 'uuidv7';
import { tagsCollection, trackerTagKey, trackerTagsCollection, write } from './collections';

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
