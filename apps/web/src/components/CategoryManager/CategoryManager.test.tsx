import type { Category } from '@bounce/shared';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { isUpdateReloadBlocked } from '@/lib/useUpdateReloadBlocked';

const category = (id: string, name: string, position: string): Category => ({
  id,
  name,
  icon: null,
  color: null,
  position,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
});

const mocks = vi.hoisted(() => ({
  categories: [] as Category[],
  isLoading: false,
  counts: new Map<string, { active: number; deleted: number }>(),
  createCategory: vi.fn(),
  updateCategory: vi.fn(),
  moveCategory: vi.fn(),
  deleteCategory: vi.fn(),
}));
vi.mock('@/lib/collections', () => ({
  useCategories: () => ({ categories: mocks.categories, isLoading: mocks.isLoading }),
}));
vi.mock('@/lib/categories', () => ({
  createCategory: mocks.createCategory,
  updateCategory: mocks.updateCategory,
  moveCategory: mocks.moveCategory,
  deleteCategory: mocks.deleteCategory,
  useCategoryTrackerCounts: () => (id: string) => mocks.counts.get(id) ?? { active: 0, deleted: 0 },
}));
vi.mock('@/components/ManagementSurface/ManagementSurface', () => ({
  ManagementSurface: ({
    open,
    title,
    children,
  }: {
    open: boolean;
    title: string;
    children: ReactNode;
  }) =>
    open && (
      <section role="dialog" aria-label={title}>
        {children}
      </section>
    ),
}));

import { CategoryManager } from './CategoryManager';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.categories = [category('k', 'Kitchen', 'a0'), category('g', 'Garden', 'a1')];
  mocks.isLoading = false;
  mocks.counts = new Map([['k', { active: 3, deleted: 1 }]]);
});

it('lists the categories in order with how many trackers each has', () => {
  render(<CategoryManager />);
  const rows = screen.getAllByRole('listitem');
  expect(rows.map((row) => row.textContent)).toEqual(['Kitchen3 trackers', 'Garden0 trackers']);
});

it('says when there are none yet', () => {
  mocks.categories = [];
  render(<CategoryManager />);
  expect(screen.getByText(/No categories yet/)).toBeInTheDocument();
});

it('moves a category with the arrow keys on its handle, but not past the ends', () => {
  render(<CategoryManager />);
  const garden = screen.getByRole('button', { name: 'Reorder Garden' });
  fireEvent.keyDown(garden, { key: 'ArrowDown' });
  expect(mocks.moveCategory).not.toHaveBeenCalled();
  fireEvent.keyDown(garden, { key: 'ArrowUp' });
  expect(mocks.moveCategory).toHaveBeenCalledExactlyOnceWith('g', 0);
  // Held in its new place until the write reaches the collection.
  expect(screen.getAllByRole('listitem').map((row) => row.textContent)).toEqual([
    'Garden0 trackers',
    'Kitchen3 trackers',
  ]);
  expect(screen.getByRole('button', { name: 'Reorder Garden' })).toHaveFocus();
});

it('offers no handle with only one category', () => {
  mocks.categories = [mocks.categories[0]!];
  render(<CategoryManager />);
  expect(screen.queryByRole('button', { name: /^Reorder / })).toBeNull();
});

it('adds a category with its color and icon', () => {
  render(<CategoryManager />);
  fireEvent.click(screen.getByRole('button', { name: 'New category' }));
  const dialog = screen.getByRole('dialog', { name: 'New category' });
  const add = within(dialog).getByRole('button', { name: 'Add category' });
  expect(add).toBeDisabled();
  fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Car' } });
  expect(isUpdateReloadBlocked()).toBe(true);
  fireEvent.click(within(dialog).getByRole('radio', { name: 'Blue' }));
  fireEvent.click(within(dialog).getByRole('radio', { name: 'Car' }));
  fireEvent.click(add);
  expect(mocks.createCategory).toHaveBeenCalledExactlyOnceWith('Car', {
    color: 'blue',
    icon: 'car',
  });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(isUpdateReloadBlocked()).toBe(false);
});

it('edits a category’s name, color and icon', () => {
  render(<CategoryManager />);
  fireEvent.click(screen.getByRole('button', { name: 'Edit Kitchen' }));
  const dialog = screen.getByRole('dialog', { name: 'Edit category' });
  fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Pantry' } });
  fireEvent.click(within(dialog).getByRole('radio', { name: 'Utensils' }));
  fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
  expect(mocks.updateCategory).toHaveBeenCalledExactlyOnceWith('k', {
    name: 'Pantry',
    icon: 'utensils',
  });
});

it('sends only what was changed in the sheet, not what arrived meanwhile', () => {
  const { rerender } = render(<CategoryManager />);
  fireEvent.click(screen.getByRole('button', { name: 'Edit Kitchen' }));
  // Another device gives it a color while the sheet is open.
  mocks.categories = [{ ...mocks.categories[0]!, color: 'orange' }, mocks.categories[1]!];
  rerender(<CategoryManager />);
  const dialog = screen.getByRole('dialog', { name: 'Edit category' });
  fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Pantry' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
  expect(mocks.updateCategory).toHaveBeenCalledExactlyOnceWith('k', { name: 'Pantry' });
});

it('says how many trackers a delete affects before it deletes', () => {
  render(<CategoryManager />);
  fireEvent.click(screen.getByRole('button', { name: 'Edit Kitchen' }));
  fireEvent.click(screen.getByRole('button', { name: 'Delete category' }));
  const dialog = screen.getByRole('dialog', { name: 'Delete Kitchen?' });
  expect(dialog).toHaveTextContent('3 trackers are in Kitchen. They stay, under No category.');
  expect(dialog).toHaveTextContent('So is 1 deleted tracker, which loses it too.');
  // Cancel goes back to the category, not out.
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  expect(screen.getByRole('dialog', { name: 'Edit category' })).toBeInTheDocument();
  expect(mocks.deleteCategory).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Delete category' }));
  fireEvent.click(screen.getByRole('button', { name: 'Delete category' }));
  expect(mocks.deleteCategory).toHaveBeenCalledExactlyOnceWith('k');
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('closes the sheet of a category deleted elsewhere', () => {
  const { rerender } = render(<CategoryManager />);
  fireEvent.click(screen.getByRole('button', { name: 'Edit Garden' }));
  expect(screen.getByRole('dialog')).toBeInTheDocument();
  mocks.categories = mocks.categories.filter(({ id }) => id !== 'g');
  rerender(<CategoryManager />);
  expect(screen.queryByRole('dialog')).toBeNull();
});
