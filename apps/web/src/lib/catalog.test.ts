import { describe, expect, it } from 'vitest';
import { makeTag } from '@/test/tags';
import { byTracker, completion, monthlyTracker, relativeTracker } from '@/test/trackers';
import {
  type CatalogView,
  catalogEntries,
  catalogViewSchema,
  DEFAULT_CATALOG_VIEW,
  durationBand,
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
    expect(names(filterEntries(active, view({ tagId: 'home' }), '', tags))).toEqual([
      'Bed sheets',
      'Café cartridge',
    ]);
    expect(names(filterEntries(active, view({ tagId: 'kitchen' }), '', tags))).toEqual([
      'Café cartridge',
    ]);
    expect(names(filterEntries(active, view({ tagId: 'quick' }), '', tags))).toEqual(['Rent']);
  });

  it('filters nothing by a tag that is gone', () => {
    const missing = view({ tagId: 'deleted-elsewhere' });
    expect(filterEntries(active, missing, '', tags)).toHaveLength(4);
    expect(isFiltered(missing, tags)).toBe(false);
    expect(isFiltered(view({ tagId: 'home' }), tags)).toBe(true);
  });

  it('by energy and duration bands, leaving out trackers without them', () => {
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
});

describe('the stored view', () => {
  it('falls back field by field from what it cannot read', () => {
    expect(catalogViewSchema.parse({ groupBy: 'colour', energy: ['low', 'none'] })).toEqual(
      DEFAULT_CATALOG_VIEW,
    );
    expect(
      catalogViewSchema.parse({ groupBy: 'priority', tagId: 'home', duration: ['short'] }),
    ).toEqual({ groupBy: 'priority', tagId: 'home', energy: [], duration: ['short'] });
  });
});
