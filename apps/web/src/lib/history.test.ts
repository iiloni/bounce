import { addDays } from '@bounce/shared';
import { expect, it } from 'vitest';
import { makeTag } from '@/test/tags';
import { byTracker, completion, relativeTracker, usageTracker, use } from '@/test/trackers';
import {
  dayCounts,
  filterByDay,
  filterByTracker,
  groupByDay,
  historyEntries,
  monthSpan,
  trackersTagged,
} from './history';

const home = makeTag('home', 'Home');
const kitchen = makeTag('kitchen', 'Kitchen', 'home');
const fridge = makeTag('fridge', 'Fridge', 'kitchen');
const garden = makeTag('garden', 'Garden');
const tags = [home, kitchen, fridge, garden];

const sheets = relativeTracker('Bed sheets', 14, { primaryTagId: 'home' });
const coils = relativeTracker('Fridge coils', 180, { primaryTagId: 'garden' });
const lawn = relativeTracker('Lawn', 7, { primaryTagId: 'garden' });
const gone = relativeTracker('Gutters', 90, { deletedAt: '2026-11-01T00:00:00.000Z' });

it('lists every entry of the trackers that are not deleted, newest first', () => {
  const rows = [
    completion(sheets.id, '2026-11-01', null, { completedAt: '2026-11-01T08:00:00.000Z' }),
    completion(lawn.id, '2026-11-01', null, { completedAt: '2026-11-01T18:00:00.000Z' }),
    completion(lawn.id, '2026-11-20'),
    completion(gone.id, '2026-11-25'),
    completion(coils.id, '2026-10-02'),
  ];
  const entries = historyEntries([sheets, coils, lawn, gone], byTracker(...rows));
  expect(entries.map(({ row, tracker }) => `${row.completedOn} ${tracker.name}`)).toEqual([
    '2026-11-20 Lawn',
    '2026-11-01 Lawn',
    '2026-11-01 Bed sheets',
    '2026-10-02 Fridge coils',
  ]);
});

it("marks a tracker's second entry on a date, as its detail does, but not another tracker's", () => {
  const first = completion(lawn.id, '2026-11-01', null, { completedAt: '2026-11-01T08:00:00Z' });
  const second = completion(lawn.id, '2026-11-01', null, { completedAt: '2026-11-01T09:00:00Z' });
  const other = completion(sheets.id, '2026-11-01', null, { completedAt: '2026-11-01T10:00:00Z' });
  const entries = historyEntries([sheets, lawn], byTracker(second, other, first));
  expect(entries.map(({ row, duplicate }) => [row.id, duplicate])).toEqual([
    [other.id, false],
    [second.id, true],
    [first.id, false],
  ]);
});

it('never marks a use as a second entry, nor an entry as a second after a use', () => {
  const razor = usageTracker('Razor blade', 5);
  const used = use(razor.id, '2026-11-01', { completedAt: '2026-11-01T07:00:00Z' });
  const bounced = completion(razor.id, '2026-11-01', null, { completedAt: '2026-11-01T08:00:00Z' });
  const again = use(razor.id, '2026-11-01', { completedAt: '2026-11-01T09:00:00Z' });
  const entries = historyEntries([razor], byTracker(used, bounced, again));
  expect(entries.map(({ row, duplicate }) => [row.id, duplicate])).toEqual([
    [again.id, false],
    [bounced.id, false],
    [used.id, false],
  ]);
});

it("matches a tag's whole subtree, as a primary or a secondary tag", () => {
  const trackers = [sheets, coils, lawn];
  // Fridge coils is under Garden first, and has Fridge, under Home, besides.
  const trackerTags = [{ trackerId: coils.id, tagId: 'fridge' }];
  expect(trackersTagged(tags, trackers, trackerTags, 'home')).toEqual(
    new Set([sheets.id, coils.id]),
  );
  expect(trackersTagged(tags, trackers, trackerTags, 'kitchen')).toEqual(new Set([coils.id]));
  expect(trackersTagged(tags, trackers, trackerTags, 'garden')).toEqual(
    new Set([coils.id, lawn.id]),
  );
});

it('filters by tag and tracker together, and by day apart', () => {
  const rows = [
    completion(sheets.id, '2026-11-02'),
    completion(lawn.id, '2026-11-02'),
    completion(lawn.id, '2026-11-09'),
    completion(coils.id, '2026-11-05'),
  ];
  const entries = historyEntries([sheets, coils, lawn], byTracker(...rows));
  const garden = trackersTagged(tags, [sheets, coils, lawn], [], 'garden');
  const names = (kept: readonly { tracker: { name: string } }[]) =>
    kept.map(({ tracker }) => tracker.name);

  expect(filterByTracker(entries, { tagId: null, trackerId: null }, null)).toBe(entries);
  expect(names(filterByTracker(entries, { tagId: 'garden', trackerId: null }, garden))).toEqual([
    'Lawn',
    'Fridge coils',
    'Lawn',
  ]);
  expect(names(filterByTracker(entries, { tagId: 'garden', trackerId: lawn.id }, garden))).toEqual([
    'Lawn',
    'Lawn',
  ]);
  expect(filterByTracker(entries, { tagId: 'garden', trackerId: sheets.id }, garden)).toEqual([]);
  expect(names(filterByDay(entries, '2026-11-02'))).toEqual(['Lawn', 'Bed sheets']);
  expect(filterByDay(entries, null)).toBe(entries);
});

it('counts the entries on each date and groups them into runs of a date', () => {
  const rows = [
    completion(sheets.id, '2026-11-02'),
    completion(lawn.id, '2026-11-02'),
    completion(lawn.id, '2026-09-09'),
  ];
  const entries = historyEntries([sheets, lawn], byTracker(...rows));
  expect(dayCounts(entries)).toEqual(
    new Map([
      ['2026-11-02', 2],
      ['2026-09-09', 1],
    ]),
  );
  expect(groupByDay(entries).map(({ date, entries }) => [date, entries.length])).toEqual([
    ['2026-11-02', 2],
    ['2026-09-09', 1],
  ]);
  expect(monthSpan(entries)).toEqual({ newest: '2026-11-01', oldest: '2026-09-01' });
  expect(monthSpan([])).toEqual({ newest: null, oldest: null });
});

it('orders years of history from many trackers in one pass', () => {
  const trackers = Array.from({ length: 25 }, (_, index) => relativeTracker(`Tracker ${index}`, 7));
  // Five years of weekly entries for each, over 6,500 in all.
  const rows = trackers.flatMap((tracker, index) =>
    Array.from({ length: 261 }, (_, week) =>
      completion(tracker.id, addDays('2021-12-01', week * 7 + (index % 7))),
    ),
  );
  const started = performance.now();
  const entries = historyEntries(trackers, byTracker(...rows));
  const counts = dayCounts(entries);
  const elapsed = performance.now() - started;
  expect(entries).toHaveLength(rows.length);
  expect(entries.every(({ duplicate }) => !duplicate)).toBe(true);
  for (let index = 1; index < entries.length; index++)
    expect(entries[index - 1]!.row.completedOn >= entries[index]!.row.completedOn).toBe(true);
  expect([...counts.values()].reduce((sum, count) => sum + count, 0)).toBe(rows.length);
  // Generous, for a slow CI runner: it is a sort and a pass.
  expect(elapsed).toBeLessThan(1000);
});
