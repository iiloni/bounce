import { describe, expect, it } from 'vitest';
import { makeTag } from '@/test/tags';
import {
  byTracker,
  completion,
  monthlyTracker,
  relativeTracker,
  unscheduledTracker,
  usageTracker,
  use,
} from '@/test/trackers';
import {
  type CatalogView,
  catalogEntries,
  catalogViewSchema,
  DEFAULT_CATALOG_VIEW,
  durationBand,
  facetCounts,
  filterCount,
  filterEntries,
  folded,
  groupEntries,
  isFiltered,
  NO_PRIMARY_TAG,
} from './catalog';

const TODAY = '2026-12-03';

const home = makeTag('home', 'Home', null, { color: 'teal' });
const kitchen = makeTag('kitchen', 'Kitchen', 'home');
const filters = makeTag('filters', 'Filters', 'kitchen');
const car = makeTag('car', 'Car');
const quick = makeTag('quick', 'Quick');
// Tree order, as `useTags` gives them.
const tags = [car, home, kitchen, filters, quick];

const sheets = relativeTracker('Bed sheets', 14, { primaryTagId: 'home', energy: 'low' });
const cartridge = relativeTracker('Café cartridge', 30, {
  primaryTagId: 'filters',
  durationMinutes: 10,
  priority: 'high',
});
const tyres = relativeTracker('Tyres', 90, { primaryTagId: 'car', durationMinutes: 45 });
const rent = monthlyTracker('Rent', [1], '2026-01-01', { energy: 'high', priority: 'low' });
const gone = relativeTracker('Gutters', 180, { deletedAt: '2026-11-01T00:00:00.000Z' });

const view = (changes: Partial<CatalogView> = {}): CatalogView => ({
  ...DEFAULT_CATALOG_VIEW,
  ...changes,
});

const { active, deleted } = catalogEntries(
  [sheets, cartridge, tyres, rent, gone],
  byTracker(completion(sheets.id, '2026-11-16')),
  new Map([[rent.id, ['quick']]]),
  TODAY,
);
const names = (entries: { tracker: { name: string } }[]) =>
  entries.map(({ tracker }) => tracker.name);

describe('the catalog’s entries', () => {
  it('keeps the deleted apart, each with its state and secondary tags', () => {
    expect(names(active)).toEqual(['Bed sheets', 'Café cartridge', 'Tyres', 'Rent']);
    expect(names(deleted)).toEqual(['Gutters']);
    expect(active[0]?.state.status).toBe('overdue');
    expect(active[1]?.state.status).toBe('neverLogged');
    expect(active.find(({ tracker }) => tracker === rent)?.tagIds).toEqual(['quick']);
    expect(active[0]?.tagIds).toEqual([]);
  });
});

describe('filtering', () => {
  it('searches names without case or accents', () => {
    expect(folded('Café')).toBe('cafe');
    expect(names(filterEntries(active, view(), ' CAFE ', tags))).toEqual(['Café cartridge']);
    expect(names(filterEntries(active, view(), '', tags))).toHaveLength(4);
  });

  it('keeps a tag’s whole subtree, primary or secondary', () => {
    expect(names(filterEntries(active, view({ tagIds: ['home'] }), '', tags))).toEqual([
      'Bed sheets',
      'Café cartridge',
    ]);
    expect(names(filterEntries(active, view({ tagIds: ['kitchen'] }), '', tags))).toEqual([
      'Café cartridge',
    ]);
    expect(names(filterEntries(active, view({ tagIds: ['quick'] }), '', tags))).toEqual(['Rent']);
  });

  it('keeps what reaches any chosen tag, or each of them when matching all', () => {
    const both = { tagIds: ['home', 'kitchen'] };
    expect(names(filterEntries(active, view(both), '', tags))).toEqual([
      'Bed sheets',
      'Café cartridge',
    ]);
    expect(names(filterEntries(active, view({ ...both, match: 'all' }), '', tags))).toEqual([
      'Café cartridge',
    ]);
    expect(
      filterEntries(active, view({ tagIds: ['car', 'quick'], match: 'all' }), '', tags),
    ).toEqual([]);
  });

  it('filters nothing by a tag that is gone', () => {
    const missing = view({ tagIds: ['deleted-elsewhere'] });
    expect(filterEntries(active, missing, '', tags)).toHaveLength(4);
    expect(isFiltered(missing, tags)).toBe(false);
    expect(isFiltered(view({ tagIds: ['home'] }), tags)).toBe(true);
    expect(
      filterCount(view({ tagIds: ['gone', 'car'], energy: ['low'], duration: ['short'] }), tags),
    ).toBe(3);
  });

  it('by energy and duration bands, leaving out trackers without them', () => {
    expect(durationBand(1)).toBe('short');
    expect(durationBand(15)).toBe('short');
    expect(durationBand(16)).toBe('medium');
    expect(durationBand(60)).toBe('medium');
    expect(durationBand(61)).toBe('long');
    expect(names(filterEntries(active, view({ energy: ['low', 'high'] }), '', tags))).toEqual([
      'Bed sheets',
      'Rent',
    ]);
    expect(names(filterEntries(active, view({ duration: ['medium'] }), '', tags))).toEqual([
      'Tyres',
    ]);
    expect(filterEntries(active, view({ duration: ['short'], energy: ['low'] }), '', tags)).toEqual(
      [],
    );
    expect(isFiltered(view({ duration: ['long'] }), tags)).toBe(true);
    expect(isFiltered(view(), tags)).toBe(false);
  });
});

describe('counts beside each option', () => {
  it('count what each would leave with the other filters as they are', () => {
    const counts = facetCounts(active, view({ energy: ['low'], tagIds: ['car'] }), '', tags);
    // Tags are counted with Low energy on, and a tracker under each tag above its own.
    expect(Object.fromEntries(counts.tags)).toEqual({ home: 1 });
    // Energy is counted with Car on: Tyres has none.
    expect(Object.fromEntries(counts.energy)).toEqual({});
    expect(Object.fromEntries(counts.duration)).toEqual({});

    const unfiltered = facetCounts(active, view(), '', tags);
    expect(Object.fromEntries(unfiltered.tags)).toEqual({
      car: 1,
      home: 2,
      kitchen: 1,
      filters: 1,
      quick: 1,
    });
    expect(Object.fromEntries(unfiltered.energy)).toEqual({ low: 1, high: 1 });
    expect(Object.fromEntries(unfiltered.duration)).toEqual({ short: 1, medium: 1 });
    expect(facetCounts(active, view(), 'tyres', tags).tags.get('home')).toBeUndefined();

    // Matching all, a tag counts what it would leave beside those already chosen.
    const all = facetCounts(active, view({ tagIds: ['home'], match: 'all' }), '', tags);
    expect(Object.fromEntries(all.tags)).toEqual({ home: 2, kitchen: 1, filters: 1 });
    expect(
      facetCounts(active, view({ tagIds: ['home', 'car'], match: 'all' }), '', tags).tags.size,
    ).toBe(0);
  });
});

describe('grouping, each tracker once', () => {
  it('by the primary tag’s root, in tree order, with no primary tag last', () => {
    const groups = groupEntries(active, 'tag', tags);
    expect(groups.map(({ title }) => title)).toEqual(['Car', 'Home', NO_PRIMARY_TAG]);
    expect(groups.map(({ entries }) => names(entries))).toEqual([
      ['Tyres'],
      ['Bed sheets', 'Café cartridge'],
      ['Rent'],
    ]);
  });

  it('puts a tracker whose tag has not synced yet with no primary tag', () => {
    const groups = groupEntries(active, 'tag', []);
    expect(groups.map(({ title }) => title)).toEqual([NO_PRIMARY_TAG]);
    expect(groups[0]?.entries).toHaveLength(4);
  });

  it('by schedule type and by priority, leaving out empty groups', () => {
    expect(
      groupEntries(active, 'scheduleType', tags).map(({ title, entries }) => [
        title,
        names(entries),
      ]),
    ).toEqual([
      ['Bounce timer', ['Bed sheets', 'Café cartridge', 'Tyres']],
      ['Fixed calendar', ['Rent']],
    ]);
    expect(
      groupEntries(active, 'priority', tags).map(({ title, entries }) => [title, names(entries)]),
    ).toEqual([
      ['High priority', ['Café cartridge']],
      ['Normal priority', ['Bed sheets', 'Tyres']],
      ['Low priority', ['Rent']],
    ]);
    expect(groupEntries([], 'priority', tags)).toEqual([]);
  });

  it('puts trackers with no schedule in a group of their own, last, by type and by priority', () => {
    const sponge = unscheduledTracker('Dish sponge', { priority: 'high' });
    const { active: all } = catalogEntries(
      [sheets, rent, sponge],
      byTracker(completion(sponge.id, '2026-11-20')),
      new Map(),
      TODAY,
    );
    const grouped = (by: 'scheduleType' | 'priority') =>
      groupEntries(all, by, tags).map(({ kind, title, entries }) => [kind, title, names(entries)]);
    expect(grouped('scheduleType')).toEqual([
      ['scheduleType', 'Bounce timer', ['Bed sheets']],
      ['scheduleType', 'Fixed calendar', ['Rent']],
      ['scheduleType', 'No schedule', ['Dish sponge']],
    ]);
    // Its priority weighs nothing while it is never due.
    expect(grouped('priority')).toEqual([
      ['priority', 'Normal priority', ['Bed sheets']],
      ['priority', 'Low priority', ['Rent']],
      ['noSchedule', 'No schedule', ['Dish sponge']],
    ]);
    expect(all.find(({ tracker }) => tracker.id === sponge.id)?.state).toMatchObject({
      status: 'unscheduled',
      lastCompletedOn: '2026-11-20',
    });
  });
});

describe('usage counters', () => {
  it('group by themselves before No schedule, and by priority as dated trackers do', () => {
    const sponge = unscheduledTracker('Dish sponge');
    const razor = usageTracker('Razor blade', 5, { priority: 'high' });
    const { active: all } = catalogEntries(
      [sheets, sponge, razor],
      byTracker(completion(razor.id, '2026-11-20'), use(razor.id, '2026-11-25')),
      new Map(),
      TODAY,
    );
    const grouped = (by: 'scheduleType' | 'priority') =>
      groupEntries(all, by, tags).map(({ kind, title, entries }) => [kind, title, names(entries)]);
    expect(grouped('scheduleType')).toEqual([
      ['scheduleType', 'Bounce timer', ['Bed sheets']],
      ['scheduleType', 'Usage counter', ['Razor blade']],
      ['scheduleType', 'No schedule', ['Dish sponge']],
    ]);
    expect(grouped('priority')).toEqual([
      ['priority', 'High priority', ['Razor blade']],
      ['priority', 'Normal priority', ['Bed sheets']],
      ['noSchedule', 'No schedule', ['Dish sponge']],
    ]);
    expect(all.find(({ tracker }) => tracker.id === razor.id)?.state.usage).toEqual({
      uses: 1,
      every: 5,
      lastUsedOn: '2026-11-25',
    });
  });
});

describe('the stored view', () => {
  it('falls back field by field from what it cannot read', () => {
    expect(catalogViewSchema.parse({ groupBy: 'colour', energy: ['low', 'none'] })).toEqual(
      DEFAULT_CATALOG_VIEW,
    );
    expect(
      catalogViewSchema.parse({ groupBy: 'priority', tagIds: ['home'], match: 'some' }),
    ).toEqual({ ...DEFAULT_CATALOG_VIEW, groupBy: 'priority', tagIds: ['home'] });
  });

  it('reads the one tag a view kept before several could be chosen', () => {
    expect(
      catalogViewSchema.parse({ groupBy: 'priority', tagId: 'home', duration: ['short'] }),
    ).toEqual({
      ...DEFAULT_CATALOG_VIEW,
      groupBy: 'priority',
      tagIds: ['home'],
      duration: ['short'],
    });
    expect(catalogViewSchema.parse({ tagId: null })).toEqual(DEFAULT_CATALOG_VIEW);
  });
});
