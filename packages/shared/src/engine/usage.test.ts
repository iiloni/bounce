import { describe, expect, it } from 'vitest';
import {
  averageDrift,
  completionDates,
  completionOutcome,
  orderCompletions,
  previewCompletion,
  recomputeCompletions,
} from './completions';
import { homeFreshness } from './home';
import { completionRhythm } from './insights';
import { currentDueOn, trackerState } from './state';
import {
  apply,
  every,
  log,
  monthly,
  remove,
  row,
  targets,
  tracker,
  usage,
  used,
} from './testing/builders';
import { usageCount } from './usage';

const at = (iso: string) => new Date(iso);

describe('the count', () => {
  it('keeps the order of a Bounce with no time and a later use when the Bounce syncs late', () => {
    const zone = 'UTC';
    const morning = at('2026-11-02T08:00:00Z');
    // Last bounced today, picked at 08:00: the device caps the noon placeholder at its clock.
    const device = completionDates(
      { completedAt: morning, timeKnown: false, completedOn: '2026-11-02', zone },
      morning,
    );
    expect(device.completedAt).toEqual(morning);
    // The server stores what the device sent at 13:00, and keeps it rather than noon.
    const server = completionDates(device, at('2026-11-02T13:00:00Z'));
    expect(server.completedAt).toEqual(morning);
    const use = used('2026-11-02', { completedAt: at('2026-11-02T09:00:00Z') });
    expect(usageCount([{ ...row('2026-11-02'), ...server }, use]).uses).toBe(1);
    // A placeholder from another day, or after noon, is noon.
    const moved = completionDates({ ...device, completedOn: '2026-11-01' }, morning);
    expect(moved.completedAt).toEqual(at('2026-11-01T12:00:00Z'));
    const late = { ...device, completedAt: at('2026-11-02T15:00:00Z') };
    expect(completionDates(late, at('2026-11-03T00:00:00Z')).completedAt).toEqual(
      at('2026-11-02T12:00:00Z'),
    );
  });

  it('puts a Bounce before a use it shares an instant with, whatever their ids', () => {
    const noon = at('2026-11-02T12:00:00Z');
    const bounced = row('2026-11-02', null, { completedAt: noon, id: 'b' });
    expect(usageCount([used('2026-11-02', { completedAt: noon, id: 'a' }), bounced]).uses).toBe(1);
    // Undoing the use's removal gives it a later id, which moves nothing.
    expect(usageCount([used('2026-11-02', { completedAt: noon, id: 'c' }), bounced]).uses).toBe(1);
  });

  it('counts the uses after the latest Bounce, in the order completions are in', () => {
    expect(usageCount([])).toEqual({ uses: 0, replacedOn: null, lastUsedOn: null });
    const history = [used('2026-11-03'), row('2026-11-02'), used('2026-11-01'), used('2026-11-04')];
    expect(usageCount(history)).toEqual({
      uses: 2,
      replacedOn: '2026-11-02',
      lastUsedOn: '2026-11-04',
    });
  });

  it('orders a use and a Bounce on one date by their instants', () => {
    const before = used('2026-11-02', { completedAt: at('2026-11-02T07:00:00Z') });
    const after = used('2026-11-02', { completedAt: at('2026-11-02T21:00:00Z') });
    const bounced = row('2026-11-02', null, { completedAt: at('2026-11-02T12:00:00Z') });
    expect(usageCount([after, bounced, before]).uses).toBe(1);
    // Instants as the device keeps them, as text.
    const text = [after, bounced, before].map((each) => ({
      ...each,
      completedAt: each.completedAt.toISOString(),
    }));
    expect(usageCount(text).uses).toBe(1);
  });

  it('counts every use while it was never bounced', () => {
    expect(usageCount([used('2026-11-01'), used('2026-11-02')])).toMatchObject({
      uses: 2,
      replacedOn: null,
    });
  });
});

describe('a usage tracker', () => {
  const razor = usage(5);
  const bounced = row('2026-11-01');
  const uses = (count: number) =>
    Array.from({ length: count }, (_, index) =>
      used(`2026-11-${String(index + 2).padStart(2, '0')}`),
    );

  it('needs a Bounce before anything is logged', () => {
    expect(trackerState(razor, [], '2026-11-30')).toMatchObject({
      phase: 'needsBounce',
      status: 'neverLogged',
      freshness: null,
      usage: { uses: 0, every: 5, lastUsedOn: null },
    });
  });

  it.each([
    [0, 'fresh', 'fresh', 1, 0],
    [3, 'fresh', 'fresh', 0.872, 0],
    [4, 'comingUp', 'comingUp', 0.64, 0],
    [5, 'needsBounce', 'dueToday', 0, 0],
    [7, 'needsBounce', 'overdue', 0, 0.36],
  ] as const)(
    'reads %i of 5 uses by the same curves as days',
    (count, phase, status, lead, severity) => {
      const state = trackerState(razor, [bounced, ...uses(count)], '2026-11-30');
      expect(state).toMatchObject({
        phase,
        status,
        lastCompletedOn: '2026-11-01',
        dueOn: null,
        daysUntilDue: null,
        elapsedDays: null,
        intervalDays: null,
        usage: { uses: count, every: 5 },
      });
      expect(state.lead).toBeCloseTo(lead, 2);
      expect(state.severity).toBeCloseTo(severity, 2);
      // Its freshness counts in Home Freshness %, as a tracker's days do.
      expect(state.freshness).not.toBeNull();
    },
  );

  it('is the same on any day: only uses move it', () => {
    const history = [bounced, ...uses(4)];
    expect(trackerState(razor, history, '2026-11-06')).toEqual(
      trackerState(razor, history, '2031-02-01'),
    );
    expect(currentDueOn(razor, history, '2026-11-30')).toBeNull();
  });

  it('takes a lead in uses, and escalates by uses past its count', () => {
    const early = usage(5, {}, 3);
    expect(trackerState(early, [bounced, ...uses(2)], '2026-11-30').phase).toBe('comingUp');
    // Its lead in days, kept for a dated schedule, is never read as uses.
    const days = usage(5, { leadDays: 3 });
    expect(trackerState(days, [bounced, ...uses(2)], '2026-11-30').phase).toBe('fresh');
    const steep = usage(5, { escalation: 'steep' });
    const over = [bounced, ...uses(6)];
    expect(trackerState(steep, over, '2026-11-30').severity).toBeGreaterThan(
      trackerState(razor, over, '2026-11-30').severity,
    );
  });

  it('starts again from a Bounce', () => {
    const history = [bounced, ...uses(6), row('2026-11-20')];
    expect(trackerState(razor, history, '2026-11-30')).toMatchObject({
      phase: 'fresh',
      lastCompletedOn: '2026-11-20',
      usage: { uses: 0, lastUsedOn: '2026-11-07' },
    });
  });

  it('weighs in Home Freshness %, lower the more it is used', () => {
    const weigh = (count: number) =>
      homeFreshness([
        {
          tracker: { priority: 'normal', deletedAt: null },
          state: trackerState(razor, [bounced, ...uses(count)], '2026-11-30'),
        },
      ]);
    expect(weigh(0)).toBe(100);
    expect(weigh(4)!).toBeLessThan(weigh(2)!);
    expect(weigh(7)!).toBeLessThan(weigh(5)!);
  });
});

describe('uses and what completions are for', () => {
  const sheets = every(7, 'day');

  it('are for nothing, and change nothing else', () => {
    const history = log(sheets, [row('2026-11-01')], '2026-11-08');
    const use = { ...used('2026-11-05'), dueOn: undefined, outsideWindow: undefined };
    const { dueOn: _, outsideWindow: __, ...completion } = use;
    expect(recomputeCompletions(sheets, history, { type: 'add', completion })).toEqual({
      own: { dueOn: null, outsideWindow: false },
      others: [],
      removed: null,
    });
  });

  it('leave a tracker with due dates as it would be without them', () => {
    const done = log(sheets, [row('2026-11-01')], '2026-11-08');
    const withUses = [...done, used('2026-11-10'), used('2026-11-08', { id: 'early' })];
    expect(trackerState(sheets, withUses, '2026-11-12')).toEqual(
      trackerState(sheets, done, '2026-11-12'),
    );
    // A completion after a use on its date is no duplicate of it.
    const next = log(sheets, withUses, '2026-11-15');
    expect(next.find(({ completedOn, kind }) => completedOn === '2026-11-15' && !kind)?.dueOn).toBe(
      '2026-11-15',
    );
    const calendar = tracker(monthly([1]));
    expect(trackerState(calendar, [used('2026-11-01')], '2026-11-02')).toEqual(
      trackerState(calendar, [], '2026-11-02'),
    );
  });

  it('are removed and restored without touching their neighbors', () => {
    const history = [...log(sheets, [row('2026-11-01')], '2026-11-08'), used('2026-11-08')];
    const id = history.at(-1)!.id;
    const { rows, restore } = remove(sheets, history, id);
    expect(rows).toEqual(history.slice(0, -1));
    expect(restore(sheets, rows, 'again')).toEqual([
      ...history.slice(0, -1),
      { ...history.at(-1)!, id: 'again' },
    ]);
    const moved = apply(sheets, history, {
      type: 'edit',
      id,
      completedOn: '2026-11-03',
      completedAt: at('2026-11-03T12:00:00Z'),
    });
    expect(moved.slice(0, -1)).toEqual(history.slice(0, -1));
  });

  it('leave a Bounce after a switch to counting for nothing, and its dated neighbor alone', () => {
    // Done on Nov 14 for Nov 8, then counted in uses from that day.
    const dated = log(sheets, [row('2026-11-01')], '2026-11-14', { id: 'dated' });
    expect(targets(dated).dated).toBe('2026-11-08');
    const razor = usage(5);
    const bounced = log(razor, dated, '2026-11-14', {
      id: 'bounced',
      completedAt: at('2026-11-14T18:00:00Z'),
    });
    expect(targets(bounced)).toMatchObject({ dated: '2026-11-08', bounced: null });
    // Removing the dated one gives the Bounce nothing of its target, and its undo restores it.
    const { rows, restore } = remove(razor, bounced, 'dated');
    expect(targets(rows)).toMatchObject({ bounced: null });
    expect(targets(restore(razor, rows, 'again'))).toMatchObject({
      again: '2026-11-08',
      bounced: null,
    });
    // Retimed it keeps its target; moved to another date it is for nothing.
    const retimed = apply(razor, bounced, {
      type: 'edit',
      id: 'dated',
      completedOn: '2026-11-14',
      completedAt: at('2026-11-14T07:00:00Z'),
    });
    expect(targets(retimed).dated).toBe('2026-11-08');
    const moved = apply(razor, bounced, {
      type: 'edit',
      id: 'dated',
      completedOn: '2026-11-13',
      completedAt: at('2026-11-13T12:00:00Z'),
    });
    expect(targets(moved)).toMatchObject({ dated: null, bounced: null });
  });

  it('say they are uses, and what is due after them', () => {
    const razor = usage(5);
    const history = [row('2026-11-01'), used('2026-11-02')];
    expect(completionOutcome(razor, history, history[1]!.id, '2026-11-03')).toEqual({
      kind: 'use',
      dueOn: null,
      outsideWindow: false,
      nextDueOn: null,
    });
    expect(completionOutcome(razor, history, history[0]!.id, '2026-11-03').kind).toBe('satisfies');
    const bounce = { completedOn: '2026-11-03', completedAt: at('2026-11-03T12:00:00Z') };
    expect(previewCompletion(razor, history, bounce, '2026-11-03').kind).toBe('satisfies');
    expect(previewCompletion(razor, history, { ...bounce, kind: 'use' }, '2026-11-03').kind).toBe(
      'use',
    );
  });

  it('count in neither drift nor rhythm', () => {
    const history = log(sheets, [row('2026-11-01')], '2026-11-09');
    const withUses = [used('2026-11-09', { id: 'a' }), ...history, used('2026-11-11', { id: 'b' })];
    expect(averageDrift(withUses)).toEqual(averageDrift(history));
    const timed = (rows: typeof history) => [
      {
        trackerId: 'sheets',
        completions: rows.map((each) => ({ ...each, timeKnown: true, zone: 'UTC' })),
      },
    ];
    expect(completionRhythm(timed(withUses))).toEqual(completionRhythm(timed(history)));
    // Ordered with the rest, but never what makes another a duplicate is up to the reader.
    expect(orderCompletions(withUses)).toHaveLength(4);
  });
});
