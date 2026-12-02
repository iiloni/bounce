import { describe, expect, it } from 'vitest';
import { DETAIL_MIN, GUTTER, isFolded, LIST_MIN, listWidthFor, listWidthLimits } from './splitView';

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
