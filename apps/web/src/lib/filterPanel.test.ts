import { expect, it } from 'vitest';
import {
  FILTER_PANEL_WIDTH,
  filterPanelContentLeft,
  filterPanelShift,
  filterPanelShiftAt,
} from './filterPanel';

it('moves a page aside only as far as its gutter falls short of the panel', () => {
  const reach = FILTER_PANEL_WIDTH - 4;
  // Wide enough that the panel stands in the gutter beside the widest content.
  expect(filterPanelShift(1280 + 2 * reach)).toBe(0);
  expect(filterPanelShift(2400)).toBe(0);
  // Narrower, it gives up as much width as the gutter lacks...
  expect(filterPanelShift(1280 + 2 * reach - 100)).toBe(100);
  // ...and never more than the panel needs.
  expect(filterPanelShift(900)).toBe(reach);
  expect(filterPanelShift(0)).toBe(reach);
});

it('starts the content centred beside the shift, and finds the shift for where it starts', () => {
  // Centred in what the shift leaves, it moves half as far as the shift while there is gutter.
  expect(filterPanelContentLeft(1600, 0)).toBe(160);
  expect(filterPanelContentLeft(1600, 100)).toBe(210);
  // Without gutter, it moves as far as the shift.
  expect(filterPanelContentLeft(1500, 316)).toBe(316);
  expect(filterPanelContentLeft(1000, 0)).toBe(0);
  expect(filterPanelContentLeft(1000, 316)).toBe(316);
  // The header follows the content through the shift that starts it there.
  for (const width of [1000, 1280, 1500, 1600, 2000]) {
    for (const shift of [0, 50, 160, 316]) {
      const left = filterPanelContentLeft(width, shift);
      expect(filterPanelContentLeft(width, filterPanelShiftAt(width, left))).toBeCloseTo(left);
    }
  }
});
