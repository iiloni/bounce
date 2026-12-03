import { expect, it } from 'vitest';
import { countTrackersBy, trackerCountText } from './trackerCounts';

it('counts trackers in use and deleted ones apart, under each of their keys', () => {
  const countOf = countTrackersBy(
    [
      { deletedAt: null, keys: ['quick', 'outdoor'] },
      { deletedAt: null, keys: ['quick'] },
      { deletedAt: '2026-01-01T00:00:00.000Z', keys: ['quick'] },
    ],
    ({ keys }) => keys,
  );
  expect(countOf('quick')).toEqual({ active: 2, deleted: 1 });
  expect(countOf('outdoor')).toEqual({ active: 1, deleted: 0 });
  expect(countOf('none')).toEqual({ active: 0, deleted: 0 });
});

it('says a count of trackers', () => {
  expect(trackerCountText(0)).toBe('0 trackers');
  expect(trackerCountText(1)).toBe('1 tracker');
  expect(trackerCountText(2)).toBe('2 trackers');
});
