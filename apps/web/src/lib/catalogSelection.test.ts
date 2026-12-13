import { describe, expect, it } from 'vitest';
import {
  keepPresent,
  MIXED,
  NO_SELECTION,
  type Selection,
  selectAll,
  selectRange,
  sharedValue,
  toggle,
} from './catalogSelection';

const ids = (selection: Selection) => [...selection.ids].sort();
const shown = ['a', 'b', 'c', 'd', 'e'];

describe('the catalog’s selection', () => {
  it('toggles a tracker and anchors on it', () => {
    const one = toggle(NO_SELECTION, 'b');
    expect(ids(one)).toEqual(['b']);
    expect(one.anchor).toBe('b');
    const none = toggle(one, 'b');
    expect(ids(none)).toEqual([]);
    expect(none.anchor).toBe('b');
  });

  it('extends a range from the anchor in the order shown, either way', () => {
    const down = selectRange(toggle(NO_SELECTION, 'b'), shown, 'd');
    expect(ids(down)).toEqual(['b', 'c', 'd']);
    expect(down.anchor).toBe('b');
    const up = selectRange(toggle(NO_SELECTION, 'd'), shown, 'a');
    expect(ids(up)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('toggles instead when there is no anchor, or it is hidden', () => {
    expect(ids(selectRange(NO_SELECTION, shown, 'c'))).toEqual(['c']);
    const hidden = toggle(NO_SELECTION, 'z');
    expect(ids(selectRange(hidden, shown, 'c'))).toEqual(['c', 'z']);
  });

  it('selects every tracker shown, keeping those a filter hides', () => {
    const some = toggle(NO_SELECTION, 'z');
    const all = selectAll(some, shown);
    expect(ids(all)).toEqual(['a', 'b', 'c', 'd', 'e', 'z']);
    expect(selectAll(all, shown)).toBe(all);
  });

  it('lets go of trackers that are deleted or gone', () => {
    const all = selectAll(toggle(NO_SELECTION, 'c'), shown);
    expect(keepPresent(all, new Set(shown))).toBe(all);
    const fewer = keepPresent(all, new Set(['a', 'b']));
    expect(ids(fewer)).toEqual(['a', 'b']);
    expect(fewer.anchor).toBeNull();
    expect(keepPresent(all, new Set())).toBe(NO_SELECTION);
  });
});

describe('a value the selection shares', () => {
  it('is the value when every tracker has it, otherwise mixed', () => {
    expect(sharedValue(['high', 'high'])).toBe('high');
    expect(sharedValue([null, null])).toBeNull();
    expect(sharedValue(['high', 'low'])).toBe(MIXED);
  });
});
