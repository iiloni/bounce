import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  averageDrift,
  type CompletionTarget,
  compareCompletions,
  completionDates,
  completionDrift,
  completionOutcome,
  type EngineCompletion,
  orderCompletions,
  previewCompletion,
  recomputeCompletions,
} from './completions';
import { dateInZone } from './dates';
import type { EngineTracker } from './schedule';
import { trackerState } from './state';
import { dates, holds, trackers } from './testing/arbitraries';
import {
  apply,
  every,
  log,
  logAll,
  monthly,
  remove,
  row,
  targets,
  tracker,
  unscheduled,
} from './testing/builders';
import { relativeDue, tap } from './testing/reference';

const at = (instant: string) => new Date(instant);

describe('the order of completions', () => {
  it('is the date, then the instant, then the id', () => {
    const rows = [
      row('2026-12-02', null, { id: 'e' }),
      row('2026-12-01', null, { id: 'd', completedAt: at('2026-12-01T09:00:00Z') }),
      row('2026-12-01', null, { id: 'b', completedAt: at('2026-12-01T10:00:00Z') }),
      row('2026-12-01', null, { id: 'a', completedAt: at('2026-12-01T10:00:00Z') }),
      // Logged in a zone a day behind: an earlier date can have a later instant.
      row('2026-11-30', null, { id: 'c', completedAt: at('2026-12-01T11:00:00Z') }),
    ];
    const ordered = orderCompletions(rows);
    expect(ordered.map(({ completion }) => completion.id)).toEqual(['c', 'd', 'a', 'b', 'e']);
    expect(ordered.map(({ duplicate }) => duplicate)).toEqual([false, false, true, true, false]);
    expect(compareCompletions(rows[0]!, rows[0]!)).toBe(0);
  });
});

describe('the dates of a completion', () => {
  const now = at('2026-12-01T17:00:00Z');
  const given = (fields: Partial<Parameters<typeof completionDates>[0]>) => ({
    completedAt: at('2026-12-01T04:30:00Z'),
    timeKnown: true,
    completedOn: '2020-01-01',
    zone: 'America/New_York',
    ...fields,
  });

  it('with a known time are that instant’s, whatever date came with it', () => {
    expect(completionDates(given({}), now)).toEqual({
      ...given({}),
      completedOn: '2026-11-30',
    });
    expect(completionDates(given({ zone: 'Europe/Berlin' }), now).completedOn).toBe('2026-12-01');
  });

  it('are at most the clock’s, for a device whose own is ahead', () => {
    const ahead = completionDates(given({ completedAt: at('2027-06-01T00:00:00Z') }), now);
    expect(ahead).toMatchObject({ completedAt: now, completedOn: '2026-12-01' });
    // Just before midnight in its zone, and just after it.
    const late = at('2026-12-02T04:59:59.999Z');
    const tap = given({ completedAt: at('2026-12-02T05:00:00Z') });
    expect(completionDates(tap, late).completedOn).toBe('2026-12-01');
    expect(completionDates(tap, at('2026-12-02T05:00:00Z')).completedOn).toBe('2026-12-02');
  });

  it('with only a day are its noon in the zone, capped, and never ahead of today there', () => {
    const day = (completedOn: string, zone = 'America/New_York', clock = now) =>
      completionDates(given({ timeKnown: false, completedOn, zone }), clock);
    expect(day('2026-11-20')).toMatchObject({
      timeKnown: false,
      completedOn: '2026-11-20',
      completedAt: at('2026-11-20T17:00:00Z'),
    });
    // Today before noon: noon would be ahead.
    expect(day('2026-12-01', 'America/New_York', at('2026-12-01T14:00:00Z'))).toMatchObject({
      completedOn: '2026-12-01',
      completedAt: at('2026-12-01T14:00:00Z'),
    });
    expect(day('2026-12-02')).toMatchObject({ completedOn: '2026-12-01', completedAt: now });
    // It is already tomorrow there.
    expect(day('2026-12-02', 'Pacific/Kiritimati')).toMatchObject({
      completedOn: '2026-12-02',
      completedAt: at('2026-12-01T17:00:00Z'),
    });
  });

  it('are noon on the days the clocks change', () => {
    const noon = (completedOn: string) =>
      completionDates(given({ timeKnown: false, completedOn }), now).completedAt.toISOString();
    expect(noon('2026-03-07')).toBe('2026-03-07T17:00:00.000Z');
    expect(noon('2026-03-08')).toBe('2026-03-08T16:00:00.000Z');
    expect(noon('2026-11-01')).toBe('2026-11-01T17:00:00.000Z');
    expect(noon('2026-10-31')).toBe('2026-10-31T16:00:00.000Z');
  });

  it('stay as they are when they are settled again, later', () => {
    holds(
      fc.property(
        fc.constantFrom('UTC', 'America/New_York', 'Pacific/Kiritimati', 'Asia/Kathmandu'),
        dates(400),
        fc.integer({ min: -3 * 86_400_000, max: 3 * 86_400_000 }),
        fc.boolean(),
        (zone, completedOn, offset, timeKnown) => {
          const clock = at(`${completedOn}T12:00:00Z`);
          const completedAt = new Date(clock.getTime() + offset);
          const stored = completionDates({ completedAt, timeKnown, completedOn, zone }, clock);
          expect(stored.completedAt <= clock).toBe(true);
          expect(stored.completedOn <= dateInZone(clock, zone)).toBe(true);
          const again = completionDates(stored, new Date(clock.getTime() + 60_000));
          expect(again.completedOn).toBe(stored.completedOn);
          if (timeKnown) expect(again).toEqual(stored);
        },
      ),
    );
  });
});

describe('targets of a relative tracker', () => {
  const sheets = every(14, 'day');

  it('are the previous date plus the interval', () => {
    expect(targets(logAll(sheets, ['2026-11-01', '2026-11-18', '2026-11-30']))).toEqual({
      '2026-11-01': null,
      '2026-11-18': '2026-11-15',
      '2026-11-30': '2026-12-02',
    });
  });

  it('count from Last Done, which has none itself', () => {
    const rows = log(sheets, [], '2026-11-01', { initial: true });
    expect(targets(log(sheets, rows, '2026-11-20'))).toEqual({
      '2026-11-01': null,
      '2026-11-20': '2026-11-15',
    });
  });

  it('move for the next one only when a past date is added, edited or removed', () => {
    const rows = logAll(sheets, ['2026-11-01', '2026-11-18', '2026-11-30']);
    const added = log(sheets, rows, '2026-11-08');
    expect(targets(added)).toEqual({
      '2026-11-01': null,
      '2026-11-08': '2026-11-15',
      '2026-11-18': '2026-11-22',
      '2026-11-30': '2026-12-02',
    });
    const edited = apply(sheets, added, {
      type: 'edit',
      id: '2026-11-08',
      completedOn: '2026-11-25',
      completedAt: at('2026-11-25T12:00:00Z'),
    });
    expect(targets(edited)).toEqual({
      '2026-11-01': null,
      '2026-11-08': '2026-12-02',
      // The one after its old place is left alone.
      '2026-11-18': '2026-11-22',
      '2026-11-30': '2026-12-09',
    });
    expect(targets(apply(sheets, edited, { type: 'remove', id: '2026-11-08' }))).toEqual({
      '2026-11-01': null,
      '2026-11-18': '2026-11-22',
      '2026-11-30': '2026-12-02',
    });
    expect(targets(apply(sheets, rows, { type: 'remove', id: '2026-11-01' }))).toEqual({
      '2026-11-18': null,
      '2026-11-30': '2026-12-02',
    });
  });

  it('use the schedule as it is now, for the rows judged again and no others', () => {
    const rows = logAll(sheets, ['2026-11-01', '2026-11-15', '2026-11-29']);
    const monthlySheets = every(1, 'month');
    expect(targets(log(monthlySheets, rows, '2026-11-08'))).toEqual({
      '2026-11-01': null,
      '2026-11-08': '2026-12-01',
      '2026-11-15': '2026-12-08',
      '2026-11-29': '2026-11-29',
    });
    // A second one that day, a removed second one and a new time of day change no history.
    const twice = log(monthlySheets, rows, '2026-11-15', { id: 'z' });
    expect(targets(twice)).toEqual({ ...targets(rows), z: '2026-11-15' });
    expect(targets(apply(monthlySheets, twice, { type: 'remove', id: 'z' }))).toEqual(
      targets(rows),
    );
    const retimed = apply(monthlySheets, rows, {
      type: 'edit',
      id: '2026-11-15',
      completedOn: '2026-11-15',
      completedAt: at('2026-11-15T20:00:00Z'),
    });
    expect(targets(retimed)).toEqual(targets(rows));
  });
});

describe('targets of a relative tracker after a schedule edit', () => {
  const rows = logAll(every(14, 'day'), ['2026-11-01', '2026-11-15', '2026-11-29']);
  const edited = every(1, 'month');

  it('stay when the previous date does', () => {
    const early = { id: 'early', completedAt: at('2026-11-15T06:00:00Z') };
    const twice = log(edited, rows, '2026-11-15', early);
    expect(targets(twice)).toEqual({ ...targets(rows), early: '2026-11-15' });
    for (const id of ['early', '2026-11-15']) {
      expect(recomputeCompletions(edited, twice, { type: 'remove', id }).others).toEqual([]);
    }
  });

  it('change only on the date one is moved onto, when that loses its previous date', () => {
    const before = logAll(every(14, 'day'), [
      '2026-11-01',
      '2026-11-08',
      '2026-11-15',
      '2026-11-29',
    ]);
    const moved = apply(edited, before, {
      type: 'edit',
      id: '2026-11-08',
      completedOn: '2026-11-15',
      completedAt: at('2026-11-15T20:00:00Z'),
    });
    expect(targets(moved)).toEqual({
      '2026-11-01': null,
      '2026-11-08': '2026-12-01',
      '2026-11-15': '2026-12-01',
      '2026-11-29': '2026-11-29',
    });
  });
});

// ADR 0005, "Later changes", and the recompute rules of the data model.
describe('targets of a calendar tracker', () => {
  const rent = tracker(monthly([1]));
  const november = [row('2026-11-01', '2026-11-01')];

  it('judge a stray tap again when the one before it is undone', () => {
    const rows = log(rent, log(rent, november, '2026-12-01'), '2026-12-03');
    expect(targets(rows)).toMatchObject({ '2026-12-01': '2026-12-01', '2026-12-03': 'null!' });
    const undone = apply(rent, rows, { type: 'remove', id: '2026-12-01' });
    expect(targets(undone)).toMatchObject({ '2026-12-03': '2026-12-01' });
  });

  it('are due or overdue again when the only one is undone', () => {
    const rows = log(rent, november, '2026-12-01');
    const undone = apply(rent, rows, { type: 'remove', id: '2026-12-01' });
    expect(undone).toEqual(november);
    expect(trackerState(rent, undone, '2026-12-03')).toMatchObject({
      status: 'overdue',
      dueOn: '2026-12-01',
    });
    expect(trackerState(rent, undone, '2027-01-01').window?.opensOn).toBe('2027-01-01');
  });

  it('follow a date edit: Dec 1 moved to Dec 20 leaves Dec 24 logged only', () => {
    const rows = log(rent, log(rent, november, '2026-12-01'), '2026-12-24');
    expect(targets(rows)['2026-12-24']).toBe('2027-01-01');
    const edited = apply(rent, rows, {
      type: 'edit',
      id: '2026-12-01',
      completedOn: '2026-12-20',
      completedAt: at('2026-12-20T12:00:00Z'),
    });
    expect(targets(edited)).toMatchObject({ '2026-12-01': '2026-12-01', '2026-12-24': 'null!' });
    expect(trackerState(rent, edited, '2026-12-25').window?.opensOn).toBe('2026-12-26');
  });

  it('end up the same when Dec 1 and Dec 3 arrive in the other order', () => {
    const first = log(rent, november, '2026-12-03');
    expect(targets(first)['2026-12-03']).toBe('2026-12-01');
    const both = log(rent, first, '2026-12-01');
    expect(targets(both)).toMatchObject({ '2026-12-01': '2026-12-01', '2026-12-03': 'null!' });
  });

  it('pass to the next occurrence when an earlier tap is added', () => {
    const rows = log(rent, november, '2026-12-20');
    const added = log(rent, rows, '2026-12-03');
    expect(targets(added)).toMatchObject({
      '2026-12-03': '2026-12-01',
      '2026-12-20': '2027-01-01',
    });
    const without = [...november, row('2026-12-03', '2026-12-01')];
    expect(trackerState(rent, without, '2026-12-04').window?.opensOn).toBe('2026-12-18');
  });

  it('judge again the date one is moved onto, as what came before it has changed', () => {
    const rows = log(rent, log(rent, november, '2026-12-01'), '2026-12-20');
    expect(targets(rows)['2026-12-20']).toBe('2027-01-01');
    for (const hour of ['06', '20']) {
      const moved = apply(rent, rows, {
        type: 'edit',
        id: '2026-12-01',
        completedOn: '2026-12-20',
        completedAt: at(`2026-12-20T${hour}:00:00Z`),
      });
      // Neither Dec 20 entry can be for Jan 1 with Dec 1 not done.
      expect(targets(moved)).toMatchObject({
        '2026-12-01': '2026-12-01',
        '2026-12-20': '2026-12-01',
      });
    }
  });

  it('leave later ones as they were', () => {
    // Dec 3 and Dec 10 were stray taps. Undoing Dec 1 gives it to Dec 3; Dec 10 keeps null.
    const rows = ['2026-12-01', '2026-12-03', '2026-12-10', '2026-12-24'].reduce(
      (list, date) => log(rent, list, date),
      november,
    );
    expect(targets(rows)).toMatchObject({ '2026-12-10': 'null!', '2026-12-24': '2027-01-01' });
    const undone = apply(rent, rows, { type: 'remove', id: '2026-12-01' });
    expect(targets(undone)).toMatchObject({
      '2026-12-03': '2026-12-01',
      '2026-12-10': 'null!',
      '2026-12-24': '2027-01-01',
    });
    const { others } = recomputeCompletions(rent, rows, { type: 'remove', id: '2026-12-01' });
    expect(others).toEqual([{ id: '2026-12-03', dueOn: '2026-12-01', outsideWindow: false }]);
  });

  it('keep what a date was for when its windows are edited, whatever else is logged', () => {
    const rows = ['2026-12-01', '2026-12-03', '2026-12-20'].reduce(
      (list, date) => log(rent, list, date),
      november,
    );
    expect(targets(rows)).toMatchObject({ '2026-12-03': 'null!', '2026-12-20': '2027-01-01' });
    for (const earlyDays of [5, 30]) {
      const edited = tracker(monthly([1], { earlyDays }));
      // A tap that satisfies nothing, its undo, and a stray one removed.
      const stray = log(edited, rows, '2026-12-10', { id: 'stray' });
      if (earlyDays === 5) {
        expect(targets(stray)).toEqual({ ...targets(rows), stray: 'null!' });
        expect(trackerState(edited, stray, '2026-12-21').dueOn).toBe('2027-02-01');
        expect(apply(edited, stray, { type: 'remove', id: 'stray' })).toEqual(rows);
      }
      const removed = apply(edited, rows, { type: 'remove', id: '2026-12-03' });
      expect(removed).toEqual(rows.filter(({ id }) => id !== '2026-12-03'));

      // A second one on a date, before or after the first, shares its target.
      for (const hour of ['06', '20']) {
        const completedAt = at(`2026-12-20T${hour}:00:00Z`);
        const twice = log(edited, rows, '2026-12-20', { id: 'twice', completedAt });
        expect(targets(twice)).toEqual({ ...targets(rows), twice: '2027-01-01' });
        // Either can go, or move to another time of day.
        for (const id of ['2026-12-20', 'twice']) {
          const change = { type: 'remove', id } as const;
          expect(recomputeCompletions(edited, twice, change).others).toEqual([]);
          for (const time of ['01', '23']) {
            const retimed = apply(edited, twice, {
              type: 'edit',
              id,
              completedOn: '2026-12-20',
              completedAt: at(`2026-12-20T${time}:00:00Z`),
            });
            expect(targets(retimed)).toEqual(targets(twice));
          }
        }
        // One moved there from a later date shares it too.
        const late = log(edited, rows, '2027-02-20', { id: 'late' });
        const moved = apply(edited, late, {
          type: 'edit',
          id: 'late',
          completedOn: '2026-12-20',
          completedAt,
        });
        expect(targets(moved)).toEqual({ ...targets(rows), late: '2027-01-01' });
      }
    }
  });

  it('keep the history of another rule', () => {
    const rows = log(rent, log(rent, november, '2026-12-01'), '2026-12-24');
    const after = tracker(monthly([10], { startsOn: '2026-12-26' }));
    const added = log(after, rows, '2026-12-15');
    expect(targets(added)).toEqual({ ...targets(rows), '2026-12-15': null });
    const edited = apply(after, rows, {
      type: 'edit',
      id: '2026-12-01',
      completedOn: '2026-12-02',
      completedAt: at('2026-12-02T12:00:00Z'),
    });
    expect(targets(edited)).toEqual(targets(rows));
    const removed = apply(after, rows, { type: 'remove', id: '2026-12-01' });
    expect(targets(removed)['2026-12-24']).toBe('2027-01-01');
    // A second one on a date shares that date's target, whichever was first.
    const earlier = log(after, rows, '2026-12-01', {
      id: 'early',
      completedAt: at('2026-12-01T06:00:00Z'),
    });
    expect(targets(earlier)).toEqual({ ...targets(rows), early: '2026-12-01' });
  });

  it('satisfy nothing once moved from a tracked date to before startsOn', () => {
    const to = tracker(monthly([1], { startsOn: '2026-12-02' }));
    const rows = log(to, [], '2026-12-05');
    expect(targets(rows)).toEqual({ '2026-12-05': '2027-01-01' });
    const moved = apply(to, rows, {
      type: 'edit',
      id: '2026-12-05',
      completedOn: '2026-11-28',
      completedAt: at('2026-11-28T12:00:00Z'),
    });
    expect(targets(moved)).toEqual({ '2026-12-05': null });
    expect(trackerState(to, moved, '2026-12-10').dueOn).toBe('2027-01-01');
  });

  it('keep their date when the home moves to another zone before they sync', () => {
    const instant = at('2026-12-01T04:30:00Z');
    const logged = dateInZone(instant, 'America/New_York');
    expect(logged).toBe('2026-11-30');
    const rows = log(rent, november, logged, { completedAt: instant });
    // The home is now in Berlin, where that instant was Dec 1. Nothing stored changes.
    const today = dateInZone(instant, 'Europe/Berlin');
    expect(today).toBe('2026-12-01');
    expect(targets(rows)).toEqual({ '2026-11-01': '2026-11-01', '2026-11-30': '2026-12-01' });
    expect(trackerState(rent, rows, today).dueOn).toBe('2027-01-01');
  });

  it('attach a flagged tap to the missed occurrence', () => {
    const set = tracker(monthly([1], { earlyDays: 10, lateDays: 5 }));
    expect(targets(log(set, november, '2026-12-07'))['2026-12-07']).toBe('2026-12-01!');
  });
});

describe('duplicates', () => {
  const rent = tracker(monthly([1]));
  const morning = { id: 'morning', completedAt: at('2026-12-01T08:00:00Z') };
  const evening = { id: 'evening', completedAt: at('2026-12-01T20:00:00Z') };

  it('share the primary, whichever arrives first', () => {
    for (const order of [
      [morning, evening],
      [evening, morning],
    ]) {
      const rows = order.reduce<EngineCompletion[]>(
        (list, fields) => log(rent, list, '2026-12-01', fields),
        [row('2026-11-01', '2026-11-01')],
      );
      expect(targets(rows)).toMatchObject({ morning: '2026-12-01', evening: '2026-12-01' });
    }
  });

  it('take over when the primary is removed, and leave all else alone', () => {
    let rows = log(rent, [row('2026-11-01', '2026-11-01')], '2026-12-01', morning);
    rows = log(rent, log(rent, rows, '2026-12-01', evening), '2026-12-03');
    for (const id of ['morning', 'evening']) {
      expect(recomputeCompletions(rent, rows, { type: 'remove', id })).toMatchObject({
        own: null,
        others: [],
      });
    }
  });

  it('follow when their primary is judged again', () => {
    let rows = log(rent, [row('2026-11-01', '2026-11-01')], '2026-12-20');
    rows = log(rent, rows, '2026-12-20', { id: 'again', completedAt: at('2026-12-20T22:00:00Z') });
    const { own, others } = recomputeCompletions(rent, rows, {
      type: 'add',
      completion: row('2026-12-03', null, { id: 'new' }),
    });
    expect(own).toEqual({ dueOn: '2026-12-01', outsideWindow: false });
    expect(others).toEqual([
      { id: '2026-12-20', dueOn: '2027-01-01', outsideWindow: false },
      { id: 'again', dueOn: '2027-01-01', outsideWindow: false },
    ]);
  });

  it('of the Last Done entry have no target, also when it comes second that day', () => {
    const sheets = every(14, 'day');
    const initial = log(sheets, [row('2026-11-10', null, { id: 'old' })], '2026-12-01', {
      ...morning,
      initial: true,
    });
    expect(targets(log(sheets, initial, '2026-12-01', evening))).toMatchObject({ evening: null });
    // Logged for an earlier time, it is the primary and the entry stays without one.
    const earlier = { id: 'dawn', completedAt: at('2026-12-01T05:00:00Z') };
    expect(targets(log(sheets, initial, '2026-12-01', earlier))).toMatchObject({
      dawn: '2026-11-24',
      morning: null,
    });
    // Without the entry, its duplicate is an ordinary completion.
    const alone = apply(sheets, log(sheets, initial, '2026-12-01', evening), {
      type: 'remove',
      id: 'morning',
    });
    expect(targets(alone)).toMatchObject({ evening: '2026-11-24' });
  });
});

describe('changes to the Last Done entry', () => {
  const sheets = every(14, 'day');
  const initial = row('2026-11-01', null, { id: 'initial', initial: true });

  it('never give it a target, and take one from its duplicates', () => {
    const rows = ['2026-11-16', '2026-12-01'].reduce(
      (list, on) => log(sheets, list, on),
      [initial],
    );
    expect(targets(rows)).toMatchObject({ '2026-11-16': '2026-11-15', '2026-12-01': '2026-11-30' });
    const moved = apply(sheets, rows, {
      type: 'edit',
      id: 'initial',
      completedOn: '2026-11-16',
      completedAt: at('2026-11-16T06:00:00Z'),
    });
    expect(targets(moved)).toEqual({
      initial: null,
      '2026-11-16': null,
      '2026-12-01': '2026-11-30',
    });
  });

  it('leave its duplicates without a target when their primary is moved away', () => {
    let rows = log(sheets, [initial], '2026-10-20');
    rows = log(sheets, rows, '2026-11-01', { id: 'dawn', completedAt: at('2026-11-01T05:00:00Z') });
    rows = log(sheets, rows, '2026-11-01', { id: 'dusk', completedAt: at('2026-11-01T20:00:00Z') });
    expect(targets(rows)).toMatchObject({ initial: null, dawn: '2026-11-03', dusk: '2026-11-03' });
    const moved = apply(sheets, rows, {
      type: 'edit',
      id: 'dawn',
      completedOn: '2026-11-05',
      completedAt: at('2026-11-05T05:00:00Z'),
    });
    expect(targets(moved)).toMatchObject({ initial: null, dusk: null, dawn: '2026-11-15' });
  });
});

describe('undoing a removal', () => {
  const sheets = every(14, 'day');
  const rows = logAll(sheets, ['2026-11-01', '2026-11-18', '2026-11-30']);
  const edited = every(1, 'month');

  it('brings the entry back with its target, and its neighbor’s, after a schedule edit', () => {
    const gone = remove(edited, rows, '2026-11-18');
    expect(targets(gone.rows)).toEqual({ '2026-11-01': null, '2026-11-30': '2026-12-01' });
    const back = gone.restore(edited, gone.rows, 'back');
    expect(targets(back)).toEqual({
      '2026-11-01': null,
      back: '2026-11-15',
      '2026-11-30': '2026-12-02',
    });
    // Logged afresh, both would have been judged by the schedule as it is now.
    const { dueOn: _, outsideWindow: __, ...entry } = rows[1]!;
    const again = apply(edited, gone.rows, { type: 'add', completion: entry });
    expect(targets(again)).toMatchObject({
      '2026-11-18': '2026-12-01',
      '2026-11-30': '2026-12-18',
    });
  });

  it('puts the neighbor back also when the removal left its target as it was', () => {
    // Judged again by the edited schedule, the neighbor happens to get the same date.
    const weekly = every(29, 'day');
    const gone = remove(weekly, rows, '2026-11-18');
    expect(targets(gone.rows)['2026-11-30']).toBe('2026-11-30');
    const same = rows.map((each) =>
      each.id === '2026-11-30' ? { ...each, dueOn: '2026-11-30' } : each,
    );
    const kept = remove(weekly, same, '2026-11-18');
    expect(targets(kept.rows)['2026-11-30']).toBe('2026-11-30');
    expect(targets(kept.restore(weekly, kept.rows, 'back'))['2026-11-30']).toBe('2026-11-30');
  });

  it('ignores a schedule edited in between', () => {
    const rent = tracker(monthly([1]));
    const history = logAll(rent, ['2026-11-01', '2026-12-01', '2026-12-20']);
    const gone = remove(rent, history, '2026-12-01');
    expect(targets(gone.rows)).toEqual({ '2026-11-01': '2026-11-01', '2026-12-20': '2026-12-01' });
    for (const after of [edited, tracker(monthly([10], { startsOn: '2026-12-26' }))]) {
      expect(targets(gone.restore(after, gone.rows, 'back'))).toEqual({
        '2026-11-01': '2026-11-01',
        back: '2026-12-01',
        '2026-12-20': '2027-01-01',
      });
    }
  });

  it('leaves what was logged in between, and judges the next one by what is there now', () => {
    const gone = remove(sheets, rows, '2026-11-18');
    // The same chore, logged again for a later day.
    const between = log(sheets, gone.rows, '2026-11-20', { id: 'again' });
    expect(targets(between)).toMatchObject({ again: '2026-11-15', '2026-11-30': '2026-12-04' });
    expect(targets(gone.restore(edited, between, 'back'))).toEqual({
      '2026-11-01': null,
      back: '2026-11-15',
      again: '2026-12-18',
      '2026-11-30': '2026-12-04',
    });
  });

  it('shares the target of its date with what was logged there in between', () => {
    const gone = remove(edited, rows, '2026-11-18');
    const between = log(edited, gone.rows, '2026-11-18', { id: 'again' });
    expect(targets(between)).toMatchObject({ again: '2026-12-01', '2026-11-30': '2026-12-18' });
    const back = gone.restore(edited, between, 'back');
    expect(targets(back)).toMatchObject({
      again: '2026-12-01',
      back: '2026-12-01',
      '2026-11-30': '2026-12-18',
    });
  });

  it('twice, from two devices, keeps both with one target', () => {
    const gone = remove(edited, rows, '2026-11-18');
    const once = gone.restore(edited, gone.rows, 'one');
    expect(targets(gone.restore(edited, once, 'two'))).toEqual({
      ...targets(once),
      two: '2026-11-15',
    });
  });

  it('of the Last Done entry takes its duplicate’s target again, whichever sorts first', () => {
    // Both are noon placeholders, so only the ids order them, and the entry's is now the later.
    const initial = row('2026-11-18', null, { id: 'a', initial: true });
    const history = log(sheets, [row('2026-11-01'), initial], '2026-11-18', { id: 'b' });
    expect(targets(history)).toEqual({ '2026-11-01': null, a: null, b: null });
    const gone = remove(sheets, history, 'a');
    expect(targets(gone.rows)).toMatchObject({ b: '2026-11-15' });
    expect(targets(gone.restore(sheets, gone.rows, 'z'))).toMatchObject({ z: null, b: null });
  });

  it('is exact on any history, whatever edits its schedule has seen', () => {
    const step = fc.record({
      on: fc.oneof(dates(40), dates(4)),
      hour: fc.integer({ min: 9, max: 12 }),
      initial: fc.integer({ min: 0, max: 5 }).map((roll) => roll === 0),
      edit: fc.option(busy, { freq: 3 }),
    });
    holds(
      fc.property(
        busy,
        fc.array(step, { minLength: 1, maxLength: 10 }),
        fc.option(busy),
        fc.array(fc.nat(), { minLength: 1, maxLength: 3 }),
        (start, steps, between, picks) => {
          let to: EngineTracker = start;
          let history: EngineCompletion[] = [];
          for (const [index, { edit, ...entry }] of steps.entries()) {
            if (edit) to = edit;
            history = log(to, history, entry.on, fieldsOf(entry, `a${index}`));
          }
          // One or more removals, undone last first.
          const undos: { restore: ReturnType<typeof remove>['restore']; id: string }[] = [];
          let now = history;
          for (const pick of picks.slice(0, history.length)) {
            const chosen = now[pick % now.length]!;
            const gone = remove(to, now, chosen.id);
            now = gone.rows;
            undos.push({ restore: gone.restore, id: chosen.id });
          }
          const after = between ?? to;
          const ids = new Map<string, string>();
          for (const [index, { restore, id }] of undos.reverse().entries()) {
            ids.set(id, `z${index}`);
            now = restore(after, now, `z${index}`);
          }
          const found = Object.fromEntries(
            history.map(({ id }) => [id, targets(now)[ids.get(id) ?? id]]),
          );
          expect(found).toEqual(targets(history));
          expect(now).toHaveLength(history.length);
        },
      ),
      1500,
    );
  });

  it('touches its own date and the next one only, whatever was logged in between', () => {
    const entry = fc.record({
      on: fc.oneof(dates(40), dates(4)),
      hour: fc.integer({ min: 9, max: 12 }),
      initial: fc.integer({ min: 0, max: 5 }).map((roll) => roll === 0),
    });
    holds(
      fc.property(
        busy,
        fc.array(entry, { minLength: 1, maxLength: 8 }),
        fc.array(entry, { minLength: 1, maxLength: 3 }),
        fc.option(busy),
        fc.nat(),
        fc.option(fc.nat()),
        (start, list, later, edit, pick, alsoRemoved) => {
          const history = list.reduce<EngineCompletion[]>(
            (rows, each, index) => log(start, rows, each.on, fieldsOf(each, `a${index}`)),
            [],
          );
          const chosen = history[pick % history.length]!;
          const gone = remove(start, history, chosen.id);
          const after = edit ?? start;
          let now = later.reduce<EngineCompletion[]>(
            (rows, each, index) => log(after, rows, each.on, fieldsOf(each, `b${index}`)),
            gone.rows,
          );
          if (alsoRemoved !== null)
            now = remove(after, now, now[alsoRemoved % now.length]!.id).rows;
          const back = gone.restore(after, now, 'z');
          const dateOf = new Map(back.map(({ id, completedOn }) => [id, completedOn]));
          const next = now
            .map(({ completedOn }) => completedOn)
            .filter((date) => date > chosen.completedOn)
            .sort()[0];
          for (const [id, target] of Object.entries(targets(back))) {
            if (id === 'z' || targets(now)[id] === target) continue;
            expect([chosen.completedOn, next]).toContain(dateOf.get(id));
          }
          for (const { completedOn, initial, dueOn, outsideWindow } of back) {
            const others = back.filter((each) => each.completedOn === completedOn && !each.initial);
            if (initial) expect(dueOn).toBeNull();
            else {
              expect(new Set(others.map((each) => each.dueOn))).toEqual(new Set([dueOn]));
              expect(others.every((each) => each.outsideWindow === outsideWindow)).toBe(true);
            }
          }
        },
      ),
      1000,
    );
  });
});

describe('what a tap would do', () => {
  const rent = tracker(monthly([1], { earlyDays: 10, lateDays: 5 }));
  const november = [row('2026-11-01', '2026-11-01')];
  const preview = (to: EngineTracker, rows: EngineCompletion[], on: string, today = on) =>
    previewCompletion(to, rows, { completedOn: on, completedAt: at(`${on}T15:00:00Z`) }, today);

  it.each([
    ['2026-11-15', 'satisfiesNothing', null, true, '2026-12-01'],
    ['2026-11-21', 'satisfies', '2026-12-01', false, '2027-01-01'],
    ['2026-12-07', 'satisfies', '2026-12-01', true, '2027-01-01'],
    ['2026-12-22', 'satisfies', '2027-01-01', false, '2027-02-01'],
    ['2026-11-01', 'duplicate', '2026-11-01', false, '2026-12-01'],
  ])('on %s it %s', (on, kind, dueOn, outsideWindow, nextDueOn) => {
    expect(preview(rent, november, on)).toEqual({ kind, dueOn, outsideWindow, nextDueOn });
  });

  it('names the date due now for a backdated tap', () => {
    const rows = log(rent, log(rent, november, '2026-12-01'), '2027-01-01');
    expect(preview(rent, rows, '2026-12-05', '2027-01-05')).toEqual({
      kind: 'satisfiesNothing',
      dueOn: null,
      outsideWindow: true,
      nextDueOn: '2027-02-01',
    });
    expect(preview(rent, rows, '2025-12-05', '2027-01-05')).toMatchObject({
      kind: 'satisfiesNothing',
      outsideWindow: false,
      nextDueOn: '2027-02-01',
    });
  });

  it('counts for a never-logged tracker', () => {
    const to = tracker(monthly([1], { startsOn: '2026-11-10', earlyDays: 5 }));
    expect(preview(to, [], '2026-11-15')).toEqual({
      kind: 'satisfiesNothing',
      dueOn: null,
      outsideWindow: true,
      nextDueOn: '2026-12-01',
    });
    expect(preview(every(14, 'day'), [], '2026-11-29')).toEqual({
      kind: 'satisfies',
      dueOn: null,
      outsideWindow: false,
      nextDueOn: '2026-12-13',
    });
  });

  it('is a duplicate on the day of Last Done', () => {
    const to = tracker(monthly([1], { startsOn: '2026-11-30' }));
    const rows = [row('2026-11-29', null, { initial: true })];
    expect(preview(to, rows, '2026-11-29')).toEqual({
      kind: 'duplicate',
      dueOn: null,
      outsideWindow: false,
      nextDueOn: '2026-12-01',
    });
    expect(completionOutcome(to, rows, '2026-11-29', '2026-11-29').kind).toBe('initial');
  });

  it('is read from what was stored after a switch of schedule type', () => {
    const stray = [row('2026-12-03', { dueOn: null, outsideWindow: true }, { id: 'stray' })];
    const kind = (to: EngineTracker, rows: EngineCompletion[], id: string) =>
      completionOutcome(to, rows, id, '2026-12-10').kind;
    expect(kind(rent, stray, 'stray')).toBe('satisfiesNothing');
    expect(kind(every(14, 'day'), stray, 'stray')).toBe('satisfiesNothing');
    // A first relative completion and a tap before startsOn are stored alike.
    const first = [row('2026-12-03', null, { id: 'first' })];
    expect(kind(every(14, 'day'), first, 'first')).toBe('satisfies');
    expect(kind(rent, first, 'first')).toBe('satisfiesNothing');
  });

  it('is told the same before and after, and the preview changes nothing', () => {
    holds(
      fc.property(
        trackers,
        fc.array(dates(150), { maxLength: 8 }),
        dates(150),
        dates(150),
        (to, history, on, today) => {
          const rows = history.reduce<EngineCompletion[]>(
            (list, date, index) => log(to, list, date, { id: `${index}` }),
            [],
          );
          const copy = structuredClone(rows);
          const before = preview(to, rows, on, today);
          expect(rows).toEqual(copy);
          const logged = log(to, rows, on, { id: 'x', completedAt: at(`${on}T15:00:00Z`) });
          expect(completionOutcome(to, logged, 'x', today)).toEqual(before);
          if (before.kind === 'satisfiesNothing' && history.length > 0) {
            expect(before.nextDueOn).toBe(trackerState(to, rows, today).occurrence);
          }
        },
      ),
    );
  });
});

describe('drift', () => {
  it('is the days from the target, negative when early', () => {
    expect(completionDrift(row('2026-12-04', '2026-12-01'))).toBe(3);
    expect(completionDrift(row('2026-11-28', '2026-12-01'))).toBe(-3);
    expect(completionDrift(row('2026-12-04'))).toBeNull();
  });

  it('averages completions with a target, without duplicates and Last Done', () => {
    expect(averageDrift([])).toBeNull();
    expect(averageDrift([row('2026-11-01', null, { initial: true })])).toBeNull();
    expect(
      averageDrift([
        row('2026-11-01', null, { initial: true }),
        row('2026-12-04', '2026-12-01'),
        row('2026-12-04', '2026-12-01', { id: 'twice', completedAt: at('2026-12-04T20:00:00Z') }),
        row('2026-12-10', { dueOn: null, outsideWindow: true }),
        row('2026-12-31', '2027-01-01'),
      ]),
    ).toEqual({ days: 1, count: 2 });
  });
});

describe('a change that cannot be made', () => {
  it('is refused', () => {
    const rows = [row('2026-12-01')];
    const to = every(1, 'day');
    expect(() => recomputeCompletions(to, rows, { type: 'remove', id: 'x' })).toThrow('No such');
    expect(() => recomputeCompletions(to, rows, { type: 'add', completion: rows[0]! })).toThrow(
      'already exists',
    );
    const { removed } = recomputeCompletions(to, rows, { type: 'remove', id: '2026-12-01' });
    const restore = { type: 'restore', completion: rows[0]!, removed: removed! } as const;
    expect(() => recomputeCompletions(to, rows, restore)).toThrow('already exists');
    expect(() => log(to, rows, '2026-02-30')).toThrow(RangeError);
  });
});

/** The rule of the data model with no shortcuts, to compare the recompute with. */
function literalTarget(to: EngineTracker, rows: EngineCompletion[], on: string): CompletionTarget {
  if (to.scheduleType === 'fixed_calendar') return tap(to.schedule, rows, on);
  if (to.scheduleType === 'none' || to.scheduleType === 'usage') {
    return { dueOn: null, outsideWindow: false };
  }
  const earlier = rows.map(({ completedOn }) => completedOn).filter((date) => date < on);
  const last = earlier.sort().at(-1);
  return { dueOn: last ? relativeDue(to.schedule, last) : null, outsideWindow: false };
}

function literally(to: EngineTracker, rows: EngineCompletion[], judged: string) {
  const ordered = rows.map((each) => ({ ...each })).sort(compareCompletions);
  const next = ordered.find(({ completedOn }) => completedOn > judged)?.completedOn;
  for (const date of next ? [judged, next] : [judged]) {
    const [primary, ...rest] = ordered.filter(({ completedOn }) => completedOn === date);
    if (!primary) continue;
    const none = { dueOn: null, outsideWindow: false };
    // Rows made in order have no target before `startsOn`, and one moved there loses its own.
    const history = to.scheduleType === 'fixed_calendar' && date < to.schedule.startsOn;
    Object.assign(primary, history || primary.initial ? none : literalTarget(to, ordered, date));
    for (const duplicate of rest) {
      const { dueOn, outsideWindow } = duplicate.initial ? none : primary;
      Object.assign(duplicate, { dueOn, outsideWindow });
    }
  }
  return targets(ordered);
}

interface Entry {
  on: string;
  hour: number;
  initial: boolean;
}
const entries = (maxLength: number) =>
  fc.array(
    fc.record({
      // Often on the same few dates, so that some are duplicates.
      on: fc.oneof(dates(40), dates(4)),
      hour: fc.integer({ min: 0, max: 23 }),
      initial: fc.constant(false),
    }),
    { maxLength, minLength: 1 },
  );
const fieldsOf = ({ on, hour, initial }: Entry, id: string) => ({
  id,
  initial,
  completedAt: at(`${on}T${String(hour).padStart(2, '0')}:00:00Z`),
});
/** A history made in order, as one device with nothing to correct would. */
const inOrder = (to: EngineTracker, list: Entry[]) =>
  [...list]
    .sort((a, b) => (a.on === b.on ? a.hour - b.hour : a.on < b.on ? -1 : 1))
    .reduce<EngineCompletion[]>(
      (rows, entry, index) => log(to, rows, entry.on, fieldsOf(entry, `${index}`)),
      [],
    );
/** Trackers whose rule starts inside, or before, the dates entries fall on. */
const busy = fc.tuple(trackers, dates(45)).map(([to, startsOn]) =>
  to.scheduleType === 'fixed_calendar'
    ? {
        ...to,
        schedule: { ...to.schedule, startsOn, interval: Math.min(to.schedule.interval, 2) },
      }
    : to,
);

describe('changes in general', () => {
  it('match the rule written out, on a history made in order', () => {
    holds(
      fc.property(
        busy,
        entries(10),
        entries(1),
        fc.nat(),
        fc.constantFrom('add' as const, 'edit' as const, 'remove' as const),
        (to, list, [entry], pick, type) => {
          const rows = inOrder(to, list);
          // Made in order, every row is what its own date says.
          for (const each of rows) {
            expect({ dueOn: each.dueOn, outsideWindow: each.outsideWindow }).toEqual(
              literalTarget(to, rows, each.completedOn),
            );
          }
          const chosen = rows[pick % rows.length]!;
          if (type === 'add') {
            const after = log(to, rows, entry!.on, fieldsOf(entry!, 'x'));
            const raw = [...rows, row(entry!.on, null, fieldsOf(entry!, 'x'))];
            expect(targets(after)).toEqual(literally(to, raw, entry!.on));
          } else if (type === 'remove') {
            const after = apply(to, rows, { type, id: chosen.id });
            const raw = rows.filter((each) => each !== chosen);
            expect(targets(after)).toEqual(literally(to, raw, chosen.completedOn));
          } else {
            const moved = { completedOn: entry!.on, completedAt: fieldsOf(entry!, '').completedAt };
            const after = apply(to, rows, { type, id: chosen.id, ...moved });
            const raw = rows.map((each) => (each === chosen ? { ...each, ...moved } : each));
            expect(targets(after)).toEqual(literally(to, raw, entry!.on));
          }
        },
      ),
      600,
    );
  });

  it('are undone exactly', () => {
    holds(
      fc.property(busy, entries(10), entries(1), fc.nat(), (to, list, [entry], pick) => {
        const rows = inOrder(to, list);
        const added = log(to, rows, entry!.on, fieldsOf(entry!, 'x'));
        expect(apply(to, added, { type: 'remove', id: 'x' })).toEqual(rows);

        const chosen = rows[pick % rows.length]!;
        const removed = apply(to, rows, { type: 'remove', id: chosen.id });
        const restored = log(to, removed, chosen.completedOn, chosen);
        expect(targets(restored)).toEqual(targets(rows));

        // A tap dated after everything else is undone exactly whatever the history is.
        const latest = { on: '2028-12-01', hour: 9, initial: false };
        const messy = list.map(({ on }, index) => row(on, null, { id: `${index}` }));
        const tapped = log(to, messy, latest.on, fieldsOf(latest, 'x'));
        expect(tapped.slice(0, -1)).toEqual(messy);
        expect(apply(to, tapped, { type: 'remove', id: 'x' })).toEqual(messy);
      }),
      400,
    );
  });

  it('come out the same for two taps in either order', () => {
    holds(
      fc.property(busy, entries(1), entries(1), (to, [a], [b]) => {
        const first = log(to, log(to, [], a!.on, fieldsOf(a!, 'a')), b!.on, fieldsOf(b!, 'b'));
        const other = log(to, log(to, [], b!.on, fieldsOf(b!, 'b')), a!.on, fieldsOf(a!, 'a'));
        expect(targets(first)).toEqual(targets(other));
      }),
      400,
    );
  });

  it('touch one neighbor at most, whatever came before, and duplicates follow their primary', () => {
    const operations = fc.array(
      fc.record({
        type: fc.constantFrom('add' as const, 'add' as const, 'edit' as const, 'remove' as const),
        entry: fc.record({
          on: fc.oneof(dates(30), dates(3)),
          hour: fc.integer({ min: 0, max: 23 }),
          initial: fc.integer({ min: 0, max: 3 }).map((roll) => roll === 0),
        }),
        pick: fc.nat(),
        // Now and then the schedule is edited in between.
        edit: fc.option(busy, { freq: 6 }),
      }),
      { maxLength: 14 },
    );
    holds(
      fc.property(busy, operations, (start, list) => {
        let to: EngineTracker = start;
        let rows: EngineCompletion[] = [];
        for (const [index, { type, entry, pick, edit }] of list.entries()) {
          if (edit) to = edit;
          const chosen = rows[pick % Math.max(1, rows.length)];
          if (type !== 'add' && !chosen) continue;
          const fields = fieldsOf(entry, `${index}`);
          const before = new Map(rows.map((each) => [each.id, each]));
          const change =
            type === 'add'
              ? ({ type, completion: { ...fields, completedOn: entry.on } } as const)
              : type === 'remove'
                ? ({ type, id: chosen!.id } as const)
                : ({
                    type,
                    id: chosen!.id,
                    completedOn: entry.on,
                    completedAt: fields.completedAt,
                  } as const);
          const { own, others } = recomputeCompletions(to, rows, change);
          rows = apply(to, rows, change);

          expect(own === null).toBe(type === 'remove');
          const place = type === 'remove' ? chosen!.completedOn : entry.on;
          const next = rows
            .map(({ completedOn }) => completedOn)
            .filter((date) => date > place)
            .sort()[0];
          const allowed = [place, next, type === 'edit' ? chosen!.completedOn : place];
          for (const other of others) {
            const was = before.get(other.id)!;
            expect(allowed).toContain(was.completedOn);
            expect(was.dueOn !== other.dueOn || was.outsideWindow !== other.outsideWindow).toBe(
              true,
            );
          }

          const primaries = new Map<string, EngineCompletion>();
          for (const { completion } of orderCompletions(rows)) {
            const primary = primaries.get(completion.completedOn) ?? completion;
            primaries.set(completion.completedOn, primary);
            if (completion.initial) expect(completion.dueOn).toBeNull();
            else expect(completion.dueOn).toBe(primary.dueOn);
            if (!completion.initial) expect(completion.outsideWindow).toBe(primary.outsideWindow);
          }
          // Any history can be shown.
          trackerState(to, rows, entry.on);
        }
      }),
      300,
    );
  });
});

describe('a tracker with no schedule', () => {
  const sponge = unscheduled();
  const today = '2026-12-01';

  it('gives every completion no target, and each one counts as done', () => {
    const rows = logAll(sponge, ['2026-11-01', '2026-11-20', '2026-11-05']);
    expect(targets(rows)).toEqual({ '2026-11-01': null, '2026-11-20': null, '2026-11-05': null });
    for (const { id } of rows) {
      expect(completionOutcome(sponge, rows, id, today)).toEqual({
        kind: 'satisfies',
        dueOn: null,
        outsideWindow: false,
        nextDueOn: null,
      });
    }
    expect(previewCompletion(sponge, rows, row(today), today).kind).toBe('satisfies');
    expect(averageDrift(rows)).toBeNull();
  });

  it('keeps the duplicate and the Last Done entry apart', () => {
    const rows = [
      row('2026-11-01', null, { id: 'a', initial: true }),
      row('2026-11-20', null, { id: 'b' }),
      row('2026-11-20', null, { id: 'c', completedAt: at('2026-11-20T13:00:00Z') }),
    ];
    const kind = (id: string) => completionOutcome(sponge, rows, id, today).kind;
    expect([kind('a'), kind('b'), kind('c')]).toEqual(['initial', 'satisfies', 'duplicate']);
  });

  it('leaves the targets a schedule it had gave, and reads those entries as done', () => {
    const bins = tracker(monthly([1], { startsOn: '2026-10-01', earlyDays: 1 }));
    const before = logAll(bins, ['2026-10-01', '2026-10-15', '2026-11-01']);
    expect(targets(before)).toEqual({
      '2026-10-01': '2026-10-01',
      '2026-10-15': 'null!',
      '2026-11-01': '2026-11-01',
    });
    expect(completionOutcome(bins, before, '2026-10-15', today).kind).toBe('satisfiesNothing');
    const after = log(sponge, before, '2026-11-20');
    expect(targets(after)).toEqual({ ...targets(before), '2026-11-20': null });
    expect(completionOutcome(sponge, after, '2026-10-15', today).kind).toBe('satisfies');
    // Removing the entry after a target leaves it as it was; undoing that puts it back.
    const { rows, restore } = remove(sponge, after, '2026-11-01');
    expect(targets(rows)).toEqual({
      '2026-10-01': '2026-10-01',
      '2026-10-15': 'null!',
      '2026-11-20': null,
    });
    expect(targets(restore(sponge, rows, 'back'))).toEqual({
      '2026-10-01': '2026-10-01',
      '2026-10-15': 'null!',
      '2026-11-20': null,
      back: '2026-11-01',
    });
  });

  it('moves an edited entry without giving it a target', () => {
    const rows = logAll(sponge, ['2026-11-01', '2026-11-20']);
    const edited = apply(sponge, rows, {
      type: 'edit',
      id: '2026-11-01',
      completedOn: '2026-11-25',
      completedAt: at('2026-11-25T12:00:00Z'),
    });
    expect(targets(edited)).toEqual({ '2026-11-01': null, '2026-11-20': null });
  });
});
