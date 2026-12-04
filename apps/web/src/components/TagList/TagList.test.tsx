import type { Tag } from '@bounce/shared';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { isUpdateReloadBlocked } from '@/lib/useUpdateReloadBlocked';
import { TagList } from './TagList';

const mocks = vi.hoisted(() => ({
  createTag: vi.fn(),
  updateTag: vi.fn(),
  deleteTag: vi.fn(),
  tags: [] as Tag[],
  isLoading: false,
}));
vi.mock('@/lib/tags', () => ({
  ...mocks,
  useTags: () => ({ tags: mocks.tags, isLoading: mocks.isLoading }),
}));

const kitchen: Tag = {
  id: 'kitchen',
  name: 'Kitchen',
  icon: null,
  color: null,
  position: 'a0',
  parentId: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.tags = [kitchen];
  mocks.isLoading = false;
});

it('adds a tag and empties the field, but not for a blank name', () => {
  render(<TagList />);
  const field = screen.getByLabelText('New tag');
  fireEvent.change(field, { target: { value: '   ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add' }));
  expect(mocks.createTag).not.toHaveBeenCalled();
  expect(isUpdateReloadBlocked()).toBe(false);
  fireEvent.change(field, { target: { value: 'Garden' } });
  expect(isUpdateReloadBlocked()).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Add' }));
  expect(isUpdateReloadBlocked()).toBe(false);
  expect(mocks.createTag).toHaveBeenCalledExactlyOnceWith('Garden');
  expect(field).toHaveValue('');
});

it('renames a tag, holding reloads while there is a draft to lose', () => {
  render(<TagList />);
  fireEvent.click(screen.getByRole('button', { name: 'Rename Kitchen' }));
  expect(isUpdateReloadBlocked()).toBe(false);
  fireEvent.change(screen.getByLabelText('Name of Kitchen'), { target: { value: 'Pantry' } });
  expect(isUpdateReloadBlocked()).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(mocks.updateTag).toHaveBeenCalledExactlyOnceWith('kitchen', { name: 'Pantry' });
  expect(isUpdateReloadBlocked()).toBe(false);
});

it('writes nothing for a rename that is cancelled or changes nothing', () => {
  render(<TagList />);
  fireEvent.click(screen.getByRole('button', { name: 'Rename Kitchen' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  fireEvent.click(screen.getByRole('button', { name: 'Rename Kitchen' }));
  fireEvent.change(screen.getByLabelText('Name of Kitchen'), { target: { value: 'Pantry' } });
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(mocks.updateTag).not.toHaveBeenCalled();
  expect(screen.getByText('Kitchen')).toBeInTheDocument();
});

it('deletes a tag', () => {
  render(<TagList />);
  fireEvent.click(screen.getByRole('button', { name: 'Delete Kitchen' }));
  expect(mocks.deleteTag).toHaveBeenCalledExactlyOnceWith('kitchen');
});

it('says it is loading only before there is anything to show', () => {
  mocks.isLoading = true;
  const { rerender } = render(<TagList />);
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
  mocks.tags = [];
  rerender(<TagList />);
  expect(screen.getByRole('status')).toHaveTextContent('Loading tags…');
});

it('can cancel a branch deletion before its descendants and assignments are removed', () => {
  mocks.tags.push({ ...kitchen, id: 'oven', parentId: kitchen.id, name: 'Oven' });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  render(<TagList />);
  const remove = screen.getByRole('button', { name: 'Delete Kitchen' });
  fireEvent.click(remove);
  expect(mocks.deleteTag).not.toHaveBeenCalled();
  fireEvent.click(remove);
  expect(mocks.deleteTag).toHaveBeenCalledExactlyOnceWith('kitchen');
  confirm.mockRestore();
});
