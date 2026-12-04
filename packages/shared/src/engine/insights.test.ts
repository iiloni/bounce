import { describe, expect, it } from 'vitest';
import type { EngineCompletion } from './completions';
import { completionRhythm, driftRanking, type InsightCompletion } from './insights';
import { row } from './testing/builders';

const timed = (
  completedAt: string,
  completedOn: string,
  fields: Partial<InsightCompletion> = {},
): InsightCompletion => ({
  ...row(completedOn),
  id: completedAt,
  completedAt: new Date(completedAt),
  timeKnown: true,
  zone: 'UTC',
  ...fields,
});

const untimed = (completedOn: string, fields: Partial<InsightCompletion> = {}) => ({
  ...row(completedOn),
  timeKnown: false,
  zone: 'UTC',
  ...fields,
});

const history = <T extends EngineCompletion>(trackerId: string, completions: T[]) => ({
  trackerId,
  completions,
});

describe('drift ranking', () => {
  it('ranks trackers latest first, early completions counting as negative days', () => {
    const ranked = driftRanking([
      history('early', [row('2026-11-28', '2026-12-01'), row('2026-12-13', '2026-12-14')]),
      history('late', [row('2026-12-04', '2026-12-01'), row('2026-12-10', '2026-12-08')]),
      history('onTime', [row('2026-12-01', '2026-12-01')]),
    ]);
    expect(ranked).toEqual([
      { trackerId: 'late', days: 2.5, count: 2 },
      { trackerId: 'onTime', days: 0, count: 1 },
      { trackerId: 'early', days: -2, count: 2 },
    ]);
  });

  it('leaves out Last Done, second completions on a date and those without a target', () => {
    const ranked = driftRanking([
      history('sheets', [
        row('2026-11-01', null, { initial: true }),
        row('2026-11-01', null, { id: 'sameDay', completedAt: new Date('2026-11-01T20:00:00Z') }),
        row('2026-11-20', '2026-11-15'),
        row('2026-11-20', '2026-11-15', {
          id: 'twice',
          completedAt: new Date('2026-11-20T23:00Z'),
        }),
        row('2026-11-25', { dueOn: null, outsideWindow: true }),
      ]),
      history('neverDue', [row('2026-11-01', null, { initial: true }), row('2026-11-02')]),
      history('empty', []),
    ]);
    expect(ranked).toEqual([{ trackerId: 'sheets', days: 5, count: 1 }]);
  });

  it('keeps the given order for equal averages', () => {
    const same = [row('2026-12-02', '2026-12-01')];
    const ranked = driftRanking([history('b', same), history('a', same), history('c', same)]);
    expect(ranked.map(({ trackerId }) => trackerId)).toEqual(['b', 'a', 'c']);
  });
});

describe('completion rhythm', () => {
  it('counts days done by weekday from the stored date, Sunday first', () => {
    const rhythm = completionRhythm([
      // 2026-12-06 is a Sunday, 2026-12-12 a Saturday.
      history('a', [untimed('2026-12-06'), untimed('2026-12-12'), untimed('2026-12-13')]),
      history('b', [untimed('2026-12-12')]),
    ]);
    expect(rhythm.byWeekday).toEqual([2, 0, 0, 0, 0, 0, 2]);
    expect(rhythm.total).toBe(4);
    expect(rhythm.untimed).toBe(4);
    expect(rhythm.byHour.every((count) => count === 0)).toBe(true);
  });

  it('reads the hour in the zone the date was read in, and leaves out unknown times', () => {
    const rhythm = completionRhythm([
      history('a', [
        timed('2026-12-07T08:30:00Z', '2026-12-07'),
        // 23:15 in UTC is 10:15 the next day in Sydney, where its date was read.
        timed('2026-12-07T23:15:00Z', '2026-12-08', { zone: 'Australia/Sydney' }),
        untimed('2026-12-09'),
      ]),
    ]);
    expect(rhythm.byHour[8]).toBe(1);
    expect(rhythm.byHour[10]).toBe(1);
    expect(rhythm.byHour[23]).toBe(0);
    expect(rhythm.byHour.reduce((sum, count) => sum + count, 0)).toBe(2);
    // Monday, Tuesday and Wednesday.
    expect(rhythm.byWeekday).toEqual([0, 1, 1, 1, 0, 0, 0]);
    expect(rhythm).toMatchObject({ total: 3, untimed: 1 });
  });

  it('leaves out Last Done and second completions on a date', () => {
    const rhythm = completionRhythm([
      history('a', [
        untimed('2026-12-01', { initial: true }),
        timed('2026-12-01T18:00:00Z', '2026-12-01'),
        timed('2026-12-03T09:00:00Z', '2026-12-03'),
        timed('2026-12-03T21:00:00Z', '2026-12-03'),
      ]),
    ]);
    expect(rhythm.total).toBe(1);
    expect(rhythm.byHour[9]).toBe(1);
    expect(rhythm.byHour[21]).toBe(0);
    expect(rhythm.byHour[18]).toBe(0);
  });
});
