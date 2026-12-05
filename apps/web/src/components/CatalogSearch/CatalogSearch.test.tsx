import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { type CatalogView, DEFAULT_CATALOG_VIEW } from '@/lib/catalog';
import { FILTER_PANEL_ID } from '@/lib/filterPanel';
import { makeTag } from '@/test/tags';
import { CatalogFilterPanel, CatalogSearchBar, type CatalogSearchProps } from './CatalogSearch';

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
    counts: { tags: new Map([['kitchen', 2]]), energy: new Map(), duration: new Map() },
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
  expect(screen.getByText('3 matching')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
  expect(shown.onSearch).toHaveBeenCalledWith('');

  // What filters the catalog sits above the field, to take off in one tap.
  const chips = screen.getByRole('group', { name: 'Active filters' });
  fireEvent.click(within(chips).getByRole('button', { name: 'Remove Low energy filter' }));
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

it('opens a panel of every section with the field at its foot, which Escape clears and closes', async () => {
  const onClose = vi.fn();
  const shown = props({ search: 'oven', matching: 1 });
  const trigger = document.createElement('button');
  trigger.setAttribute('aria-controls', FILTER_PANEL_ID);
  document.body.append(trigger);
  const { rerender } = render(<CatalogFilterPanel {...shown} open={false} onClose={onClose} />, {
    wrapper: TooltipProvider,
  });
  expect(screen.queryByLabelText('Search and filter trackers')).toBeNull();

  rerender(<CatalogFilterPanel {...shown} open onClose={onClose} />);
  const panel = screen.getByLabelText('Search and filter trackers');
  expect(panel).toHaveAttribute('id', FILTER_PANEL_ID);
  expect(screen.queryByRole('tab')).toBeNull();
  const field = within(panel).getByRole('searchbox', { name: 'Search trackers' });
  await act(() => new Promise(requestAnimationFrame));
  expect(field).toHaveFocus();
  fireEvent.click(within(panel).getByRole('button', { name: 'Home / Kitchen, 2 trackers' }));
  expect(shown.onChange).toHaveBeenLastCalledWith({ tagIds: ['kitchen'] });

  // Escape clears the search first; with nothing to clear, it closes and hands focus back.
  fireEvent.keyDown(field, { key: 'Escape' });
  expect(shown.onSearch).toHaveBeenLastCalledWith('');
  expect(onClose).not.toHaveBeenCalled();
  rerender(<CatalogFilterPanel {...shown} search="" open onClose={onClose} />);
  fireEvent.keyDown(field, { key: 'Escape' });
  expect(onClose).toHaveBeenCalledOnce();
  expect(trigger).toHaveFocus();
  trigger.remove();
});
