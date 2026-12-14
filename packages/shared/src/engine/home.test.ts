import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { compareNeedsBounce, homeFreshness, type RankedTracker } from './home';
import type { Priority } from './schedule';
import { trackerState } from './state';
import { dates, holds, trackers } from './testing/arbitraries';
import { every, log, logAll, monthly, row, tracker, unscheduled } from './testing/builders';
import { plus } from './testing/reference';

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

  it('squares lost freshness and weighs by priority', () => {
    expect(homeFreshness([weighed(1), weighed(1, 'high')])).toBe(100);
    expect(homeFreshness([weighed(0), weighed(0, 'high')])).toBe(0);
    expect(homeFreshness([weighed(0.5)])).toBe(50);
    expect(homeFreshness([weighed(0.5), weighed(1)])).toBeCloseTo(
      100 * (1 - Math.sqrt(0.25 / 2)),
      10,
    );
    // 2 of 2.5 lost, then 0.5 of 2.5.
    expect(homeFreshness([weighed(0, 'high'), weighed(1, 'low')])).toBeCloseTo(
      100 * (1 - Math.sqrt(0.8)),
      10,
    );
    expect(homeFreshness([weighed(1, 'high'), weighed(0, 'low')])).toBeCloseTo(
      100 * (1 - Math.sqrt(0.2)),
      10,
    );
  });

  it.each([
    ['two neglected and one nearly fresh', [0.2, 0.2, 0.9], 34.4],
    ['the same with the third done', [0.2, 0.2, 1], 34.7],
    ['one neglected among fresh ones', [...Array<number>(19).fill(0.95), 0.1], 79.3],
    ['the same with it done', [...Array<number>(19).fill(0.95), 1], 95.1],
    ['three due among fresh ones', [...Array<number>(17).fill(0.95), 0.5, 0.5, 0.5], 80.1],
  ])('reads %s', (_, all, percent) => {
    expect(homeFreshness(all.map((freshness) => weighed(freshness)))).toBeCloseTo(percent, 1);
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

  const priorities = fc.constantFrom<Priority>('low', 'normal', 'high');
  const freshness = fc.double({ min: 0, max: 1, noNaN: true });
  const entries = fc.array(fc.tuple(freshness, priorities), { minLength: 1, maxLength: 20 });
  /** More than the last bits can differ by, in percent. */
  const ROUNDING = 1e-9;

  it('stays between the least and the most fresh', () => {
    holds(
      fc.property(entries, (list) => {
        const value = homeFreshness(list.map((entry) => weighed(...entry)))!;
        const all = list.map(([own]) => own * 100);
        expect(value).toBeGreaterThanOrEqual(Math.min(...all) - ROUNDING);
        expect(value).toBeLessThanOrEqual(Math.max(...all) + ROUNDING);
      }),
    );
  });

  it('never falls when one tracker gains freshness', () => {
    holds(
      fc.property(entries, fc.nat(), freshness, (list, pick, gain) => {
        const index = pick % list.length;
        const before = list.map((entry) => weighed(...entry));
        const after = list.map(([own, priority], at) =>
          weighed(at === index ? own + (1 - own) * gain : own, priority),
        );
        expect(homeFreshness(after)!).toBeGreaterThanOrEqual(homeFreshness(before)! - ROUNDING);
      }),
      1000,
    );
  });

  it('never falls when a tracker that counts is done today', () => {
    // Up to two days ahead, as after the home's time zone moves west.
    const daysAgo = fc.oneof(fc.integer({ min: -2, max: 40 }), fc.integer({ min: 0, max: 800 }));
    const logged = fc.record({
      tracker: trackers,
      priority: priorities,
      history: fc.array(daysAgo, { minLength: 1, maxLength: 6 }),
    });
    let raised = 0;
    holds(
      fc.property(
        fc.array(logged, { minLength: 1, maxLength: 5 }),
        fc.nat(),
        dates(),
        (list, pick, today) => {
          const homes = list.map(({ tracker, priority, history }) => ({
            tracker,
            priority,
            rows: logAll(
              tracker,
              [...new Set(history)].sort((a, b) => b - a).map((days) => plus(today, -days)),
            ),
          }));
          const index = pick % list.length;
          const done = homes[index]!;
          const doneRows = log(done.tracker, done.rows, today, { id: 'now' });
          // Whatever its Lead Time, a cycle that starts today starts full.
          const doneState = trackerState(done.tracker, doneRows, today);
          if (doneState.elapsedDays === 0) expect(doneState.freshness).toBe(1);
          const read = (doneNow: boolean) =>
            homeFreshness(
              homes.map(({ tracker, priority, rows }, at) => ({
                tracker: { priority, deletedAt: null },
                state: trackerState(tracker, doneNow && at === index ? doneRows : rows, today),
              })),
            )!;
          const before = read(false);
          const after = read(true);
          expect(after).toBeGreaterThanOrEqual(before - ROUNDING);
          if (after > before + ROUNDING) raised += 1;
        },
      ),
      1000,
    );
    expect(raised).toBeGreaterThan(300);
  });

  it('rises to full when the next interval is all lead window', () => {
    const to = tracker(monthly([1, 4]), { leadDays: 3 });
    const rows = [row('2026-11-01', '2026-11-01'), row('2026-11-04', '2026-11-04')];
    const read = (completions: typeof rows) => {
      const state = trackerState(to, completions, '2026-11-18');
      return {
        dueOn: state.dueOn,
        phase: state.phase,
        freshness: state.freshness,
        percent: homeFreshness([{ tracker: { priority: 'normal', deletedAt: null }, state }]),
      };
    };
    expect(read(rows)).toMatchObject({ dueOn: '2026-12-01', percent: expect.closeTo(96.6, 1) });
    // Dec 1 to Dec 4 is shorter than the Lead Time, so it is coming up from its first day.
    expect(read(log(to, rows, '2026-11-18'))).toEqual({
      dueOn: '2026-12-04',
      phase: 'comingUp',
      freshness: 1,
      percent: 100,
    });
  });
});

describe('a tracker with no schedule', () => {
  it('counts nowhere in Home Freshness %', () => {
    const state = trackerState(unscheduled(), [row('2026-01-01')], '2026-11-25');
    const sheets = trackerState(every(14, 'day'), [row('2026-11-20')], '2026-11-25');
    const weigh = (freshness: number | null) => ({
      tracker: { priority: 'high' as const, deletedAt: null },
      state: { freshness },
    });
    expect(homeFreshness([weigh(state.freshness)])).toBeNull();
    expect(homeFreshness([weigh(state.freshness), weigh(sheets.freshness)])).toBe(
      homeFreshness([weigh(sheets.freshness)]),
    );
  });
});
