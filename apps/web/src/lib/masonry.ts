/**
 * Catch's shortest-column masonry (its `lib/masonry.ts`), for the Trackers catalog and Pulse:
 * every group of cards laid out in one coordinate space, so a card keeps its place, and its
 * spring, when it changes group.
 */

export type Point = { x: number; y: number };

export type Grid = { columns: number; columnWidth: number; gap: number };

/** Between cards, across and down; also between a group's heading and its first cards. */
export const GAP = 12;
/** Between one group's last cards and the next group's heading. */
export const GROUP_GAP = 24;

/**
 * The catalog's columns at a `width` wide: one on a phone, two from 576px and three from 896px,
 * the container queries (`@xl`, `@4xl`) its grid had.
 */
export function catalogColumnsFor(width: number) {
  if (width >= 896) return 3;
  if (width >= 576) return 2;
  return 1;
}

/** The grid of `columns` across `width`, with `gap` between them. */
export function gridFor(width: number, columns: number, gap = GAP): Grid {
  return { columns, columnWidth: Math.max(0, (width - gap * (columns - 1)) / columns), gap };
}

/**
 * A column's left edge. Rounded, so the cards of a column share one edge to the pixel whatever
 * the column's width works out to.
 */
export const columnX = (column: number, grid: Grid) =>
  Math.round(column * (grid.columnWidth + grid.gap));

/** Places each card at the top of the shortest column (leftmost on a tie), as Keep does. */
class Columns {
  private readonly tops: number[];

  constructor(
    private readonly grid: Grid,
    top = 0,
  ) {
    this.tops = Array.from({ length: Math.max(1, grid.columns) }, () => top);
  }

  private shortest() {
    let column = 0;
    for (let i = 1; i < this.tops.length; i++) {
      if ((this.tops[i] ?? 0) < (this.tops[column] ?? 0)) column = i;
    }
    return column;
  }

  place(height: number): Point {
    const column = this.shortest();
    const slot = { x: columnX(column, this.grid), y: this.tops[column] ?? 0 };
    this.tops[column] = slot.y + height + this.grid.gap;
    return slot;
  }

  /** Where the tallest column ends, or `top` with no cards. */
  bottom(top: number) {
    return Math.max(top, Math.max(...this.tops) - this.grid.gap);
  }
}

/** Positions for cards of the given heights, in order, and the height of the whole grid. */
export function masonry(heights: readonly number[], grid: Grid) {
  const columns = new Columns(grid);
  const slots = heights.map((height) => columns.place(height));
  return { slots, height: columns.bottom(0) };
}

export type MasonryGroupSizes = { heading: number; heights: readonly number[] };

/** Between lanes, which are further apart than the columns within one. */
export const LANE_GAP = GROUP_GAP;

/**
 * Pulse's lanes at a `width` wide, as columns per lane: one stack on a phone; from 576px, Needs
 * Bounce's lane beside the rest's; and from 896px, where the catalog has three columns, two of
 * them for Needs Bounce, so its cards are the catalog's width there too.
 */
export function pulseLanesFor(width: number): readonly number[] {
  if (width >= 896) return [2, 1];
  if (width >= 576) return [1, 1];
  return [1];
}

/** The width of every column when `lanes` (columns per lane) share `width`. */
export function laneColumnWidth(width: number, lanes: readonly number[]) {
  const columns = lanes.reduce((sum, count) => sum + count, 0);
  const gaps = (columns - lanes.length) * GAP + (lanes.length - 1) * LANE_GAP;
  return Math.max(0, (width - gaps) / Math.max(1, columns));
}

export type PlacedGroup = { x: number; width: number; headingY: number; slots: Point[] };

/**
 * Groups in lanes side by side, all in one coordinate space: each group goes, whole, to the top of
 * the shortest lane (leftmost on a tie, so the first is always the first lane's), a heading as
 * wide as the lane above its cards' masonry across the lane's columns. With one lane, groups go
 * one under another across the whole width, as the catalog's do. Where each heading and card
 * goes, how wide each heading is, and the height of the whole.
 */
export function laneMasonry(
  groups: readonly MasonryGroupSizes[],
  width: number,
  lanes: readonly number[],
) {
  const columnWidth = laneColumnWidth(width, lanes);
  let left = 0;
  const geometry = lanes.map((columns) => {
    const lane = {
      x: Math.round(left),
      width: columns * columnWidth + (columns - 1) * GAP,
      grid: { columns, columnWidth, gap: GAP },
    };
    left += lane.width + LANE_GAP;
    return lane;
  });
  const tops = lanes.map(() => 0);
  const used = lanes.map(() => false);
  const placed: PlacedGroup[] = groups.map(({ heading, heights }) => {
    let index = 0;
    for (let i = 1; i < tops.length; i++) {
      if ((tops[i] ?? 0) < (tops[index] ?? 0)) index = i;
    }
    const lane = geometry[index] ?? { x: 0, width, grid: gridFor(width, 1) };
    const headingY = (tops[index] ?? 0) + (used[index] ? GROUP_GAP : 0);
    const cardsTop = headingY + heading + GAP;
    const columns = new Columns(lane.grid, cardsTop);
    const slots = heights.map((height) => {
      const slot = columns.place(height);
      return { x: lane.x + slot.x, y: slot.y };
    });
    tops[index] = heights.length > 0 ? columns.bottom(cardsTop) : headingY + heading;
    used[index] = true;
    return { x: lane.x, width: lane.width, headingY, slots };
  });
  return { columnWidth, groups: placed, height: Math.max(0, ...tops) };
}
