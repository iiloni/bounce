import type { PendingMutation } from '@tanstack/react-db';
import { describe, expect, it } from 'vitest';
import { planDiscard, type QueuedWrite } from './blockedWrites';

// The table in docs/sync.md, "Blocked changes", row by row.

type Row = Record<string, unknown>;

function change(collection: string, type: PendingMutation['type'], row: Row, changes: Row = {}) {
  const key = collection === 'trackerTags' ? `${row.trackerId}:${row.tagId}` : row.id;
  return {
    collection: { id: collection },
    type,
    key,
    globalKey: `${collection}/${key}`,
    original: type === 'insert' ? {} : row,
    modified: { ...row, ...changes },
    changes: type === 'insert' ? row : changes,
  } as unknown as PendingMutation;
}
let writes = 0;
const write = (...mutations: PendingMutation[]): QueuedWrite => ({
  id: `write-${++writes}`,
  mutations,
});
const deleteBranch = (root: string, ...mutations: PendingMutation[]): QueuedWrite => ({
  ...write(...mutations),
  metadata: { deleteTagBranch: root },
});

const tag = (id: string, fields: Row = {}) => ({
  id,
  name: id,
  parentId: null,
  icon: null,
  color: null,
  position: null,
  ...fields,
});
const tracker = (id: string, fields: Row = {}) => ({
  id,
  name: id,
  primaryTagId: null,
  deletedAt: null,
  ...fields,
});
const under = (id: string, fields: Row = {}) => ({ id, trackerId: 'filter', ...fields });

/** What goes, by write and row, and what is left of what stays. */
function plan(
  discarded: QueuedWrite,
  later: QueuedWrite[],
  tags: Row[] = [],
  arrived: string[] = [],
) {
  const { lost, revised, needs } = planDiscard(discarded, later, {
    tags: tags as never,
    has: (collection, key) => arrived.includes(`${collection}/${key}`),
  });
  const place = (id: string) => later.findIndex((each) => each.id === id);
  return {
    lost: [...lost].flatMap(([id, out]) =>
      [...out].map(({ globalKey }) => `${place(id)} ${globalKey}`),
    ),
    told: needs.map(({ writeId, mutation, part }) =>
      [place(writeId), mutation.globalKey, ...(part === 'all' ? [] : [part])].join(' '),
    ),
    changes: later.flatMap(({ mutations }) =>
      mutations.filter((each) => revised.has(each)).map((each) => revised.get(each)?.changes),
    ),
    rows: later.flatMap(({ mutations }) =>
      mutations.filter((each) => revised.has(each)).map((each) => revised.get(each)?.modified),
    ),
  };
}
const nothing = { lost: [], told: [], changes: [], rows: [] };

describe('a new tracker that is discarded', () => {
  const made = () => write(change('trackers', 'insert', tracker('filter')));

  it.each([
    ['an edit of it', change('trackers', 'update', tracker('filter'), { name: 'Filter' })],
    ['its deletion', change('trackers', 'update', tracker('filter'), { deletedAt: 'now' })],
    ['its removal for good', change('trackers', 'delete', tracker('filter', { deletedAt: 'now' }))],
    ['a Bounce', change('completions', 'insert', under('tap'))],
    ['an edit of a Bounce', change('completions', 'update', under('tap'), { note: 'Late' })],
    ['an Undo', change('completions', 'delete', under('tap'))],
    ['a tag', change('trackerTags', 'insert', { trackerId: 'filter', tagId: 'quick' })],
    ['a tag taken off', change('trackerTags', 'delete', { trackerId: 'filter', tagId: 'quick' })],
    ['a reminder', change('reminders', 'insert', under('ring'))],
    ['a Snooze', change('reminders', 'update', under('ring'), { snoozedUntil: 'later' })],
    ['a reminder removed', change('reminders', 'delete', under('ring'))],
  ])('takes %s along', (_, mutation) => {
    const row = `0 ${mutation.globalKey}`;
    expect(plan(made(), [write(mutation)], [tag('quick')])).toMatchObject({
      lost: [row],
      told: [row],
    });
  });

  it('leaves what is about another', () => {
    const later = [
      write(change('trackers', 'insert', tracker('lamp'))),
      write(change('completions', 'insert', { id: 'tap', trackerId: 'lamp' })),
      write(change('trackerTags', 'insert', { trackerId: 'lamp', tagId: 'quick' })),
      write(change('reminders', 'insert', { id: 'ring', trackerId: 'lamp' })),
      write(change('tags', 'insert', tag('attic'))),
      write(change('homes', 'update', { id: 'home' }, { timeZone: 'UTC' })),
      write(change('userSettings', 'update', { id: 'me' }, { sound: false })),
    ];
    expect(plan(made(), later, [tag('quick')])).toEqual(nothing);
  });

  it('takes only its own part of a write that changes several', () => {
    const edits = write(
      change('trackers', 'update', tracker('filter'), { priority: 'high' }),
      change('trackers', 'update', tracker('lamp'), { priority: 'high' }),
    );
    expect(plan(made(), [edits]).lost).toEqual(['0 trackers/filter']);
  });

  it('takes nothing along that the server has after all, as when its answer was lost', () => {
    const later = [write(change('completions', 'insert', under('tap')))];
    expect(plan(made(), later, [], ['trackers/filter'])).toEqual(nothing);
  });
});

describe('a Bounce that is discarded', () => {
  const made = () => write(change('completions', 'insert', under('tap')));
  const target = (id: string) =>
    change('completions', 'update', under(id), { dueOn: '2026-12-01', outsideWindow: false });

  it('takes its note and its Undo along, with what they did to others, which nobody is told', () => {
    const later = [
      write(change('completions', 'update', under('tap'), { note: 'Late' }), target('older')),
      write(change('completions', 'delete', under('tap')), target('older')),
    ];
    expect(plan(made(), later)).toMatchObject({
      lost: [
        '0 completions/tap',
        '0 completions/older',
        '1 completions/tap',
        '1 completions/older',
      ],
      told: ['0 completions/tap', '1 completions/tap'],
    });
  });

  it('leaves a later one, but for what that did to it', () => {
    const later = [
      write(change('completions', 'insert', under('next')), target('tap'), target('older')),
    ];
    expect(plan(made(), later)).toMatchObject({ lost: ['0 completions/tap'], told: [] });
  });
});

describe('a removed Bounce whose removal is discarded', () => {
  const removed = () => write(change('completions', 'delete', under('tap')));
  const again = (id: string, restores: string) =>
    change('completions', 'insert', under(id, { restores }));

  it('takes its Undo along, or the entry would be there twice', () => {
    const later = [
      write(again('second', 'tap')),
      write(change('completions', 'update', under('second'), { note: 'Late' })),
      write(change('completions', 'delete', under('second'))),
      write(again('third', 'second')),
      write(change('completions', 'insert', under('next'))),
    ];
    expect(plan(removed(), later).lost).toEqual([
      '0 completions/second',
      '1 completions/second',
      '2 completions/second',
      '3 completions/third',
    ]);
  });
});

describe('a removed reminder whose removal is discarded', () => {
  const due = { kind: 'due', daysBefore: 1, time: '09:00', repeatDaily: false };
  const removed = () => write(change('reminders', 'delete', under('ring', due)));

  it('takes its Undo along, or two would ring', () => {
    const later = [
      write(change('reminders', 'insert', under('second', due))),
      write(change('reminders', 'update', under('second', due), { time: '10:00' })),
      write(change('reminders', 'insert', under('other', { ...due, daysBefore: 2 }))),
      write(change('reminders', 'insert', { ...under('elsewhere', due), trackerId: 'lamp' })),
    ];
    expect(plan(removed(), later).told).toEqual(['0 reminders/second', '1 reminders/second']);
  });
});

describe('a deleted tracker whose deletion is discarded', () => {
  const deleted = () =>
    write(change('trackers', 'update', tracker('filter'), { deletedAt: 'now' }));
  const forGood = () => change('trackers', 'delete', tracker('filter', { deletedAt: 'now' }));

  it('is not removed for good, which the server would not do', () => {
    expect(plan(deleted(), [write(forGood())]).told).toEqual(['0 trackers/filter']);
  });

  it('is, when it was deleted once more', () => {
    const later = [
      write(
        change('trackers', 'update', tracker('filter', { deletedAt: 'now' }), { deletedAt: null }),
      ),
      write(change('trackers', 'update', tracker('filter'), { deletedAt: 'later' })),
      write(forGood()),
    ];
    expect(plan(deleted(), later)).toEqual(nothing);
  });
});

describe('a new tag that is discarded', () => {
  const made = (fields: Row = {}) => write(change('tags', 'insert', tag('attic', fields)));
  const garden = tag('garden', { color: 'green', icon: 'leaf', position: 'a1' });

  it('takes the tags under it along at any depth, with their edits', () => {
    const later = [
      write(change('tags', 'insert', tag('shelf', { parentId: 'attic' }))),
      write(change('tags', 'insert', tag('box', { parentId: 'shelf' }))),
      write(change('tags', 'update', tag('box', { parentId: 'shelf' }), { name: 'Crate' })),
      write(change('tags', 'insert', tag('shed', { parentId: 'garden' }))),
    ];
    const lost = ['0 tags/shelf', '1 tags/box', '2 tags/box'];
    expect(plan(made(), later, [garden])).toMatchObject({ lost, told: lost, changes: [] });
  });

  it('leaves a new tracker, without the tag', () => {
    const later = [
      write(
        change('trackers', 'insert', tracker('filter', { primaryTagId: 'attic' })),
        change('trackerTags', 'insert', { trackerId: 'filter', tagId: 'attic' }),
        change('trackerTags', 'insert', { trackerId: 'filter', tagId: 'garden' }),
      ),
      write(
        change('trackers', 'update', tracker('filter', { primaryTagId: 'attic' }), { name: 'F' }),
      ),
    ];
    expect(plan(made(), later, [garden])).toEqual({
      lost: ['0 trackerTags/filter:attic'],
      told: ['0 trackers/filter tag', '0 trackerTags/filter:attic'],
      changes: [tracker('filter'), { name: 'F' }],
      rows: [tracker('filter'), tracker('filter', { name: 'F' })],
    });
  });

  it('leaves an edited tracker the tag it had, and the rest of the edit', () => {
    const had = tracker('filter', { primaryTagId: 'garden' });
    const named = tracker('filter', { primaryTagId: 'attic' });
    const later = [
      write(change('trackers', 'update', had, { primaryTagId: 'attic', name: 'F' })),
      write(change('trackers', 'update', named, { priority: 'high' })),
      write(change('trackers', 'update', named, { primaryTagId: null })),
      write(change('trackers', 'update', tracker('filter'), { primaryTagId: 'attic' })),
    ];
    expect(plan(made(), later, [garden])).toMatchObject({
      lost: ['3 trackers/filter'],
      told: ['0 trackers/filter tag', '3 trackers/filter tag'],
      changes: [{ name: 'F' }, { priority: 'high' }, { primaryTagId: null }],
      rows: [
        { primaryTagId: 'garden', name: 'F' },
        { primaryTagId: 'garden', priority: 'high' },
        { primaryTagId: null },
      ],
    });
  });

  it('leaves a tag that was moved under it where it was, with its look', () => {
    const moved = { parentId: 'attic', position: null, color: null, icon: null };
    const later = [
      write(change('tags', 'update', garden, { ...moved, name: 'Yard' })),
      write(change('tags', 'update', { ...garden, ...moved }, { position: 'a5' })),
      write(change('tags', 'update', { ...garden, ...moved }, { name: 'Plot' })),
    ];
    expect(plan(made(), later, [garden])).toMatchObject({
      lost: ['1 tags/garden'],
      told: ['0 tags/garden place', '1 tags/garden place'],
      changes: [{ name: 'Yard' }, { name: 'Plot' }],
      rows: [
        { ...garden, name: 'Yard' },
        { ...garden, name: 'Plot' },
      ],
    });
  });

  it('takes its own deletion along, and leaves what that had taken off', () => {
    const later = [
      write(
        change('trackers', 'update', tracker('filter', { primaryTagId: 'garden' }), {
          primaryTagId: 'attic',
        }),
      ),
      deleteBranch(
        'attic',
        change('tags', 'delete', tag('attic')),
        change('trackers', 'update', tracker('filter', { primaryTagId: 'attic' }), {
          primaryTagId: null,
        }),
      ),
    ];
    expect(plan(made(), later, [garden])).toMatchObject({
      lost: ['0 trackers/filter', '1 tags/attic', '1 trackers/filter'],
      told: ['0 trackers/filter tag', '1 tags/attic'],
    });
  });

  it('leaves the deletion of the tag it is under, but for what that did to it', () => {
    const branch = deleteBranch(
      'garden',
      change('tags', 'delete', garden),
      change('tags', 'delete', tag('attic', { parentId: 'garden' })),
      change('trackerTags', 'delete', { trackerId: 'lamp', tagId: 'garden' }),
      change('trackers', 'update', tracker('lamp', { primaryTagId: 'garden' }), {
        primaryTagId: null,
      }),
    );
    expect(plan(made({ parentId: 'garden' }), [branch], [garden])).toMatchObject({
      lost: ['0 tags/attic'],
      told: [],
    });
  });
});

describe('an edit of a tag that is discarded', () => {
  const garden = tag('garden', { color: 'green' });

  it('leaves its color to it, so that a later tag has none', () => {
    const recolored = write(change('tags', 'update', garden, { color: 'red' }));
    const later = [
      write(change('tags', 'insert', tag('attic', { color: 'green' }))),
      write(change('tags', 'insert', tag('shelf', { parentId: 'attic' }))),
    ];
    expect(plan(recolored, later, [garden])).toMatchObject({
      lost: [],
      told: ['0 tags/attic look'],
      changes: [{ id: 'attic', color: null }],
    });
  });

  it('leaves it where it was, and a tag that would then be under itself too', () => {
    const [shed, box] = [tag('shed', { parentId: 'garden' }), tag('box', { parentId: 'garden' })];
    const moved = write(change('tags', 'update', shed, { parentId: null, position: null }));
    const later = [
      write(change('tags', 'update', garden, { parentId: 'shed', position: null, color: null })),
      write(change('tags', 'update', { ...shed, parentId: null }, { color: 'red', name: 'Hut' })),
      write(change('tags', 'update', box, { name: 'Crate' })),
    ];
    expect(plan(moved, later, [garden, shed, box])).toMatchObject({
      lost: ['0 tags/garden'],
      told: ['0 tags/garden place', '1 tags/shed look'],
      changes: [{ name: 'Hut' }],
    });
  });

  it('takes along the deletion of a tag that it was moved out of, which would delete it', () => {
    const shed = tag('shed', { parentId: 'garden' });
    const moved = write(change('tags', 'update', shed, { parentId: null, position: null }));
    const branch = deleteBranch('garden', change('tags', 'delete', garden));
    expect(plan(moved, [branch], [garden, shed])).toMatchObject({
      lost: ['0 tags/garden'],
      told: ['0 tags/garden'],
    });
  });

  it('leaves the deletion of a tag that another device has put one under', () => {
    const renamed = write(change('trackers', 'update', tracker('filter'), { name: 'Lint' }));
    const branch = deleteBranch('garden', change('tags', 'delete', garden));
    const shed = tag('shed', { parentId: 'garden' });
    expect(plan(renamed, [branch], [garden, shed])).toEqual(nothing);
  });

  it('leaves to the server what that refuses anyway, over what another device did', () => {
    const renamed = write(change('tags', 'update', garden, { name: 'Yard' }));
    const later = [
      write(change('tags', 'insert', tag('attic', { color: 'red' }))),
      write(change('tags', 'insert', tag('box', { parentId: 'gone' }))),
      write(change('tags', 'update', tag('gone'), { name: 'Away' })),
    ];
    expect(plan(renamed, later, [garden, tag('theirs', { color: 'red' })])).toEqual(nothing);
  });
});

it('takes nothing along with the deletion of a tag but the color it has again', () => {
  const garden = tag('garden', { color: 'green' });
  const shed = tag('shed', { parentId: 'garden' });
  const deleted = deleteBranch(
    'garden',
    change('tags', 'delete', garden),
    change('tags', 'delete', shed),
  );
  const later = [
    write(change('tags', 'insert', tag('attic', { color: 'green', name: 'Attic' }))),
    write(change('trackers', 'insert', tracker('filter', { primaryTagId: 'attic' }))),
  ];
  expect(plan(deleted, later, [garden, shed])).toMatchObject({
    lost: [],
    told: ['0 tags/attic look'],
    changes: [{ name: 'Attic', color: null }],
  });
});
