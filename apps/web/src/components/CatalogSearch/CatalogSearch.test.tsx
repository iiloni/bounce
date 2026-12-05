import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { type CatalogView, DEFAULT_CATALOG_VIEW } from '@/lib/catalog';
import { makeTag } from '@/test/tags';
import { CatalogSearchBar, type CatalogSearchProps, CatalogSidebar } from './CatalogSearch';

const tags = [
  makeTag('home', 'Home', null, { color: 'teal' }),
  makeTag('kitchen', 'Kitchen', 'home'),
];

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
});

function props(changes: Partial<CatalogSearchProps> = {}, view: Partial<CatalogView> = {}) {
  return {
    view: { ...DEFAULT_CATALOG_VIEW, ...view },
    onChange: vi.fn(),
    tags,
    search: '',
    onSearch: vi.fn(),
    matching: null,
    ...changes,
  } satisfies CatalogSearchProps;
}

it('floats a field and a filter button whose card opens above it and closes on a press away', () => {
  const shown = props({ search: 'kettle', matching: 3 }, { energy: ['low'] });
  render(<CatalogSearchBar {...shown} />, { wrapper: TooltipProvider });
  const field = screen.getByRole('searchbox', { name: 'Search trackers' });
  expect(field).toHaveAccessibleDescription('3 trackers match');
  expect(screen.getByText('3 shown')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
  expect(shown.onSearch).toHaveBeenCalledWith('');

  // What filters the catalog sits above the field, to take off in one tap.
  const chips = screen.getByRole('list', { name: 'Filters' });
  fireEvent.click(within(chips).getByRole('button', { name: 'Remove Low energy' }));
  expect(shown.onChange).toHaveBeenLastCalledWith({ energy: [] });

  const trigger = screen.getByRole('button', { name: 'Group and filter, 1 on' });
  expect(screen.queryByRole('region', { name: 'Group and filter' })).toBeNull();
  fireEvent.click(trigger);
  expect(trigger).toHaveAttribute('aria-expanded', 'true');
  const card = screen.getByRole('region', { name: 'Group and filter' });
  expect(within(card).getByRole('tablist', { name: 'Filter type' })).toBeInTheDocument();
  fireEvent.pointerDown(document.body);
  expect(trigger).toHaveAttribute('aria-expanded', 'false');
});

it('stands every section in a column with the field at its foot', () => {
  const shown = props();
  render(<CatalogSidebar {...shown} />, { wrapper: TooltipProvider });
  expect(screen.queryByRole('button', { name: /Group and filter/ })).toBeNull();
  expect(screen.queryByRole('tab')).toBeNull();
  fireEvent.click(screen.getByRole('radio', { name: 'Home / Kitchen' }));
  expect(shown.onChange).toHaveBeenLastCalledWith({ tagId: 'kitchen' });
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search trackers' }), {
    target: { value: 'oven' },
  });
  expect(shown.onSearch).toHaveBeenCalledWith('oven');
});
