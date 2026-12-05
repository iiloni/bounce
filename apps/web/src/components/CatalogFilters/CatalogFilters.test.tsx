import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { type CatalogView, DEFAULT_CATALOG_VIEW } from '@/lib/catalog';
import { makeTag } from '@/test/tags';
import {
  ActiveFilters,
  FILTER_TAB_KEY,
  filterCount,
  SidebarFilters,
  TabbedFilters,
} from './CatalogFilters';

const tags = [
  makeTag('home', 'Home', null, { color: 'teal' }),
  makeTag('kitchen', 'Kitchen', 'home'),
];
const view = (changes: Partial<CatalogView> = {}) => ({ ...DEFAULT_CATALOG_VIEW, ...changes });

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
  render(<TabbedFilters view={current} onChange={onChange} tags={shownTags} />, {
    wrapper: TooltipProvider,
  });
  return { onChange };
}

it('shows one section at a time over its tabs, and remembers the last one open', () => {
  const { onChange } = tabbed(view());
  expect(screen.getByRole('tab', { name: 'Group' })).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByRole('radio', { name: 'Tag' })).toBeChecked();
  fireEvent.click(screen.getByRole('radio', { name: 'Schedule type' }));
  expect(onChange).toHaveBeenLastCalledWith({ groupBy: 'scheduleType' });

  fireEvent.click(screen.getByRole('tab', { name: 'Tag' }));
  expect(screen.getByRole('radio', { name: 'Any tag' })).toBeChecked();
  fireEvent.click(screen.getByRole('radio', { name: 'Home / Kitchen' }));
  expect(onChange).toHaveBeenLastCalledWith({ tagId: 'kitchen' });

  fireEvent.click(screen.getByRole('tab', { name: 'Energy' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'High' }));
  expect(onChange).toHaveBeenLastCalledWith({ energy: ['high'] });

  fireEvent.click(screen.getByRole('tab', { name: 'Duration' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Over 1 h' }));
  expect(onChange).toHaveBeenLastCalledWith({ duration: ['long'] });
  expect(localStorage.getItem(FILTER_TAB_KEY)).toBe('"duration"');
});

it('marks the tabs whose sections narrow the catalog, and has no Tag tab without tags', () => {
  localStorage.setItem(FILTER_TAB_KEY, '"tag"');
  tabbed(view({ groupBy: 'priority', energy: ['low'] }), []);
  // The remembered Tag section is gone with the tags, so Group opens.
  expect(screen.getByRole('tab', { name: 'Group' })).toHaveAttribute('aria-selected', 'true');
  expect(screen.queryByRole('tab', { name: 'Tag' })).toBeNull();
  expect(screen.getByRole('radio', { name: 'Priority' })).toBeChecked();
  expect(filterCount(view({ tagId: 'gone', energy: ['low'], duration: ['short'] }), tags)).toBe(2);
});

it('lays every section out at once beside the gallery', () => {
  const onChange = vi.fn();
  render(<SidebarFilters view={view({ duration: ['short'] })} onChange={onChange} tags={tags} />, {
    wrapper: TooltipProvider,
  });
  expect(screen.queryByRole('tab')).toBeNull();
  expect(screen.getByRole('group', { name: 'Group by' })).toBeInTheDocument();
  expect(screen.getByRole('group', { name: 'Tag' })).toBeInTheDocument();
  expect(screen.getByRole('checkbox', { name: 'Up to 15 min' })).toBeChecked();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Low' }));
  expect(onChange).toHaveBeenLastCalledWith({ energy: ['low'] });
});

it('lists what filters the catalog, each to take off, and nothing when nothing does', () => {
  const onChange = vi.fn();
  const { rerender } = render(
    <ActiveFilters
      view={view({ tagId: 'kitchen', energy: ['low', 'high'], duration: ['short'] })}
      tags={tags}
      onChange={onChange}
    />,
    { wrapper: TooltipProvider },
  );
  const list = screen.getByRole('list', { name: 'Filters' });
  fireEvent.click(within(list).getByRole('button', { name: 'Remove Home / Kitchen' }));
  expect(onChange).toHaveBeenLastCalledWith({ tagId: null });
  fireEvent.click(within(list).getByRole('button', { name: 'Remove Low energy' }));
  expect(onChange).toHaveBeenLastCalledWith({ energy: ['high'] });
  fireEvent.click(within(list).getByRole('button', { name: 'Remove Up to 15 min' }));
  expect(onChange).toHaveBeenLastCalledWith({ duration: [] });
  fireEvent.click(within(list).getByRole('button', { name: 'Clear filters' }));
  expect(onChange).toHaveBeenLastCalledWith({ tagId: null, energy: [], duration: [] });

  // A tag deleted elsewhere filters nothing, so it is not listed.
  rerender(<ActiveFilters view={view({ tagId: 'gone' })} tags={tags} onChange={onChange} />);
  expect(screen.queryByRole('list', { name: 'Filters' })).toBeNull();
});
