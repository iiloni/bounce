import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { compareNeedsBounce, homeFreshness, type RankedTracker } from './home';
import type { Priority } from './schedule';
import { trackerState } from './state';
import { holds } from './testing/arbitraries';
import { every, monthly, row, tracker } from './testing/builders';

const ranked = (
  name: string,
  severity: number,
  { priority = 'normal' as Priority, dueOn = '2026-11-20' as string | null, never = false } = {},
): RankedTracker => ({
  tracker: { id: name, name, priority },
  state: { severity, dueOn, status: never ? 'neverLogged' : 'overdue' },
});
const order = (...rows: RankedTracker[]) =>
  rows.sort(compareNeedsBounce).map(({ tracker }) => tracker.name);

describe('the order of Needs Bounce', () => {
  it('is severity times the priority weight first', () => {
    expect(
      order(
        ranked('low', 0.9, { priority: 'low' }),
        ranked('normal', 0.5),
        ranked('high', 0.3, { priority: 'high' }),
      ),
    ).toEqual(['high', 'normal', 'low']);
  });

  it('is then priority, the earliest due date and the name', () => {
    expect(
      order(
        ranked('b', 0),
        ranked('A', 0),
        ranked('due first', 0, { dueOn: '2026-11-01' }),
        ranked('high', 0, { priority: 'high' }),
        ranked('low', 0, { priority: 'low', dueOn: '2026-10-01' }),
      ),
    ).toEqual(['high', 'due first', 'A', 'b', 'low']);
    const same = [ranked('x', 0), ranked('x', 0)];
    same[0]!.tracker.id = '2';
    expect(same.sort(compareNeedsBounce).map(({ tracker }) => tracker.id)).toEqual(['2', 'x']);
  });

  it('puts rows that read as never logged last, and overdue ones where they belong', () => {
    expect(
      order(
        ranked('never', 0, { priority: 'high', dueOn: null, never: true }),
        ranked('due today', 0, { priority: 'low' }),
        ranked('overdue and never logged', 0.4),
      ),
    ).toEqual(['overdue and never logged', 'due today', 'never']);
    const state = trackerState(tracker(monthly([1])), [], '2026-11-29');
    expect(state.status).toBe('overdue');
  });

  it('is a total order', () => {
    const rows = fc.record({
      tracker: fc.record({
        id: fc.uuid(),
        name: fc.constantFrom('a', 'A', 'b'),
        priority: fc.constantFrom('low' as const, 'normal' as const, 'high' as const),
      }),
      state: fc.record({
        severity: fc.constantFrom(0, 0.25, 0.5, 1),
        dueOn: fc.constantFrom(null, '2026-11-01', '2026-11-02'),
        status: fc.constantFrom('overdue' as const, 'neverLogged' as const),
      }),
    });
    holds(
      fc.property(rows, rows, rows, (a, b, c) => {
        expect(Math.sign(compareNeedsBounce(a, b))).toBe(-Math.sign(compareNeedsBounce(b, a)) + 0);
        if (compareNeedsBounce(a, b) <= 0 && compareNeedsBounce(b, c) <= 0) {
          expect(compareNeedsBounce(a, c)).toBeLessThanOrEqual(0);
        }
      }),
      500,
    );
  });
});

describe('Home Freshness %', () => {
  const weighed = (
    freshness: number | null,
    priority: Priority = 'normal',
    deletedAt: Date | string | null = null,
  ) => ({
    tracker: { priority, deletedAt },
    state: { freshness },
  });

  it('weighs by priority and by lost freshness', () => {
    expect(homeFreshness([weighed(1), weighed(1, 'high')])).toBe(100);
    expect(homeFreshness([weighed(0.5)])).toBe(50);
    // 1 * (1 + 3 * 0.5) = 2.5 against 1.
    expect(homeFreshness([weighed(0.5), weighed(1)])).toBeCloseTo((100 * 2.25) / 3.5, 10);
    // 2 * 4 = 8 against 0.5.
    expect(homeFreshness([weighed(0, 'high'), weighed(1, 'low')])).toBeCloseTo(50 / 8.5, 10);
  });

  it('leaves out deleted and never-completed trackers, and has no value without any', () => {
    expect(homeFreshness([])).toBeNull();
    expect(homeFreshness([weighed(null), weighed(0.2, 'high', '2026-11-29T00:00:00Z')])).toBeNull();
    expect(homeFreshness([weighed(1), weighed(null), weighed(0, 'high', new Date(0))])).toBe(100);
    const state = trackerState(every(7, 'day'), [], '2026-11-29');
    expect(homeFreshness([{ tracker: { priority: 'normal', deletedAt: null }, state }])).toBeNull();
    const logged = trackerState(every(7, 'day'), [row('2026-11-29')], '2026-11-29');
    expect(
      homeFreshness([{ tracker: { priority: 'normal', deletedAt: null }, state: logged }]),
    ).toBe(100);
  });

  it('stays between the least and the most fresh', () => {
    const entries = fc.array(
      fc.tuple(
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.constantFrom<Priority>('low', 'normal', 'high'),
      ),
      { minLength: 1, maxLength: 20 },
    );
    holds(
      fc.property(entries, (list) => {
        const value = homeFreshness(
          list.map(([freshness, priority]) => weighed(freshness, priority)),
        )!;
        const all = list.map(([freshness]) => freshness * 100);
        expect(value).toBeGreaterThanOrEqual(Math.min(...all) - 1e-9);
        expect(value).toBeLessThanOrEqual(Math.max(...all) + 1e-9);
      }),
    );
  });
});
