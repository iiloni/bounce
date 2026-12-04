import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { type CatalogView, DEFAULT_CATALOG_VIEW } from '@/lib/catalog';
import { makeTag } from '@/test/tags';
import { ActiveFilters, CatalogFilters } from './CatalogFilters';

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

function sheet(current: CatalogView, shownTags = tags) {
  const onChange = vi.fn();
  render(
    <CatalogFilters open onClose={vi.fn()} view={current} onChange={onChange} tags={shownTags} />,
    { wrapper: TooltipProvider },
  );
  return { onChange, dialog: screen.getByRole('dialog', { name: 'Group and filter' }) };
}

it('picks a grouping, a tag by its path, energies and durations', () => {
  const { onChange, dialog } = sheet(view());
  expect(within(dialog).getByRole('radio', { name: 'Tag' })).toBeChecked();
  expect(within(dialog).getByRole('radio', { name: 'Any tag' })).toBeChecked();
  // Nothing to reset yet.
  expect(within(dialog).queryByRole('button', { name: 'Reset' })).toBeNull();

  fireEvent.click(within(dialog).getByRole('radio', { name: 'Schedule type' }));
  expect(onChange).toHaveBeenLastCalledWith({ groupBy: 'scheduleType' });
  fireEvent.click(within(dialog).getByRole('radio', { name: 'Home / Kitchen' }));
  expect(onChange).toHaveBeenLastCalledWith({ tagId: 'kitchen' });
  fireEvent.click(within(dialog).getByRole('checkbox', { name: 'High' }));
  expect(onChange).toHaveBeenLastCalledWith({ energy: ['high'] });
  fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Over 1 h' }));
  expect(onChange).toHaveBeenLastCalledWith({ duration: ['long'] });
});

it('resets everything at once, and leaves the tag out when the home has none', () => {
  const { onChange, dialog } = sheet(view({ groupBy: 'priority', energy: ['low'] }), []);
  expect(within(dialog).queryByRole('radio', { name: 'Any tag' })).toBeNull();
  expect(within(dialog).getByRole('checkbox', { name: 'Low' })).toBeChecked();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Reset' }));
  expect(onChange).toHaveBeenLastCalledWith(DEFAULT_CATALOG_VIEW);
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
