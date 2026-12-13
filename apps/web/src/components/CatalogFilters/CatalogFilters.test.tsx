import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import {
  type CatalogView,
  DEFAULT_CATALOG_VIEW,
  type FacetCounts,
  NO_FILTERS,
} from '@/lib/catalog';
import { makeTag } from '@/test/tags';
import { ActiveFilters, FILTER_TAB_KEY, SidebarFilters, TabbedFilters } from './CatalogFilters';

const tags = [
  makeTag('home', 'Home', null, { color: 'teal' }),
  makeTag('kitchen', 'Kitchen', 'home'),
];
const view = (changes: Partial<CatalogView> = {}) => ({ ...DEFAULT_CATALOG_VIEW, ...changes });
const counts: FacetCounts = {
  tags: new Map([
    ['home', 3],
    ['kitchen', 1],
  ]),
  energy: new Map([['high', 2]]),
  duration: new Map([['short', 1]]),
};

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
});

function tabbed(current: CatalogView, shownTags = tags) {
  const onChange = vi.fn();
  render(<TabbedFilters view={current} onChange={onChange} tags={shownTags} counts={counts} />, {
    wrapper: TooltipProvider,
  });
  return { onChange };
}

it('shows one section at a time over its tabs, and remembers the last one open', () => {
  const { onChange } = tabbed(view({ tagIds: ['home'] }));
  expect(screen.getByRole('tab', { name: 'Group' })).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByRole('button', { name: 'Tag' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'Schedule' }));
  expect(onChange).toHaveBeenLastCalledWith({ groupBy: 'scheduleType' });

  // Tags are checkboxes: several can be chosen.
  fireEvent.click(screen.getByRole('tab', { name: 'Tags' }));
  expect(screen.getByRole('checkbox', { name: 'Home' })).toBeChecked();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Home / Kitchen' }));
  expect(onChange).toHaveBeenLastCalledWith({ tagIds: ['home', 'kitchen'] });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Home' }));
  expect(onChange).toHaveBeenLastCalledWith({ tagIds: [] });

  fireEvent.click(screen.getByRole('tab', { name: 'Energy' }));
  fireEvent.click(screen.getByRole('button', { name: 'High energy, 2 trackers' }));
  expect(onChange).toHaveBeenLastCalledWith({ energy: ['high'] });

  fireEvent.click(screen.getByRole('tab', { name: 'Duration' }));
  fireEvent.click(screen.getByRole('button', { name: 'Over 1 h, 0 trackers' }));
  expect(onChange).toHaveBeenLastCalledWith({ duration: ['long'] });
  expect(localStorage.getItem(FILTER_TAB_KEY)).toBe('"duration"');
});

it('offers Any or All once more than one tag is chosen', () => {
  localStorage.setItem(FILTER_TAB_KEY, '"tags"');
  const { onChange } = tabbed(view({ tagIds: ['home', 'kitchen'] }));
  expect(screen.getByRole('button', { name: 'Any tag' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'All tags' }));
  expect(onChange).toHaveBeenLastCalledWith({ match: 'all' });
});

it('offers no Any or All when a second chosen tag was deleted elsewhere', () => {
  localStorage.setItem(FILTER_TAB_KEY, '"tags"');
  tabbed(view({ tagIds: ['home', 'gone'] }));
  expect(screen.getByRole('checkbox', { name: 'Home' })).toBeChecked();
  expect(screen.queryByRole('button', { name: 'Any tag' })).toBeNull();
});

it('has no Tags tab without tags', () => {
  localStorage.setItem(FILTER_TAB_KEY, '"tags"');
  tabbed(view({ groupBy: 'priority', energy: ['low'] }), []);
  // The remembered Tags section is gone with the tags, so Group opens.
  expect(screen.getByRole('tab', { name: 'Group' })).toHaveAttribute('aria-selected', 'true');
  expect(screen.queryByRole('tab', { name: 'Tags' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Priority' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.queryByRole('button', { name: 'Any tag' })).toBeNull();
});

it('lays every section out at once for the panel, with the tags as toggles', () => {
  const onChange = vi.fn();
  render(
    <SidebarFilters
      view={view({ duration: ['short'], tagIds: ['kitchen'] })}
      onChange={onChange}
      tags={tags}
      counts={counts}
    />,
    { wrapper: TooltipProvider },
  );
  expect(screen.queryByRole('tab')).toBeNull();
  for (const heading of ['Group by', 'Energy', 'Duration', 'Tags'])
    expect(screen.getByRole('heading', { name: heading })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Up to 15 min, 1 tracker' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Low energy, 0 trackers' }));
  expect(onChange).toHaveBeenLastCalledWith({ energy: ['low'] });
  expect(screen.getByRole('button', { name: 'Home / Kitchen, 1 tracker' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Home, 3 trackers' }));
  expect(onChange).toHaveBeenLastCalledWith({ tagIds: ['kitchen', 'home'] });
  fireEvent.click(screen.getByRole('button', { name: 'Collapse Home' }));
  expect(screen.queryByRole('button', { name: /Home \/ Kitchen/ })).toBeNull();
});

it('lists what filters the catalog, each to take off, and nothing when nothing does', () => {
  const onChange = vi.fn();
  const { rerender } = render(
    <ActiveFilters
      view={view({
        tagIds: ['kitchen', 'home'],
        match: 'all',
        energy: ['low', 'high'],
        duration: ['short'],
      })}
      tags={tags}
      onChange={onChange}
    />,
    { wrapper: TooltipProvider },
  );
  const chips = screen.getByRole('group', { name: 'Active filters' });
  expect(within(chips).getByText('All of')).toBeInTheDocument();
  fireEvent.click(within(chips).getByRole('button', { name: 'Remove Home / Kitchen' }));
  expect(onChange).toHaveBeenLastCalledWith({ tagIds: ['home'] });
  fireEvent.click(within(chips).getByRole('button', { name: 'Remove Low energy filter' }));
  expect(onChange).toHaveBeenLastCalledWith({ energy: ['high'] });
  fireEvent.click(within(chips).getByRole('button', { name: 'Remove Up to 15 min filter' }));
  expect(onChange).toHaveBeenLastCalledWith({ duration: [] });
  fireEvent.click(within(chips).getByRole('button', { name: 'Clear all' }));
  expect(onChange).toHaveBeenLastCalledWith(NO_FILTERS);

  // A tag deleted elsewhere filters nothing, so it is not listed.
  rerender(<ActiveFilters view={view({ tagIds: ['gone'] })} tags={tags} onChange={onChange} />);
  expect(screen.queryByRole('button')).toBeNull();
});
