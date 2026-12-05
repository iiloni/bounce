import { expect, it } from 'vitest';
import { FILTER_PANEL_WIDTH, filterPanelShift } from './filterPanel';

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
