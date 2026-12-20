import { describe, expect, it } from 'vitest';
import {
  catalogColumnsFor,
  GAP,
  GROUP_GAP,
  gridFor,
  LANE_GAP,
  laneColumnWidth,
  laneMasonry,
  masonry,
  pulseLanesFor,
} from './masonry';

describe('catalogColumnsFor', () => {
  it('keeps the gallery’s one, two and three columns', () => {
    expect(catalogColumnsFor(0)).toBe(1);
    expect(catalogColumnsFor(390)).toBe(1);
    expect(catalogColumnsFor(575)).toBe(1);
    expect(catalogColumnsFor(576)).toBe(2);
    expect(catalogColumnsFor(895)).toBe(2);
    expect(catalogColumnsFor(896)).toBe(3);
    expect(catalogColumnsFor(1280)).toBe(3);
  });
});

describe('masonry', () => {
  it('puts each card at the top of the shortest column, leftmost on a tie', () => {
    const grid = gridFor(312, 2);
    expect(grid.columnWidth).toBe(150);
    const { slots, height } = masonry([100, 40, 30, 50], grid);
    expect(slots).toEqual([
      { x: 0, y: 0 },
      { x: 162, y: 0 },
      { x: 162, y: 40 + GAP },
      { x: 162, y: 40 + 30 + 2 * GAP },
    ]);
    expect(height).toBe(40 + 30 + 50 + 2 * GAP);
  });

  it('is a single stack in one column, and nothing with no cards', () => {
    const grid = gridFor(300, 1);
    expect(masonry([10, 20], grid).slots).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: 10 + GAP },
    ]);
    expect(masonry([], grid)).toEqual({ slots: [], height: 0 });
  });

  it('gives every card of a column the same whole-pixel left edge', () => {
    const grid = gridFor(1001, 3);
    const { slots } = masonry([10, 10, 10, 10, 10, 10], grid);
    const lefts = new Set(slots.map(({ x }) => x));
    expect(lefts.size).toBe(3);
    for (const left of lefts) expect(Number.isInteger(left)).toBe(true);
  });
});

describe('laneMasonry in one lane', () => {
  it('lays groups out one under another in one space, each under its heading', () => {
    const { groups, height } = laneMasonry(
      [
        { heading: 28, heights: [100, 40, 30] },
        { heading: 56, heights: [20] },
      ],
      312,
      [2],
    );
    const firstTop = 28 + GAP;
    expect(groups[0]).toEqual({
      x: 0,
      width: 312,
      headingY: 0,
      slots: [
        { x: 0, y: firstTop },
        { x: 162, y: firstTop },
        { x: 162, y: firstTop + 40 + GAP },
      ],
    });
    const secondHeading = firstTop + 100 + GROUP_GAP;
    expect(groups[1]).toEqual({
      x: 0,
      width: 312,
      headingY: secondHeading,
      slots: [{ x: 0, y: secondHeading + 56 + GAP }],
    });
    expect(height).toBe(secondHeading + 56 + GAP + 20);
  });

  it('starts every group’s columns level, below the tallest of the last', () => {
    const { groups } = laneMasonry(
      [
        { heading: 20, heights: [10, 200] },
        { heading: 20, heights: [10, 10] },
      ],
      312,
      [2],
    );
    const top = 20 + GAP + 200 + GROUP_GAP + 20 + GAP;
    expect(groups[1]?.slots.map(({ y }) => y)).toEqual([top, top]);
  });

  it('is empty with no groups', () => {
    expect(laneMasonry([], 300, [1])).toEqual({ columnWidth: 300, groups: [], height: 0 });
  });

  it('has the catalog grid’s columns', () => {
    for (const width of [390, 700, 1001]) {
      const columns = catalogColumnsFor(width);
      expect(laneColumnWidth(width, [columns])).toBe(gridFor(width, columns).columnWidth);
    }
  });
});

describe('pulseLanesFor', () => {
  it('stacks on a phone, then sets Needs Bounce’s lane beside the rest, two columns wide at three', () => {
    expect(pulseLanesFor(390)).toEqual([1]);
    expect(pulseLanesFor(575)).toEqual([1]);
    expect(pulseLanesFor(576)).toEqual([1, 1]);
    expect(pulseLanesFor(895)).toEqual([1, 1]);
    expect(pulseLanesFor(896)).toEqual([2, 1]);
  });
});

describe('laneMasonry in lanes', () => {
  it('puts each group, whole, at the top of the shortest lane, the first lane first', () => {
    const width = 2 * 150 + LANE_GAP;
    const { columnWidth, groups, height } = laneMasonry(
      [
        { heading: 20, heights: [100] },
        { heading: 20, heights: [30, 30] },
        { heading: 40, heights: [] },
      ],
      width,
      [1, 1],
    );
    expect(columnWidth).toBe(150);
    const right = 150 + LANE_GAP;
    expect(groups[0]).toEqual({ x: 0, width: 150, headingY: 0, slots: [{ x: 0, y: 20 + GAP }] });
    expect(groups[1]).toEqual({
      x: right,
      width: 150,
      headingY: 0,
      slots: [
        { x: right, y: 20 + GAP },
        { x: right, y: 20 + GAP + 30 + GAP },
      ],
    });
    // The second lane ends sooner, so the third group goes under it.
    const secondEnds = 20 + GAP + 30 + GAP + 30;
    expect(groups[2]).toEqual({
      x: right,
      width: 150,
      headingY: secondEnds + GROUP_GAP,
      slots: [],
    });
    expect(height).toBe(Math.max(20 + GAP + 100, secondEnds + GROUP_GAP + 40));
  });

  it('lays a group out in masonry across its lane’s columns', () => {
    const width = 3 * 100 + GAP + LANE_GAP;
    const { groups } = laneMasonry([{ heading: 10, heights: [50, 20, 20] }], width, [2, 1]);
    expect(groups[0]?.width).toBe(2 * 100 + GAP);
    expect(groups[0]?.slots).toEqual([
      { x: 0, y: 10 + GAP },
      { x: 100 + GAP, y: 10 + GAP },
      { x: 100 + GAP, y: 10 + GAP + 20 + GAP },
    ]);
  });
});
