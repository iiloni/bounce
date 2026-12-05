import type { Completion, Home, Tag, Tracker } from '@bounce/shared';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { catalogViewKey } from '@/lib/catalog';
import { filterPanel, filterPanelOpen } from '@/lib/filterPanel';
import { closeDetail, showDetail } from '@/lib/splitView';
import { updateSyncStatus } from '@/lib/syncStatus';
import { makeTag } from '@/test/tags';
import { byTracker, completion, monthlyTracker, relativeTracker } from '@/test/trackers';
import { TrackerCatalog } from './TrackerCatalog';

const TODAY = '2026-12-03';

const data = vi.hoisted(() => ({
  home: undefined as Home | undefined,
  homeLoading: false,
  trackers: [] as Tracker[],
  trackersLoading: false,
  completions: new Map<string, Completion[]>(),
  tags: [] as Tag[],
  tagIds: new Map<string, string[]>(),
}));
const launch = vi.hoisted(() => ({ localRows: true, ready: vi.fn() }));
const bounce = vi.hoisted(() => vi.fn());
const outcome = vi.hoisted(() => ({ kind: 'satisfies' as string }));
const trackers = vi.hoisted(() => ({ deleteTracker: vi.fn(), restoreTracker: vi.fn() }));
const toast = vi.hoisted(() => vi.fn());

vi.mock('@/lib/collections', () => ({
  useHome: () => ({ home: data.home, isLoading: data.homeLoading }),
  useTrackers: () => ({ trackers: data.trackers, isLoading: data.trackersLoading }),
  useCompletions: () => ({ byTracker: data.completions, isLoading: false }),
}));
vi.mock('@/lib/tags', () => ({
  useTags: () => ({ tags: data.tags, isLoading: false }),
  useTagIdsByTracker: () => ({ byTracker: data.tagIds, isLoading: false }),
}));
vi.mock('@/lib/trackers', () => trackers);
vi.mock('@/lib/clock', () => ({ useToday: () => TODAY }));
vi.mock('@/lib/bounce', () => ({ bounce, BOUNCE_TOAST_MS: 6000 }));
vi.mock('@/lib/completions', () => ({
  outcomeOf: () => ({ kind: outcome.kind }),
  removeCompletion: vi.fn(),
}));
vi.mock('@/lib/launchScreen', () => ({ useLaunchScreenReady: launch.ready }));
vi.mock('@/lib/localRows', () => ({ useLocalRowsReady: () => launch.localRows }));
vi.mock('@/lib/auth', () => ({ getSignedInUser: () => ({ id: 'user-1' }) }));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/components/CompletionSheet/CompletionSheet', () => ({
  CompletionSheet: ({ request }: { request: { trackerName: string } | null }) =>
    request && <p>Logging {request.trackerName}</p>,
}));
vi.mock('@/components/CompletionNote/CompletionNote', () => ({
  CompletionNote: () => null,
}));
vi.mock('@/components/DueLineMeter/DueLineMeter', () => ({
  DueLineMeter: ({ resetting }: { resetting?: boolean }) => (
    <span data-meter data-resetting={String(Boolean(resetting))} />
  ),
}));

const home: Home = {
  id: 'home-1',
  timeZone: 'UTC',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};
const kitchen = makeTag('kitchen', 'Kitchen', null, { color: 'teal', icon: 'cooking-pot' });
const filters = makeTag('filters', 'Filters', 'kitchen');
const car = makeTag('car', 'Car');

const sheets = relativeTracker('Bed sheets', 14, { energy: 'low' });
const cartridge = relativeTracker('Cartridge', 30, {
  primaryTagId: 'filters',
  durationMinutes: 10,
  priority: 'high',
});
const tyres = relativeTracker('Tyres', 90, { primaryTagId: 'car' });
const rent = monthlyTracker('Rent', [1], '2026-01-01');
const gutters = relativeTracker('Gutters', 180, { deletedAt: '2026-11-01T00:00:00.000Z' });

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  localStorage.clear();
  Object.assign(data, {
    home,
    homeLoading: false,
    trackers: [sheets, cartridge, gutters, rent, tyres],
    trackersLoading: false,
    completions: byTracker(completion(sheets.id, '2026-11-16')),
    tags: [car, kitchen, filters],
    tagIds: new Map([[rent.id, ['filters']]]),
  });
  launch.localRows = true;
  launch.ready.mockClear();
  bounce.mockReset();
  toast.mockClear();
  trackers.deleteTracker.mockClear();
  trackers.restoreTracker.mockClear();
  outcome.kind = 'satisfies';
  closeDetail();
  updateSyncStatus({ offline: false, signedOut: false, incompatibility: null });
});

const show = (onSelectTracker = vi.fn()) => {
  const view = render(<TrackerCatalog onSelectTracker={onSelectTracker} />, {
    wrapper: TooltipProvider,
  });
  return { ...view, onSelectTracker };
};
const groups = () =>
  screen
    .queryAllByRole('region', { hidden: true })
    .filter((region) => region.hasAttribute('data-group'))
    .map((region) => [
      within(region).getByRole('heading', { level: 2, hidden: true }).textContent,
      within(region)
        .getAllByRole('article', { hidden: true })
        .map((card) => card.getAttribute('aria-label')),
    ]);
const search = () => screen.getByRole('searchbox', { name: 'Search trackers' });

it('groups by the primary tag’s root by default, each tracker once, deleted ones apart', () => {
  show();
  expect(groups()).toEqual([
    ['Car1', ['Tyres']],
    ['Kitchen1', ['Cartridge']],
    ['No primary tag2', ['Bed sheets', 'Rent']],
  ]);
  expect(screen.queryByRole('article', { name: 'Gutters' })).toBeNull();
  const deleted = screen.getByRole('button', { name: /^Deleted/ });
  expect(deleted).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(deleted);
  fireEvent.click(screen.getByRole('button', { name: 'Restore Gutters' }));
  expect(trackers.restoreTracker).toHaveBeenCalledWith(gutters.id);
});

it('searches by name, and says so with a way back when nothing matches', () => {
  show();
  fireEvent.change(search(), { target: { value: 'tyr' } });
  expect(groups()).toEqual([['Car1', ['Tyres']]]);
  fireEvent.change(search(), { target: { value: 'nothing like it' } });
  expect(screen.getByRole('heading', { name: 'No trackers match' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Show all trackers' }));
  expect(search()).toHaveValue('');
  expect(groups()).toHaveLength(3);
});

it('groups and filters from the card above its search, remembers both, and clears them', () => {
  const { unmount } = show();
  const trigger = screen.getByRole('button', { name: 'Group and filter' });
  fireEvent.click(trigger);
  expect(trigger).toHaveAttribute('aria-expanded', 'true');
  const card = screen.getByRole('region', { name: 'Group and filter' });
  fireEvent.click(within(card).getByRole('button', { name: 'Priority' }));
  expect(groups()).toEqual([
    ['High priority1', ['Cartridge']],
    ['Normal priority3', ['Bed sheets', 'Rent', 'Tyres']],
  ]);
  // A tag keeps its whole branch, primary or secondary; with several, any of them.
  fireEvent.click(within(card).getByRole('tab', { name: 'Tags' }));
  fireEvent.click(within(card).getByRole('checkbox', { name: 'Kitchen' }));
  expect(groups()).toEqual([
    ['High priority1', ['Cartridge']],
    ['Normal priority1', ['Rent']],
  ]);
  fireEvent.click(within(card).getByRole('checkbox', { name: 'Car' }));
  expect(groups()).toEqual([
    ['High priority1', ['Cartridge']],
    ['Normal priority2', ['Rent', 'Tyres']],
  ]);
  fireEvent.click(within(card).getByRole('button', { name: 'All tags' }));
  expect(screen.getByRole('heading', { name: 'No trackers match' })).toBeInTheDocument();
  fireEvent.click(within(card).getByRole('checkbox', { name: 'Car' }));
  fireEvent.click(within(card).getByRole('tab', { name: 'Duration' }));
  fireEvent.click(within(card).getByRole('button', { name: /^Up to 15 min/ }));
  expect(groups()).toEqual([['High priority1', ['Cartridge']]]);
  expect(screen.getByText('1 matching')).toBeInTheDocument();
  // A press anywhere else puts the card away.
  fireEvent.pointerDown(document.body);
  expect(screen.getByRole('button', { name: 'Group and filter, 2 on' })).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  expect(JSON.parse(localStorage.getItem(catalogViewKey('user-1')) ?? '{}')).toEqual({
    groupBy: 'priority',
    tagIds: ['kitchen'],
    match: 'all',
    energy: [],
    duration: ['short'],
  });

  unmount();
  show();
  expect(groups()).toEqual([['High priority1', ['Cartridge']]]);
  const active = screen.getByRole('group', { name: 'Active filters' });
  fireEvent.click(within(active).getByRole('button', { name: 'Remove Up to 15 min filter' }));
  expect(groups()).toHaveLength(2);
  fireEvent.click(within(active).getByRole('button', { name: 'Clear all' }));
  expect(within(active).queryByRole('button')).toBeNull();
  expect(groups()).toHaveLength(2);
});

it('closes the filter card with Escape, then clears the search', () => {
  show();
  fireEvent.change(search(), { target: { value: 'tyr' } });
  const trigger = screen.getByRole('button', { name: 'Group and filter' });
  fireEvent.click(trigger);
  fireEvent.keyDown(search(), { key: 'Escape' });
  expect(trigger).toHaveAttribute('aria-expanded', 'false');
  expect(search()).toHaveValue('tyr');
  fireEvent.keyDown(search(), { key: 'Escape' });
  expect(search()).toHaveValue('');
});

it('offers the dock a search and filter panel on a desktop, which takes its search as it closes', () => {
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  localStorage.setItem(
    catalogViewKey('user-1'),
    JSON.stringify({ groupBy: 'tag', tagIds: ['car', 'gone'], energy: ['low'], duration: [] }),
  );
  const { unmount } = show();
  // Nothing floats over the gallery; the dock's button opens the panel.
  expect(screen.queryByRole('button', { name: /Group and filter/ })).toBeNull();
  expect(screen.queryByRole('searchbox')).toBeNull();
  expect(filterPanel.get()).toEqual({ page: '/trackers', count: 2 });

  act(() => filterPanelOpen.set(true));
  fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
  expect(filterPanel.get()).toEqual({ page: '/trackers', count: 0 });
  fireEvent.click(screen.getByRole('button', { name: 'Priority' }));
  fireEvent.change(search(), { target: { value: 'tyr' } });
  expect(groups()).toEqual([['Normal priority1', ['Tyres']]]);

  act(() => filterPanelOpen.set(false));
  expect(groups()).toHaveLength(2);
  act(() => filterPanelOpen.set(true));
  expect(search()).toHaveValue('');

  // Leaving the page takes its panel with it.
  unmount();
  expect(filterPanel.get()).toBeNull();
  expect(filterPanelOpen.get()).toBe(false);
});

it('offers to clear filters that leave nothing', () => {
  localStorage.setItem(
    catalogViewKey('user-1'),
    // A view kept before several tags could be chosen.
    JSON.stringify({ groupBy: 'tag', tagId: 'car', energy: ['high'], duration: [] }),
  );
  show();
  expect(screen.getByText('None of your trackers fits these filters.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Show all trackers' }));
  expect(groups()).toHaveLength(3);
});

it('bounces from a card, playing the meter’s reset only for a completion that counts', () => {
  vi.useFakeTimers();
  try {
    bounce.mockReturnValue('completion-1');
    show();
    const card = screen.getByRole('article', { name: 'Tyres' });
    fireEvent.click(within(card).getByRole('button', { name: 'Bounce Tyres' }));
    expect(bounce).toHaveBeenCalledWith(tyres, expect.anything());
    expect(card.querySelector('[data-meter]')).toHaveAttribute('data-resetting', 'true');
    act(() => vi.advanceTimersByTime(5000));
    expect(card.querySelector('[data-meter]')).toHaveAttribute('data-resetting', 'false');

    outcome.kind = 'satisfiesNothing';
    fireEvent.click(within(card).getByRole('button', { name: 'Bounce Tyres' }));
    expect(card.querySelector('[data-meter]')).toHaveAttribute('data-resetting', 'false');
  } finally {
    vi.useRealTimers();
  }
});

it('opens a tracker’s detail and marks its card while it is open beside', () => {
  const { onSelectTracker } = show();
  const card = screen.getByRole('article', { name: 'Rent' });
  fireEvent.click(within(card).getByRole('button', { name: 'Rent' }));
  expect(onSelectTracker).toHaveBeenCalledWith(rent.id);
  act(() => showDetail({ key: `tracker:${rent.id}`, title: 'Rent', content: null }));
  expect(card).toHaveClass('ring-2');
});

it('deletes from a card’s menu with Undo', async () => {
  show();
  const card = screen.getByRole('article', { name: 'Rent' });
  fireEvent.pointerDown(within(card).getByRole('button', { name: 'More for Rent' }), {
    button: 0,
    ctrlKey: false,
    pointerType: 'mouse',
  });
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }));
  expect(trackers.deleteTracker).toHaveBeenCalledWith(rent.id);
  expect(toast).toHaveBeenCalledWith('Rent deleted.', expect.anything());
  toast.mock.calls[0]?.[1].action.onClick();
  expect(trackers.restoreTracker).toHaveBeenCalledWith(rent.id);
});

it('says when there are no trackers yet, without controls that could not help', () => {
  data.trackers = [];
  show();
  expect(screen.getByRole('heading', { name: 'No trackers yet' })).toBeInTheDocument();
  expect(screen.queryByRole('searchbox')).toBeNull();
  expect(screen.queryByRole('button', { name: /Group and filter/ })).toBeNull();
});

it('says it is loading until the first sync, and holds the launch screen until rows are in', () => {
  data.trackersLoading = true;
  data.trackers = [];
  const { rerender } = show();
  expect(screen.getByRole('status')).toHaveTextContent('Loading trackers…');
  expect(launch.ready).toHaveBeenLastCalledWith(false);
  updateSyncStatus({ offline: true });
  rerender(<TrackerCatalog onSelectTracker={vi.fn()} />);
  expect(screen.queryByRole('status')).toBeNull();
  expect(launch.ready).toHaveBeenLastCalledWith(true);
  launch.localRows = false;
  rerender(<TrackerCatalog onSelectTracker={vi.fn()} />);
  expect(launch.ready).toHaveBeenLastCalledWith(false);
});
