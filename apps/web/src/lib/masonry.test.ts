import { describe, expect, it } from 'vitest';
import { catalogColumnsFor, GAP, GROUP_GAP, gridFor, groupedMasonry, masonry } from './masonry';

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

describe('groupedMasonry', () => {
  it('lays groups out one under another in one space, each under its heading', () => {
    const grid = gridFor(312, 2);
    const { groups, height } = groupedMasonry(
      [
        { heading: 28, heights: [100, 40, 30] },
        { heading: 56, heights: [20] },
      ],
      grid,
    );
    const firstTop = 28 + GAP;
    expect(groups[0]).toEqual({
      headingY: 0,
      slots: [
        { x: 0, y: firstTop },
        { x: 162, y: firstTop },
        { x: 162, y: firstTop + 40 + GAP },
      ],
    });
    const secondHeading = firstTop + 100 + GROUP_GAP;
    expect(groups[1]).toEqual({
      headingY: secondHeading,
      slots: [{ x: 0, y: secondHeading + 56 + GAP }],
    });
    expect(height).toBe(secondHeading + 56 + GAP + 20);
  });

  it('starts every group’s columns level, below the tallest of the last', () => {
    const grid = gridFor(312, 2);
    const { groups } = groupedMasonry(
      [
        { heading: 20, heights: [10, 200] },
        { heading: 20, heights: [10, 10] },
      ],
      grid,
    );
    const top = 20 + GAP + 200 + GROUP_GAP + 20 + GAP;
    expect(groups[1]?.slots.map(({ y }) => y)).toEqual([top, top]);
  });

  it('is empty with no groups', () => {
    expect(groupedMasonry([], gridFor(300, 1))).toEqual({ groups: [], height: 0 });
  });
});
