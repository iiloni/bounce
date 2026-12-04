import { compareTags, type Tag } from '@bounce/shared';
import { describe, expect, it } from 'vitest';
import { makeTag } from '@/test/tags';
import { indexTagTree, siblingMove, siblingsOf, trackersAffectedByTagDelete } from './tagTree';

const home = makeTag('home', 'Home', null, { color: 'blue' });
const kitchen = makeTag('kitchen', 'Kitchen', 'home');
const fridge = makeTag('fridge', 'Fridge', 'kitchen');
const garden = makeTag('garden', 'Garden', 'home');
const car = makeTag('car', 'Car');
const tags = [home, kitchen, fridge, garden, car];

const names = (rows: readonly { tag: Tag }[]) => rows.map(({ tag }) => tag.name);

describe('indexTagTree', () => {
  const index = indexTagTree(tags);

  it('lists every row in tree order with nothing collapsed or searched', () => {
    expect(names(index.visibleRows('', new Set()))).toEqual([
      'Car',
      'Home',
      'Garden',
      'Kitchen',
      'Fridge',
    ]);
  });

  it('hides a collapsed branch’s descendants, however deep, but not the branch itself', () => {
    expect(names(index.visibleRows('', new Set(['home'])))).toEqual(['Car', 'Home']);
    expect(names(index.visibleRows('', new Set(['kitchen'])))).toEqual([
      'Car',
      'Home',
      'Garden',
      'Kitchen',
    ]);
  });

  it('searches through collapsed branches, keeping a match’s descendants', () => {
    const collapsed = new Set(['home', 'kitchen']);
    expect(names(index.visibleRows('fri', collapsed))).toEqual(['Fridge']);
    expect(names(index.visibleRows('kitchen', collapsed))).toEqual(['Kitchen', 'Fridge']);
    expect(names(index.visibleRows('nothing', collapsed))).toEqual([]);
  });

  it('gives each tag’s path from its root, and which tags have children', () => {
    expect(index.pathFor('fridge').map(({ id }) => id)).toEqual(['home', 'kitchen', 'fridge']);
    expect(index.pathFor('car')).toEqual([car]);
    expect(index.pathFor('missing')).toEqual([]);
    expect(index.hasChildren('kitchen')).toBe(true);
    expect(index.hasChildren('fridge')).toBe(false);
  });
});

describe('trackersAffectedByTagDelete', () => {
  const tracker = (id: string, primaryTagId: string | null, deletedAt: string | null = null) => ({
    id,
    primaryTagId,
    deletedAt,
  });

  it('counts each tracker once, through its primary or its tags anywhere in the branch', () => {
    const trackers = [
      tracker('fridge-clean', 'fridge'),
      tracker('oven', 'kitchen'),
      tracker('mow', null),
      tracker('oil', 'car'),
    ];
    const trackerTags = [
      // Primary and secondary in the branch: still one tracker.
      { trackerId: 'fridge-clean', tagId: 'kitchen' },
      { trackerId: 'mow', tagId: 'garden' },
      { trackerId: 'mow', tagId: 'fridge' },
      // Outside the branch.
      { trackerId: 'oil', tagId: 'car' },
    ];
    expect(trackersAffectedByTagDelete(tags, trackers, trackerTags, 'home')).toBe(3);
    expect(trackersAffectedByTagDelete(tags, trackers, trackerTags, 'fridge')).toBe(2);
    expect(trackersAffectedByTagDelete(tags, trackers, trackerTags, 'car')).toBe(1);
  });

  it('leaves out deleted trackers', () => {
    const trackers = [
      tracker('gone', 'kitchen', '2026-02-01T00:00:00.000Z'),
      tracker('gone-too', null, '2026-02-01T00:00:00.000Z'),
      tracker('live', 'garden'),
    ];
    const trackerTags = [{ trackerId: 'gone-too', tagId: 'fridge' }];
    expect(trackersAffectedByTagDelete(tags, trackers, trackerTags, 'home')).toBe(1);
  });

  it('counts nothing for a tag nobody has', () => {
    expect(trackersAffectedByTagDelete(tags, [tracker('oil', 'car')], [], 'garden')).toBe(0);
  });
});

describe('siblingsOf', () => {
  it('lists a tag’s level in the order it shows, itself included', () => {
    expect(siblingsOf(tags, 'kitchen').map(({ id }) => id)).toEqual(['garden', 'kitchen']);
    expect(siblingsOf(tags, 'car').map(({ id }) => id)).toEqual(['car', 'home']);
    expect(siblingsOf(tags, 'missing')).toEqual([]);
  });

  it('puts a tag whose parent has not synced at the top level', () => {
    const orphan = makeTag('orphan', 'Attic', 'unsynced');
    expect(siblingsOf([...tags, orphan], 'orphan').map(({ id }) => id)).toEqual([
      'orphan',
      'car',
      'home',
    ]);
  });
});

describe('siblingMove', () => {
  /** The level's order once the moves are applied. */
  function orderAfter(level: readonly Tag[], moves: readonly (readonly [string, string])[]) {
    const positions = new Map(moves);
    return level
      .map((tag) => ({ ...tag, position: positions.get(tag.id) ?? tag.position }))
      .sort(compareTags)
      .map(({ name }) => name);
  }

  it('gives only the moved tag a new position between its new neighbours', () => {
    const level = [
      makeTag('a', 'A', null, { position: 'a0' }),
      makeTag('b', 'B', null, { position: 'a1' }),
      makeTag('c', 'C', null, { position: 'a2' }),
    ];
    const up = siblingMove(level, 'c', -1);
    expect(up.map(([id]) => id)).toEqual(['c']);
    expect(up[0]![1] > 'a0' && up[0]![1] < 'a1').toBe(true);
    expect(orderAfter(level, up)).toEqual(['A', 'C', 'B']);

    const down = siblingMove(level, 'a', 2);
    expect(down.map(([id]) => id)).toEqual(['a']);
    expect(orderAfter(level, down)).toEqual(['B', 'C', 'A']);
  });

  it('orders unpositioned siblings ahead of a moved one, and no others', () => {
    const level = ['A', 'B', 'C', 'D'].map((name) => makeTag(name.toLowerCase(), name));
    const up = siblingMove(level, 'c', -1);
    expect(up.map(([id]) => id)).toEqual(['a', 'c']);
    expect(orderAfter(level, up)).toEqual(['A', 'C', 'B', 'D']);

    const down = siblingMove(level, 'a', 1);
    expect(down.map(([id]) => id)).toEqual(['b', 'a']);
    expect(orderAfter(level, down)).toEqual(['B', 'A', 'C', 'D']);

    const top = siblingMove(level, 'd', -3);
    expect(top.map(([id]) => id)).toEqual(['d']);
    expect(orderAfter(level, top)).toEqual(['D', 'A', 'B', 'C']);
  });

  it('places an unpositioned tag after the positioned ones it joins', () => {
    const level = [
      makeTag('p', 'Zed', null, { position: 'a0' }),
      makeTag('a', 'A'),
      makeTag('b', 'B'),
    ];
    const moves = siblingMove(level, 'b', -1);
    expect(moves.map(([id]) => id)).toEqual(['b']);
    expect(orderAfter(level, moves)).toEqual(['Zed', 'B', 'A']);
  });

  it('moves only within the tag’s own level', () => {
    const moves = siblingMove(tags, 'kitchen', -1);
    expect(moves.map(([id]) => id)).toEqual(['kitchen']);
    expect(orderAfter(siblingsOf(tags, 'kitchen'), moves)).toEqual(['Kitchen', 'Garden']);
  });

  it('changes nothing at either end, or for a tag it cannot find', () => {
    const level = ['A', 'B'].map((name) => makeTag(name.toLowerCase(), name));
    expect(siblingMove(level, 'a', -1)).toEqual([]);
    expect(siblingMove(level, 'b', 1)).toEqual([]);
    expect(siblingMove(level, 'b', 0)).toEqual([]);
    expect(siblingMove(level, 'missing', 1)).toEqual([]);
  });
});
