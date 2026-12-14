import { describe, expect, it } from 'vitest';
import {
  centeredBox,
  DETAIL_MIN,
  GUTTER,
  headerGlideAt,
  isFolded,
  LIST_MIN,
  listWidthFor,
  listWidthLimits,
  PAGE_MAX,
  pageGlideAt,
} from './splitView';

describe('split view', () => {
  it('splits only a screen wide and tall enough for two panes', () => {
    expect(isFolded({ width: 412, height: 915 })).toBe(true);
    expect(isFolded({ width: 915, height: 412 })).toBe(true);
    expect(isFolded({ width: 800, height: 600 })).toBe(false);
  });

  it('keeps room for a column of rows and for the detail', () => {
    const space = 700;
    const { min, max } = listWidthLimits(space);
    expect(min).toBeGreaterThanOrEqual(LIST_MIN);
    expect(space - max).toBeGreaterThanOrEqual(GUTTER + DETAIL_MIN);
    expect(listWidthFor(0.1, space)).toBe(Math.round(min));
    expect(listWidthFor(0.9, space)).toBe(Math.round(max));
    expect(listWidthFor(0.5, 1200)).toBe(600);
  });
});

describe('gliding beside the pane', () => {
  // A 1440 px screen beside a desktop's dock, with the pane taking half of it.
  const opening = { space: 1336, covered: 668, shown: true };
  const closing = { ...opening, shown: false };
  const pulse = centeredBox(768);
  const gallery = centeredBox(PAGE_MAX);

  it('rests where the column lays the page out, with nothing moved', () => {
    expect(pageGlideAt(opening, pulse, 1)).toBeNull();
    expect(pageGlideAt(closing, pulse, 0)).toBeNull();
    expect(pageGlideAt({ space: 1336, covered: 0, shown: false }, pulse, 0.5)).toBeNull();
    expect(headerGlideAt(opening, gallery, 1)).toBe(0);
    expect(headerGlideAt(closing, gallery, 0)).toBe(0);
  });

  it('starts from where the page was, so the column narrowing moves nothing at once', () => {
    // Laid out at 668 px, the page is drawn where it stood centred in 1336 px, 768 px wide.
    expect(pageGlideAt(opening, pulse, 0)).toEqual({ x: 284, width: 768, extra: 100 });
    // Closing, it is laid out centred again and drawn at once where it was beside the pane.
    expect(pageGlideAt(closing, pulse, 1)).toEqual({ x: -284, width: 668, extra: -100 });
  });

  it('crosses evenly with the pane, and turns back the same way', () => {
    const half = pageGlideAt(opening, pulse, 0.5);
    expect(half).toEqual({ x: 142, width: 718, extra: 50 });
    // Turned back half way, it is drawn in the same place, laid out the other way.
    const back = pageGlideAt(closing, pulse, 0.5);
    expect(back).toEqual({ x: -142, width: 718, extra: -50 });
  });

  it('never reaches past the pane', () => {
    for (const reveal of [0, 0.1, 0.3, 0.5, 0.7, 0.9, 1]) {
      for (const box of [pulse, gallery]) {
        const glide = pageGlideAt(opening, box, reveal) ?? { x: 0, width: 668 };
        const laidOut = box.at(668).left;
        const right = laidOut + glide.x + glide.width;
        expect(right).toBeLessThanOrEqual(1336 - 668 * reveal + 0.5);
      }
    }
  });

  it("keeps the header's corner over the page's edge, which runs out of gutter later", () => {
    const wide = { space: 1816, covered: 908, shown: true };
    // A 1280 px row centred in what the pane leaves has no gutter left by now; the page's has.
    expect(headerGlideAt(wide, gallery, 0.7)).toBeCloseTo(268 * 0.3, 5);
    expect(headerGlideAt(wide, gallery, 0)).toBe(0);
  });
});
