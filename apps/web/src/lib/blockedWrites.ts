import {
  TAG_COLOR_CONFLICT,
  type Tag,
  tagSubtreeIds,
  tagWriteIssue,
  updateCompletionSchema,
} from '@bounce/shared';
import type { PendingMutation } from '@tanstack/react-db';

// Works out what a discarded change takes along. The later ones were made on top of it, so the server
// can refuse them without it. What goes and what stays: docs/sync.md, "Blocked changes".

/** A write in the outbox. */
export interface QueuedWrite {
  id: string;
  mutations: readonly PendingMutation[];
  metadata?: Record<string, unknown>;
}

/** What the server has, before anything that is queued. */
export interface ServerRows {
  tags: readonly Tag[];
  has: (collectionId: string, key: string) => boolean;
}

/** A change that needs the discarded one: all of it, or only what it does with a tag. */
export interface Need {
  writeId: string;
  mutation: PendingMutation;
  part: 'all' | 'tag' | 'place' | 'look';
}

export interface DiscardPlan {
  /** The changes to undo, by their write. One with none left goes too. */
  lost: ReadonlyMap<string, ReadonlySet<PendingMutation>>;
  /** What is left of the changes that lose a part, and the rows that later ones were made on. */
  revised: ReadonlyMap<PendingMutation, Pick<PendingMutation, 'original' | 'modified' | 'changes'>>;
  /** What to tell the user, in the order it was made. */
  needs: readonly Need[];
}

/** Whether a change has a request of its own, rather than being what another did to a completion. */
export const isRequested = ({ collection, type, changes }: PendingMutation) =>
  collection.id !== 'completions' ||
  type !== 'update' ||
  Object.keys(changes).some((field) => field in updateCompletionSchema.shape);

type Row = Record<string, unknown>;
type Tags = Map<string, Tag>;

/** The fields that a discard can leave as they were. */
const REVERTIBLE: Readonly<Record<string, readonly string[]>> = {
  trackers: ['primaryTagId'],
  tags: ['parentId', 'position', 'color', 'icon'],
};

/** What a reminder is set to. Its Undo makes a new one with the same. */
const REMINDER_SETTINGS = [
  'trackerId',
  'kind',
  'daysBefore',
  'time',
  'repeatDaily',
  'localAt',
  'timeZone',
];
const isSetAlike = (a: Row, b: Row) => REMINDER_SETTINGS.every((field) => a[field] === b[field]);

const keyOf = (mutation: PendingMutation) => String(mutation.key);
const rowOf = ({ type, original, modified }: PendingMutation) =>
  (type === 'delete' ? original : modified) as Row;
const branchOf = ({ metadata }: QueuedWrite) =>
  typeof metadata?.deleteTagBranch === 'string' ? metadata.deleteTagBranch : null;
const without = (row: object, fields: ReadonlySet<string>) =>
  Object.fromEntries(Object.entries(row).filter(([field]) => !fields.has(field)));

/** Does to the tags what the server does for a change. */
function applyTo(tags: Tags, mutation: PendingMutation, fields: object) {
  const key = keyOf(mutation);
  const before = tags.get(key);
  if (mutation.type === 'delete') tags.delete(key);
  else if (mutation.type === 'insert') tags.set(key, { ...mutation.modified, ...fields } as Tag);
  else if (before) tags.set(key, { ...before, ...fields });
}

function deleteBranch(tags: Tags, root: string) {
  if (!tags.has(root)) return;
  for (const id of tagSubtreeIds([...tags.values()], root)) tags.delete(id);
}

/**
 * Goes through the later changes in their order, by the rules of the server's routes: once with the
 * discarded one, as their user saw them, and once without. What only the second refuses is lost.
 */
export function planDiscard(
  discarded: QueuedWrite,
  later: readonly QueuedWrite[],
  server: ServerRows,
): DiscardPlan {
  const lost = new Map<string, Set<PendingMutation>>();
  const revised = new Map<
    PendingMutation,
    Pick<PendingMutation, 'original' | 'modified' | 'changes'>
  >();
  const needs: Need[] = [];
  /** The tags with the discarded change, and those without it. */
  const had: Tags = new Map(server.tags.map((tag) => [tag.id, tag]));
  const kept: Tags = new Map(had);
  /** Rows that will never be made, and those that will not be deleted after all. */
  const gone = new Set<string>();
  const back = new Set<string>();
  const backReminders: Row[] = [];
  /** Entries and reminders lost because the one they bring back was never removed. */
  const standIns = new Set<string>();
  /** The tags that only a queued change makes. */
  const madeHere = new Set<string>();
  /** By row, the fields that are as they were before a change that is lost. */
  const reverted = new Map<string, Row>();

  const nameOf = (collectionId: string, key: unknown) => `${collectionId}:${key}`;
  const isGone = (collectionId: string, key: unknown) => gone.has(nameOf(collectionId, key));
  const isTagGone = (id: unknown) => typeof id === 'string' && had.has(id) && !kept.has(id);
  /** What a field had before a change, as far as that stands. */
  const before = ({ globalKey, original }: PendingMutation, field: string) =>
    ({ ...(original as Row), ...reverted.get(globalKey) })[field];

  /** Notes what is so without a change. */
  function lose(mutation: PendingMutation) {
    const { collection, type, globalKey, original, changes } = mutation;
    const name = nameOf(collection.id, keyOf(mutation));
    if (type === 'insert' && !server.has(collection.id, keyOf(mutation))) gone.add(name);
    const isDeletion =
      type === 'delete' || (type === 'update' && Boolean((changes as Row).deletedAt));
    if (isDeletion && !(original as Row).deletedAt && (!gone.has(name) || standIns.has(name))) {
      back.add(name);
      if (collection.id === 'reminders') backReminders.push(original as Row);
    }
    if (type !== 'update') return;
    const fields = (REVERTIBLE[collection.id] ?? []).filter((field) => field in changes);
    if (fields.length === 0) return;
    const values = fields.map((field) => [field, before(mutation, field)]);
    reverted.set(globalKey, { ...reverted.get(globalKey), ...Object.fromEntries(values) });
  }

  /** What is left of a change without these fields, on a row as it is then. */
  function revise(mutation: PendingMutation, dropped: ReadonlySet<string>) {
    const { type, globalKey } = mutation;
    if (type === 'delete') return;
    const earlier = reverted.get(globalKey) ?? {};
    if (dropped.size === 0 && Object.keys(earlier).length === 0) return;
    const original = type === 'update' ? { ...mutation.original, ...earlier } : mutation.original;
    const left = [...dropped].map((field) => [
      field,
      type === 'update' ? (original as Row)[field] : null,
    ]);
    const values = Object.fromEntries(left);
    const changes: Row =
      type === 'update' ? without(mutation.changes, dropped) : { ...mutation.changes, ...values };
    const modified =
      type === 'update'
        ? { ...mutation.modified, ...earlier, ...changes, ...values }
        : { ...mutation.modified, ...values };
    // What this change still sets is what those after it were made on.
    const stands = new Set(Object.keys(changes).filter((field) => !dropped.has(field)));
    reverted.set(globalKey, { ...without(earlier, stands), ...values });
    revised.set(mutation, { original, modified, changes } as Pick<
      PendingMutation,
      'original' | 'modified' | 'changes'
    >);
  }

  /** The fields that the server would refuse a tag for, or null when it would refuse all of it. */
  function refusedOfTag(mutation: PendingMutation): Set<string> | null {
    const { type } = mutation;
    const key = keyOf(mutation);
    const dropped = new Set<string>();
    const isNew = type === 'insert';
    const [now, seen] = [kept.get(key), had.get(key)];
    if (!isNew && !now) return seen ? null : dropped;
    if (type === 'delete') return dropped;
    const fields = (isNew ? mutation.modified : mutation.changes) as Partial<Tag>;
    // Refused all the same, as over what another device did: the server says so.
    if (tagWriteIssue({ ...seen, ...fields } as Tag, [...had.values()])) return dropped;
    // A place among the tags of a parent that it does not have.
    if (!isNew && !('parentId' in fields) && seen?.parentId !== now?.parentId)
      if ('position' in fields) dropped.add('position');
    for (;;) {
      const candidate = { ...now, ...without(fields, dropped) } as Tag;
      if (isNew && dropped.has('color')) candidate.color = null;
      const issue = tagWriteIssue(candidate, [...kept.values()]);
      if (!issue) return dropped;
      const { size } = dropped;
      if (issue === TAG_COLOR_CONFLICT) dropped.add('color');
      else if (isNew) return null;
      else if ('parentId' in fields && !dropped.has('parentId')) {
        dropped.add('parentId').add('position');
        // Only a tag at the top has these, so it gave them up for the move.
        for (const field of ['color', 'icon'] as const)
          if (fields[field] === null) dropped.add(field);
      } else dropped.add('color').add('icon');
      if (dropped.size === size) return dropped;
    }
  }

  /** The same for any change. */
  function refusedOf(mutation: PendingMutation): Set<string> | null {
    const { collection, type, changes } = mutation;
    const row = rowOf(mutation);
    const key = keyOf(mutation);
    const none = new Set<string>();
    switch (collection.id) {
      case 'tags':
        return refusedOfTag(mutation);
      case 'trackers': {
        if (type !== 'insert' && isGone('trackers', key)) return null;
        // For good only what is deleted.
        if (type === 'delete') return back.has(nameOf('trackers', key)) ? null : none;
        const named = type === 'insert' ? row.primaryTagId : (changes as Row).primaryTagId;
        return isTagGone(named) ? new Set(['primaryTagId']) : none;
      }
      case 'trackerTags':
        if (isGone('trackers', row.trackerId) || isTagGone(row.tagId)) return null;
        return type === 'delete' && isGone('trackerTags', key) ? null : none;
      case 'completions':
        if (isGone('trackers', row.trackerId)) return null;
        // An Undo of a removal that never was would have the entry there twice.
        if (type === 'insert') {
          if (!row.restores || !back.has(nameOf('completions', row.restores))) return none;
          standIns.add(nameOf('completions', key));
          return null;
        }
        return isGone('completions', key) ? null : none;
      case 'reminders':
        if (isGone('trackers', row.trackerId)) return null;
        // As with an entry, or both would ring.
        if (type === 'insert') {
          if (!backReminders.some((each) => isSetAlike(each, row))) return none;
          standIns.add(nameOf('reminders', key));
          return null;
        }
        return isGone('reminders', key) ? null : none;
      default:
        return none;
    }
  }

  const partOf = (mutation: PendingMutation, dropped: ReadonlySet<string>): Need['part'] =>
    mutation.collection.id === 'trackers' ? 'tag' : dropped.has('position') ? 'place' : 'look';

  /** The deletion of a tag with all under it, of which only the tag itself is sent. */
  function planBranch(write: QueuedWrite, root: string, take: (each: PendingMutation) => void) {
    const { id: writeId, mutations } = write;
    const own = mutations.find((each) => each.collection.id === 'tags' && keyOf(each) === root);
    const deleted = new Set(
      mutations.filter(({ collection }) => collection.id === 'tags').map(keyOf),
    );
    const branchIn = (tags: Tags) =>
      tags.has(root) ? tagSubtreeIds([...tags.values()], root) : new Set<string>();
    const removed = branchIn(kept);
    const meant = branchIn(had);
    // One that had been moved out of the branch is in it again, and its user did not mean to delete it.
    // One that another device put there goes either way.
    const takesMore = [...removed].some((id) => had.has(id) && !meant.has(id) && !deleted.has(id));
    deleteBranch(had, root);
    if (takesMore || (madeHere.has(root) && !kept.has(root))) {
      for (const mutation of mutations) take(mutation);
      if (own) needs.push({ writeId, mutation: own, part: 'all' });
      return;
    }
    for (const mutation of mutations) {
      const { collection } = mutation;
      const row = rowOf(mutation);
      if (collection.id === 'trackers') {
        const had = String(before(mutation, 'primaryTagId'));
        if (isGone('trackers', keyOf(mutation)) || !removed.has(had)) take(mutation);
        else revise(mutation, new Set());
      } else if (!removed.has(collection.id === 'tags' ? keyOf(mutation) : String(row.tagId)))
        take(mutation);
      else if (collection.id === 'trackerTags' && isGone('trackers', row.trackerId)) take(mutation);
    }
    deleteBranch(kept, root);
  }
  const noteMade = ({ mutations }: QueuedWrite) => {
    for (const mutation of mutations)
      if (mutation.collection.id === 'tags' && mutation.type === 'insert')
        madeHere.add(keyOf(mutation));
  };

  noteMade(discarded);
  for (const mutation of discarded.mutations) lose(mutation);
  const discardedBranch = branchOf(discarded);
  if (discardedBranch) deleteBranch(had, discardedBranch);
  else
    for (const mutation of discarded.mutations)
      if (mutation.collection.id === 'tags') applyTo(had, mutation, mutation.changes);

  for (const write of later) {
    const { id: writeId, mutations } = write;
    noteMade(write);
    const out = new Set<PendingMutation>();
    const take = (mutation: PendingMutation) => {
      out.add(mutation);
      lose(mutation);
    };
    const branch = branchOf(write);
    if (branch) planBranch(write, branch, take);
    else {
      for (const mutation of mutations.filter(isRequested)) {
        const { collection, type } = mutation;
        const dropped = refusedOf(mutation);
        const left = dropped && Object.keys(without(mutation.changes, dropped)).length;
        const isLost = dropped === null || (type === 'update' && dropped.size > 0 && left === 0);
        if (dropped === null) needs.push({ writeId, mutation, part: 'all' });
        else if (dropped.size > 0)
          needs.push({ writeId, mutation, part: partOf(mutation, dropped) });
        if (isLost) take(mutation);
        else {
          revise(mutation, dropped);
          gone.delete(nameOf(collection.id, keyOf(mutation)));
          if ((mutation.changes as Row).deletedAt)
            back.delete(nameOf(collection.id, keyOf(mutation)));
        }
        if (collection.id !== 'tags') continue;
        applyTo(had, mutation, mutation.changes);
        if (!isLost) applyTo(kept, mutation, revised.get(mutation)?.changes ?? mutation.changes);
      }
      // What the server does by itself goes with the change that causes it.
      const isCauseLost = [...out].some(({ collection }) => collection.id === 'completions');
      for (const mutation of mutations)
        if (!isRequested(mutation) && (isCauseLost || isGone('completions', keyOf(mutation))))
          take(mutation);
    }
    if (out.size > 0) lost.set(writeId, out);
  }
  return { lost, revised, needs };
}
