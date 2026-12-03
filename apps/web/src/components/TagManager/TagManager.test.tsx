import type { Tag } from '@bounce/shared';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';

const tag = (id: string, name: string): Tag => ({
  id,
  name,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
});

const mocks = vi.hoisted(() => ({
  tags: [] as Tag[],
  counts: new Map<string, { active: number; deleted: number }>(),
  createTag: vi.fn(),
  renameTag: vi.fn(),
  deleteTag: vi.fn(),
}));
vi.mock('@/lib/tags', () => ({
  useTags: () => ({ tags: mocks.tags, isLoading: false }),
  useTagTrackerCounts: () => (id: string) => mocks.counts.get(id) ?? { active: 0, deleted: 0 },
  createTag: mocks.createTag,
  renameTag: mocks.renameTag,
  deleteTag: mocks.deleteTag,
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

import { TagManager } from './TagManager';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.tags = [tag('o', 'Outdoor'), tag('q', 'Quick')];
  mocks.counts = new Map([['q', { active: 1, deleted: 0 }]]);
});

it('lists the tags with how many trackers have each', () => {
  render(<TagManager />);
  expect(screen.getAllByRole('listitem').map((row) => row.textContent)).toEqual([
    'Outdoor0 trackers',
    'Quick1 tracker',
  ]);
});

it('adds and renames tags', () => {
  render(<TagManager />);
  fireEvent.click(screen.getByRole('button', { name: 'New tag' }));
  let dialog = screen.getByRole('dialog', { name: 'New tag' });
  fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Weekend' } });
  fireEvent.submit(within(dialog).getByLabelText('Name'));
  expect(mocks.createTag).toHaveBeenCalledExactlyOnceWith('Weekend');

  fireEvent.click(screen.getByRole('button', { name: 'Edit Quick' }));
  dialog = screen.getByRole('dialog', { name: 'Rename tag' });
  expect(within(dialog).getByLabelText('Name')).toHaveValue('Quick');
  fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Fast' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
  expect(mocks.renameTag).toHaveBeenCalledExactlyOnceWith('q', 'Fast');
});

it('says how many trackers a delete affects before it deletes', () => {
  render(<TagManager />);
  fireEvent.click(screen.getByRole('button', { name: 'Edit Quick' }));
  fireEvent.click(screen.getByRole('button', { name: 'Delete tag' }));
  const dialog = screen.getByRole('dialog', { name: 'Delete Quick?' });
  expect(dialog).toHaveTextContent('1 tracker is tagged Quick. It stays, without the tag.');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Delete tag' }));
  expect(mocks.deleteTag).toHaveBeenCalledExactlyOnceWith('q');
});

it('says when a tag is on no trackers', () => {
  render(<TagManager />);
  fireEvent.click(screen.getByRole('button', { name: 'Edit Outdoor' }));
  fireEvent.click(screen.getByRole('button', { name: 'Delete tag' }));
  expect(screen.getByRole('dialog')).toHaveTextContent('No trackers are tagged Outdoor.');
});
