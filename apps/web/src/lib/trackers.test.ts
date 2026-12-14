import { createTrackerSchema, type TrackerSchedule } from '@bounce/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { completionCreateRequest, trackerCreateRequest } from './writeRequests';

const mocks = vi.hoisted(() => ({
  writes: [] as { collection: string; type: string; key: unknown; changes: object }[][],
  timeZone: 'Asia/Kathmandu',
}));
vi.mock('./auth', () => ({ getSignedInUser: () => ({ id: 'user-1' }) }));
vi.mock('./collections', async () => {
  const { createCollection, createTransaction, localOnlyCollectionOptions } = await import(
    '@tanstack/react-db'
  );
  const { completionSchema, tagSchema, trackerSchema, trackerTagSchema } = await import(
    '@bounce/shared'
  );
  const byId = { getKey: ({ id }: { id: string }) => id };
  const trackerTagKey = ({ trackerId, tagId }: { trackerId: string; tagId: string }) =>
    `${trackerId}:${tagId}`;
  return {
    homesCollection: { values: () => [{ timeZone: mocks.timeZone }] },
    trackersCollection: createCollection(
      localOnlyCollectionOptions({ ...byId, id: 'trackers', schema: trackerSchema }),
    ),
    completionsCollection: createCollection(
      localOnlyCollectionOptions({ ...byId, id: 'completions', schema: completionSchema }),
    ),
    tagsCollection: createCollection(
      localOnlyCollectionOptions({ ...byId, id: 'tags', schema: tagSchema }),
    ),
    trackerTagKey,
    trackerTagsCollection: createCollection(
      localOnlyCollectionOptions({
        id: 'trackerTags',
        schema: trackerTagSchema,
        getKey: trackerTagKey,
      }),
    ),
    write: (mutate: () => void) => {
      const transaction = createTransaction({
        mutationFn: async () => new Promise(() => {}),
        autoCommit: false,
      });
      transaction.mutate(mutate);
      mocks.writes.push(
        transaction.mutations.map(({ collection, type, key, changes }) => ({
          collection: collection.id,
          type,
          key,
          changes,
        })),
      );
      void transaction.commit();
      return transaction;
    },
  };
});
const { completionsCollection, trackersCollection, trackerTagsCollection } = await import(
  './collections'
);
const { createTag, deleteTag, updateTag, setSecondaryTag } = await import('./tags');
const {
  createTracker,
  deleteTracker,
  deleteTrackers,
  editTracker,
  editTrackers,
  removeTracker,
  removeTrackers,
  restoreTrackers,
  undoBulkEdit,
  rescheduleTracker,
  restoreTracker,
  saveNotes,
  updateTracker,
} = await import('./trackers');

const days: TrackerSchedule = { scheduleType: 'relative', schedule: { every: 14, unit: 'day' } };
const sundays: TrackerSchedule = {
  scheduleType: 'fixed_calendar',
  schedule: {
    frequency: 'weekly',
    interval: 1,
    anchor: '2026-01-01',
    startsOn: '1999-01-01',
    earlyDays: null,
    lateDays: null,
    weekdays: [0],
  },
};
const schedule = (id: string) => trackersCollection.get(id)!.schedule;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-30T20:00:00.000Z') });
  mocks.writes = [];
});

describe('a new tracker', () => {
  it('has the defaults, and its times are the device’s for now', () => {
    const id = createTracker({ ...days, name: ' Bed sheets ', priority: 'high' }, null);
    expect(trackersCollection.get(id)).toMatchObject({
      name: 'Bed sheets',
      notes: null,
      primaryTagId: null,
      ...days,
      leadDays: null,
      escalation: 'standard',
      priority: 'high',
      durationMinutes: null,
      energy: null,
      deletedAt: null,
      createdAt: '2026-11-30T20:00:00.000Z',
    });
    expect(mocks.writes).toHaveLength(1);
    expect(mocks.writes[0]!.map(({ collection, type }) => [collection, type])).toEqual([
      ['trackers', 'insert'],
    ]);
    createTrackerSchema.parse(trackersCollection.get(id));
  });

  it('is made with its Last Done entry in one write, the tracker first', () => {
    const id = createTracker({ ...sundays, name: 'Bins' }, '2026-11-22');
    expect(mocks.writes).toHaveLength(1);
    const [tracker, completion, ...rest] = mocks.writes[0]!;
    expect(rest).toEqual([]);
    expect(tracker).toMatchObject({ collection: 'trackers', type: 'insert', key: id });
    expect(completion).toMatchObject({ collection: 'completions', type: 'insert' });
    expect(trackerCreateRequest(tracker!.changes)).toMatchObject({ id, name: 'Bins' });
    expect(completionCreateRequest(completion!.changes)).toEqual({
      id: completion!.key,
      completedAt: '2026-11-22T06:15:00.000Z',
      timeKnown: false,
      completedOn: '2026-11-22',
      zone: 'Asia/Kathmandu',
      initial: true,
      kind: 'complete',
      note: null,
    });
    expect(completionsCollection.get(completion!.key as string)).toMatchObject({
      trackerId: id,
      dueOn: null,
      outsideWindow: false,
      completedBy: 'user-1',
    });
  });

  it('has its tags in the same write, after it and its Last Done entry', () => {
    const tagId = createTag('Quick');
    mocks.writes = [];
    const id = createTracker({ ...days, name: 'Bed sheets' }, '2026-11-22', [tagId, tagId]);
    expect(mocks.writes).toHaveLength(1);
    expect(mocks.writes[0]!.map(({ collection, type }) => [collection, type])).toEqual([
      ['trackers', 'insert'],
      ['completions', 'insert'],
      ['trackerTags', 'insert'],
    ]);
    expect(trackerTagsCollection.has(`${id}:${tagId}`)).toBe(true);
  });

  it('is tracked from the day after it was last done, or from the home’s today', () => {
    const done = createTracker({ ...sundays, name: 'Bins' }, '2026-11-22');
    expect(schedule(done)).toMatchObject({ startsOn: '2026-11-23' });
    const never = createTracker({ ...sundays, name: 'Bins' }, null);
    expect(schedule(never)).toMatchObject({ startsOn: '2026-12-01' });
  });
});

describe('an edit of a tracker', () => {
  it('changes only what it names', () => {
    const id = createTracker({ ...days, name: 'Bed sheets' }, null);
    updateTracker(id, { name: 'Sheets', energy: 'low' });
    expect(mocks.writes[1]).toMatchObject([
      { type: 'update', key: id, changes: { name: 'Sheets', energy: 'low' } },
    ]);
    expect(Object.keys(mocks.writes[1]![0]!.changes)).toEqual(['name', 'energy']);
  });

  it('saves its notes on their own, as nothing when they have no text, or writes nothing', () => {
    const id = createTracker({ ...days, name: 'Filter' }, null);
    const notes = [{ type: 'paragraph', content: [{ type: 'text', text: 'MERV 13', styles: {} }] }];
    expect(saveNotes(id, notes)).toBe(true);
    expect(mocks.writes[1]).toEqual([
      { collection: 'trackers', type: 'update', key: id, changes: { notes } },
    ]);
    // The same document, its fields in Postgres's order.
    const reordered = [
      { content: [{ styles: {}, text: 'MERV 13', type: 'text' }], type: 'paragraph' },
    ];
    expect(saveNotes(id, reordered)).toBe(false);
    expect(saveNotes(id, [{ type: 'paragraph', content: [] }])).toBe(true);
    expect(trackersCollection.get(id)!.notes).toBeNull();
    expect(saveNotes(id, [])).toBe(false);
    expect(saveNotes('gone', notes)).toBe(false);
    expect(mocks.writes).toHaveLength(3);
  });

  it('of its rule is tracked from today, and of its windows from where it was', () => {
    const id = createTracker({ ...sundays, name: 'Bins' }, '2026-11-01');
    const from = trackersCollection.get(id)!;
    const rule = sundays.schedule as object;
    rescheduleTracker(id, { ...sundays, schedule: { ...rule, lateDays: 1 } } as TrackerSchedule);
    expect(schedule(id)).toEqual({ ...from.schedule, lateDays: 1 });
    rescheduleTracker(id, { ...sundays, schedule: { ...rule, weekdays: [1] } } as TrackerSchedule);
    expect(schedule(id)).toEqual({ ...from.schedule, weekdays: [1], startsOn: '2026-12-01' });
    rescheduleTracker(id, days);
    expect(trackersCollection.get(id)).toMatchObject(days);
    vi.setSystemTime('2027-01-05T00:00:00.000Z');
    rescheduleTracker(id, sundays);
    expect(schedule(id)).toMatchObject({ startsOn: '2027-01-05' });
  });

  it('saves a form in one write with only what differs, or writes nothing', () => {
    const kept = createTag('Kept');
    const dropped = createTag('Dropped');
    const added = createTag('Added');
    const id = createTracker({ ...sundays, name: 'Bins' }, '2026-11-01', [kept, dropped]);
    const from = trackersCollection.get(id)!;
    mocks.writes = [];
    const { startsOn } = from.schedule as { startsOn: string };
    const unchanged = { ...sundays.schedule, startsOn } as object;
    expect(
      editTracker(id, {
        changes: { name: 'Bins', priority: 'normal' },
        schedule: { ...sundays, schedule: unchanged } as TrackerSchedule,
        tags: { added: [kept], removed: [added] },
      }),
    ).toBe(false);
    expect(mocks.writes).toEqual([]);

    expect(
      editTracker(id, {
        changes: { name: 'Bins', priority: 'high' },
        schedule: { ...sundays, schedule: { ...unchanged, lateDays: 2 } } as TrackerSchedule,
        tags: { added: [added], removed: [dropped] },
      }),
    ).toBe(true);
    expect(mocks.writes).toHaveLength(1);
    expect(mocks.writes[0]).toMatchObject([
      { collection: 'trackers', type: 'update', key: id },
      { collection: 'trackerTags', type: 'insert', key: `${id}:${added}` },
      { collection: 'trackerTags', type: 'delete', key: `${id}:${dropped}` },
    ]);
    expect(Object.keys(mocks.writes[0]![0]!.changes).sort()).toEqual(['priority', 'schedule']);
    expect(schedule(id)).toEqual({ ...from.schedule, lateDays: 2 });

    editTracker(id, { schedule: days });
    expect(trackersCollection.get(id)).toMatchObject(days);
    expect(editTracker('gone', { changes: { name: 'Gone' } })).toBe(false);
  });

  it('deletes, restores and removes it, keeping its completions until the server says', () => {
    const id = createTracker({ ...days, name: 'Bed sheets' }, '2026-11-01');
    deleteTracker(id);
    expect(trackersCollection.get(id)).toMatchObject({ deletedAt: '2026-11-30T20:00:00.000Z' });
    restoreTracker(id);
    expect(trackersCollection.get(id)).toMatchObject({ deletedAt: null });
    deleteTracker(id);
    removeTracker(id);
    expect(trackersCollection.has(id)).toBe(false);
    expect([...completionsCollection.values()].some(({ trackerId }) => trackerId === id)).toBe(
      true,
    );
  });
});

describe('a bulk edit', () => {
  const kinds = () =>
    mocks.writes.map((each) => each.map(({ collection, type }) => [collection, type]));

  it('changes only what differs on each tracker, in one write, and its Undo puts each back', () => {
    const shared = createTag('Shared');
    const extra = createTag('Extra');
    const a = createTracker({ ...days, name: 'A', priority: 'high', leadDays: 3 }, null, [shared]);
    const b = createTracker({ ...days, name: 'B', escalation: 'steep' }, null);
    mocks.writes = [];
    const undo = editTrackers([a, b, b, 'gone'], {
      changes: { priority: 'high', leadDays: null, primaryTagId: extra },
      tags: { added: [shared], removed: [extra] },
    });
    expect(kinds()).toEqual([
      [
        ['trackers', 'update'],
        ['trackers', 'update'],
        ['trackerTags', 'insert'],
      ],
    ]);
    expect(mocks.writes[0]![0]!.changes).toEqual({ leadDays: null, primaryTagId: extra });
    expect(mocks.writes[0]![1]!.changes).toEqual({ priority: 'high', primaryTagId: extra });
    expect(trackerTagsCollection.has(`${b}:${shared}`)).toBe(true);
    expect(undo).toEqual({
      fields: [
        { id: a, was: { leadDays: 3, primaryTagId: null } },
        { id: b, was: { priority: 'normal', primaryTagId: null } },
      ],
      added: [{ trackerId: b, tagId: shared }],
      removed: [],
    });

    mocks.writes = [];
    expect(undoBulkEdit(undo!)).toBe(true);
    expect(trackersCollection.get(a)).toMatchObject({
      priority: 'high',
      leadDays: 3,
      primaryTagId: null,
    });
    expect(trackersCollection.get(b)).toMatchObject({ priority: 'normal', escalation: 'steep' });
    expect(trackerTagsCollection.has(`${a}:${shared}`)).toBe(true);
    expect(trackerTagsCollection.has(`${b}:${shared}`)).toBe(false);
    expect(kinds()).toEqual([
      [
        ['trackers', 'update'],
        ['trackers', 'update'],
        ['trackerTags', 'delete'],
      ],
    ]);
    mocks.writes = [];
    expect(undoBulkEdit(undo!)).toBe(false);
    expect(mocks.writes).toEqual([]);
  });

  it('takes secondary tags away and puts them back, unless the tag is gone', () => {
    const kept = createTag('Kept');
    const gone = createTag('Gone');
    const a = createTracker({ ...days, name: 'A' }, null, [kept, gone]);
    const undo = editTrackers([a], { tags: { added: [], removed: [kept, gone] } })!;
    expect(undo.removed).toHaveLength(2);
    deleteTag(gone);
    undoBulkEdit(undo);
    expect(trackerTagsCollection.has(`${a}:${kept}`)).toBe(true);
    expect(trackerTagsCollection.has(`${a}:${gone}`)).toBe(false);
  });

  it('writes nothing when nothing differs', () => {
    const a = createTracker({ ...days, name: 'A' }, null);
    mocks.writes = [];
    expect(editTrackers([a], { changes: { priority: 'normal' } })).toBeNull();
    expect(editTrackers([], { changes: { priority: 'high' } })).toBeNull();
    expect(mocks.writes).toEqual([]);
  });

  it('deletes, restores and removes for good only the trackers it applies to, in one write each', () => {
    const a = createTracker({ ...days, name: 'A' }, null);
    const b = createTracker({ ...days, name: 'B' }, null);
    deleteTracker(b);
    mocks.writes = [];
    expect(deleteTrackers([a, b, 'gone'])).toEqual([a]);
    expect(trackersCollection.get(a)!.deletedAt).toBe('2026-11-30T20:00:00.000Z');
    expect(restoreTrackers([a, b])).toEqual([a, b]);
    expect(removeTrackers([a, b])).toEqual([]);
    expect(deleteTrackers([a])).toEqual([a]);
    expect(removeTrackers([a, b])).toEqual([a]);
    expect(trackersCollection.has(a)).toBe(false);
    expect(trackersCollection.has(b)).toBe(true);
    expect(kinds()).toEqual([
      [['trackers', 'update']],
      [
        ['trackers', 'update'],
        ['trackers', 'update'],
      ],
      [['trackers', 'update']],
      [['trackers', 'delete']],
    ]);
  });
});

describe('tags', () => {
  it('are made, renamed and deleted', () => {
    const id = createTag(' Quick ');
    updateTag(id, { name: 'Short' });
    deleteTag(id);
    expect(mocks.writes).toMatchObject([
      [{ collection: 'tags', type: 'insert', key: id, changes: { name: 'Quick' } }],
      [{ collection: 'tags', type: 'update', key: id, changes: { name: 'Short' } }],
      [{ collection: 'tags', type: 'delete', key: id }],
    ]);
  });

  it('are added to a tracker and removed from it once', () => {
    const trackerId = createTracker({ ...days, name: 'Bed sheets' }, null);
    const tagId = createTag('Quick');
    mocks.writes = [];
    setSecondaryTag(trackerId, tagId, false);
    setSecondaryTag(trackerId, tagId, true);
    setSecondaryTag(trackerId, tagId, true);
    expect(trackerTagsCollection.has(`${trackerId}:${tagId}`)).toBe(true);
    setSecondaryTag(trackerId, tagId, false);
    setSecondaryTag(trackerId, tagId, false);
    const key = `${trackerId}:${tagId}`;
    expect(mocks.writes).toMatchObject([
      [{ collection: 'trackerTags', type: 'insert', key, changes: { trackerId, tagId } }],
      [{ collection: 'trackerTags', type: 'delete', key }],
    ]);
  });
});
