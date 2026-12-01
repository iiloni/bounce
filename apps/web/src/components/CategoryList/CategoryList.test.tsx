import type { Category } from '@bounce/shared';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { isUpdateReloadBlocked } from '@/lib/useUpdateReloadBlocked';
import { CategoryList } from './CategoryList';

const mocks = vi.hoisted(() => ({
  createCategory: vi.fn(),
  renameCategory: vi.fn(),
  deleteCategory: vi.fn(),
  categories: [] as Category[],
  isLoading: false,
}));
vi.mock('@/lib/categories', () => mocks);
vi.mock('@/lib/collections', () => ({
  useCategories: () => ({ categories: mocks.categories, isLoading: mocks.isLoading }),
}));

const kitchen: Category = {
  id: 'kitchen',
  name: 'Kitchen',
  icon: null,
  color: null,
  position: 'a0',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.categories = [kitchen];
  mocks.isLoading = false;
});

it('adds a category and empties the field, but not for a blank name', () => {
  render(<CategoryList />);
  const field = screen.getByLabelText('New category');
  fireEvent.change(field, { target: { value: '   ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add' }));
  expect(mocks.createCategory).not.toHaveBeenCalled();
  expect(isUpdateReloadBlocked()).toBe(false);
  fireEvent.change(field, { target: { value: 'Garden' } });
  expect(isUpdateReloadBlocked()).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Add' }));
  expect(isUpdateReloadBlocked()).toBe(false);
  expect(mocks.createCategory).toHaveBeenCalledExactlyOnceWith('Garden');
  expect(field).toHaveValue('');
});

it('renames a category, holding reloads while there is a draft to lose', () => {
  render(<CategoryList />);
  fireEvent.click(screen.getByRole('button', { name: 'Rename Kitchen' }));
  expect(isUpdateReloadBlocked()).toBe(false);
  fireEvent.change(screen.getByLabelText('Name of Kitchen'), { target: { value: 'Pantry' } });
  expect(isUpdateReloadBlocked()).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(mocks.renameCategory).toHaveBeenCalledExactlyOnceWith('kitchen', 'Pantry');
  expect(isUpdateReloadBlocked()).toBe(false);
});

it('writes nothing for a rename that is cancelled or changes nothing', () => {
  render(<CategoryList />);
  fireEvent.click(screen.getByRole('button', { name: 'Rename Kitchen' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  fireEvent.click(screen.getByRole('button', { name: 'Rename Kitchen' }));
  fireEvent.change(screen.getByLabelText('Name of Kitchen'), { target: { value: 'Pantry' } });
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(mocks.renameCategory).not.toHaveBeenCalled();
  expect(screen.getByText('Kitchen')).toBeInTheDocument();
});

it('deletes a category', () => {
  render(<CategoryList />);
  fireEvent.click(screen.getByRole('button', { name: 'Delete Kitchen' }));
  expect(mocks.deleteCategory).toHaveBeenCalledExactlyOnceWith('kitchen');
});

it('says it is loading only before there is anything to show', () => {
  mocks.isLoading = true;
  const { rerender } = render(<CategoryList />);
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
  mocks.categories = [];
  rerender(<CategoryList />);
  expect(screen.getByRole('status')).toHaveTextContent('Loading categories…');
});
