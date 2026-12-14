/**
 * Catch's shortest-column masonry (its `lib/masonry.ts`), for the Trackers catalog: every group
 * of cards laid out in one coordinate space, so a card keeps its place, and its spring, when it
 * changes group.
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

/**
 * Groups one under another, each a heading `heading` tall above its cards' masonry, all in one
 * coordinate space: where each heading and card goes, and the height of the whole.
 */
export function groupedMasonry(groups: readonly MasonryGroupSizes[], grid: Grid) {
  let top = 0;
  const placed = groups.map(({ heading, heights }, index) => {
    if (index > 0) top += GROUP_GAP;
    const headingY = top;
    const cardsTop = headingY + heading + grid.gap;
    const columns = new Columns(grid, cardsTop);
    const slots = heights.map((height) => columns.place(height));
    top = heights.length > 0 ? columns.bottom(cardsTop) : headingY + heading;
    return { headingY, slots };
  });
  return { groups: placed, height: top };
}
