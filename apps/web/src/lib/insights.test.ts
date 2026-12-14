import { describe, expect, it } from 'vitest';
import {
  byTracker,
  completion,
  relativeTracker,
  unscheduledTracker,
  usageTracker,
  use,
} from '@/test/trackers';
import {
  averageDriftPhrase,
  averageDriftText,
  completionCount,
  insightsOf,
  joinNames,
  peaks,
} from './insights';

describe('insightsOf', () => {
  it('ranks drift latest first and leaves out deleted trackers', () => {
    const sheets = relativeTracker('Bed sheets', 14);
    const filter = relativeTracker('Air filter', 30);
    const gutters = relativeTracker('Gutters', 90, { deletedAt: '2026-11-01T00:00:00.000Z' });
    const insights = insightsOf(
      [filter, sheets, gutters],
      byTracker(
        completion(sheets.id, '2026-11-01', null, { initial: true }),
        completion(sheets.id, '2026-11-17', '2026-11-15'),
        completion(filter.id, '2026-11-02', '2026-11-01', { timeKnown: false }),
        completion(filter.id, '2026-11-02', '2026-11-01'),
        completion(filter.id, '2026-12-03', '2026-12-04'),
        completion(gutters.id, '2026-11-30', '2026-11-01'),
      ),
    );
    expect(insights.drift.map(({ tracker, days, count }) => [tracker.name, days, count])).toEqual([
      ['Bed sheets', 2, 1],
      ['Air filter', 0, 2],
    ]);
    // 2026-11-17 is a Tuesday, 2026-11-02 a Monday and 2026-12-03 a Thursday.
    expect(insights.rhythm.byWeekday).toEqual([0, 1, 1, 0, 1, 0, 0]);
    expect(insights.rhythm).toMatchObject({ total: 3, untimed: 1 });
    expect(insights.rhythm.byHour[12]).toBe(2);
  });

  it('leaves a tracker with no schedule out of drift and counts it in rhythm', () => {
    const sheets = relativeTracker('Bed sheets', 14);
    const sponge = unscheduledTracker('Dish sponge');
    const insights = insightsOf(
      [sheets, sponge],
      byTracker(
        completion(sheets.id, '2026-11-17', '2026-11-15'),
        completion(sponge.id, '2026-11-02'),
        // Its target is from a schedule it had before.
        completion(sponge.id, '2026-12-03', '2026-11-20'),
      ),
    );
    expect(insights.drift.map(({ tracker }) => tracker.name)).toEqual(['Bed sheets']);
    expect(insights.rhythm.total).toBe(3);
  });
});

describe('usage counters', () => {
  it('leave drift, and their uses leave rhythm, while their Bounces count', () => {
    const sheets = relativeTracker('Bed sheets', 14);
    const razor = usageTracker('Razor blade', 5);
    const insights = insightsOf(
      [sheets, razor],
      byTracker(
        completion(sheets.id, '2026-11-17', '2026-11-15'),
        completion(razor.id, '2026-11-02'),
        use(razor.id, '2026-11-03'),
        use(razor.id, '2026-11-04'),
        // Its target is from a schedule it had before.
        completion(razor.id, '2026-11-20', '2026-11-16'),
      ),
    );
    expect(insights.drift.map(({ tracker }) => tracker.name)).toEqual(['Bed sheets']);
    expect(insights.rhythm.total).toBe(3);
  });
});

describe('words', () => {
  it('describe an average drift to a tenth of a day', () => {
    expect(averageDriftText(3.24)).toBe('3.2d after due');
    expect(averageDriftText(3)).toBe('3d after due');
    expect(averageDriftText(-1.5)).toBe('1.5d before due');
    expect(averageDriftText(0)).toBe('On due date');
    expect(averageDriftText(0.04)).toBe('On due date');
    expect(averageDriftText(-0.04)).toBe('On due date');
    expect(averageDriftPhrase(1)).toBe('1 day after due on average');
    expect(averageDriftPhrase(-2.25)).toBe('2.3 days before due on average');
    expect(averageDriftPhrase(0)).toBe('On due date on average');
  });

  it('count completions and join names', () => {
    expect(completionCount(1)).toBe('1 completion');
    expect(completionCount(4)).toBe('4 completions');
    expect(joinNames(['Saturday'])).toBe('Saturday');
    expect(joinNames(['Saturday', 'Sunday'])).toBe('Saturday and Sunday');
  });

  it('name one or two peaks, and none when nothing stands out', () => {
    expect(peaks([0, 0, 0])).toEqual([]);
    expect(peaks([1, 3, 2])).toEqual([1]);
    expect(peaks([3, 1, 3])).toEqual([0, 2]);
    expect(peaks([2, 2, 2])).toEqual([]);
  });
});
