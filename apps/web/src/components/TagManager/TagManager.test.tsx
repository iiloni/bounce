import type { Tag } from '@bounce/shared';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { makeTag } from '@/test/tags';

const mocks = vi.hoisted(() => ({
  tags: [] as Tag[],
  isLoading: false,
  impact: 0,
  deleteTag: vi.fn(),
  moveTag: vi.fn(),
  createTag: vi.fn(),
  updateTag: vi.fn(),
}));
vi.mock('@/lib/tags', () => ({
  useTags: () => ({ tags: mocks.tags, isLoading: mocks.isLoading }),
  useTagDeleteImpact: () => mocks.impact,
  deleteTag: mocks.deleteTag,
  moveTag: mocks.moveTag,
  createTag: mocks.createTag,
  updateTag: mocks.updateTag,
}));
vi.mock('@/lib/syncStatus', () => ({
  useAwaitingSync: (isLoading: boolean, shown: number) => isLoading && shown === 0,
}));

import { deleteTagText, TagManager } from './TagManager';

// In tree order, as `useTags` gives them.
const tags = [
  makeTag('car', 'Car'),
  makeTag('home', 'Home', null, { color: 'teal', icon: 'house' }),
  makeTag('garden', 'Garden', 'home'),
  makeTag('kitchen', 'Kitchen', 'home'),
];

beforeEach(() => {
  mocks.tags = tags;
  mocks.isLoading = false;
  mocks.impact = 0;
  for (const action of [mocks.deleteTag, mocks.moveTag, mocks.createTag, mocks.updateTag])
    action.mockReset();
  localStorage.clear();
  // jsdom has no media queries: every device is a phone with motion.
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

const manager = () => render(<TagManager />, { wrapper: TooltipProvider });
const openMenu = (name: string) =>
  fireEvent.keyDown(screen.getByRole('button', { name: `More for ${name}` }), { key: 'Enter' });

it('says how to start when the home has no tags', () => {
  mocks.tags = [];
  manager();
  expect(
    screen.getByText('No tags yet. Make one, then add tags under it to group related trackers.'),
  ).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'New tag' })).toBeEnabled();
});

it('waits for the first sync before offering a new tag', () => {
  mocks.tags = [];
  mocks.isLoading = true;
  manager();
  expect(screen.getByRole('status')).toHaveTextContent('Loading tags…');
  expect(screen.getByRole('button', { name: 'New tag' })).toBeDisabled();
});

it('edits a tag named by its path', async () => {
  manager();
  fireEvent.click(screen.getByRole('button', { name: 'Edit Home / Kitchen' }));
  const dialog = await screen.findByRole('dialog', { name: 'Edit tag' });
  expect(within(dialog).getByRole('textbox', { name: 'Name' })).toHaveValue('Kitchen');
  expect(within(dialog).getByRole('combobox', { name: 'Parent tag' })).toHaveValue('home');
});

it('adds a tag under another', async () => {
  manager();
  fireEvent.click(screen.getByRole('button', { name: 'Add a tag under Home' }));
  const dialog = await screen.findByRole('dialog', { name: 'New tag' });
  expect(within(dialog).getByRole('textbox', { name: 'Name' })).toHaveValue('');
  expect(within(dialog).getByRole('combobox', { name: 'Parent tag' })).toHaveValue('home');
});

it('makes a top-level tag', async () => {
  manager();
  fireEvent.click(screen.getByRole('button', { name: 'New tag' }));
  const dialog = await screen.findByRole('dialog', { name: 'New tag' });
  expect(within(dialog).getByRole('combobox', { name: 'Parent tag' })).toHaveValue('');
});

it('moves a tag only as far as its own siblings go', () => {
  manager();
  openMenu('Car');
  expect(screen.getByRole('menuitem', { name: 'Move up' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  fireEvent.click(screen.getByRole('menuitem', { name: 'Move down' }));
  expect(mocks.moveTag).toHaveBeenCalledExactlyOnceWith('car', 1);

  openMenu('Kitchen');
  expect(screen.getByRole('menuitem', { name: 'Move down' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  fireEvent.click(screen.getByRole('menuitem', { name: 'Move up' }));
  expect(mocks.moveTag).toHaveBeenLastCalledWith('kitchen', -1);
});

it('confirms a branch’s deletion with what it takes', async () => {
  mocks.impact = 2;
  manager();
  openMenu('Home');
  fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
  const dialog = await screen.findByRole('dialog', { name: 'Delete Home?' });
  expect(dialog).toHaveTextContent(deleteTagText(3, 2));
  fireEvent.click(within(dialog).getByRole('button', { name: 'Delete tag' }));
  expect(mocks.deleteTag).toHaveBeenCalledExactlyOnceWith('home');
});

it('deletes nothing when the confirmation is cancelled', async () => {
  manager();
  openMenu('Car');
  fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
  const dialog = await screen.findByRole('dialog', { name: 'Delete Car?' });
  expect(dialog).toHaveTextContent(deleteTagText(1, 0));
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  expect(mocks.deleteTag).not.toHaveBeenCalled();
});

describe('deleteTagText', () => {
  it('words a lone tag nobody has', () => {
    expect(deleteTagText(1, 0)).toBe(
      'This tag will be deleted. No tracker has it. This cannot be undone.',
    );
  });

  it('words a lone tag one tracker has', () => {
    expect(deleteTagText(1, 1)).toBe(
      'This tag will be deleted. 1 tracker has it, and keeps everything else. This cannot be undone.',
    );
  });

  it('words a branch nobody has', () => {
    expect(deleteTagText(2, 0)).toBe(
      'This tag and the 1 tag under it will be deleted. No tracker has any of them. This cannot be undone.',
    );
  });

  it('words a branch one tracker has', () => {
    expect(deleteTagText(3, 1)).toBe(
      'This tag and the 2 tags under it will be deleted. 1 tracker has one of them, and keeps everything else. This cannot be undone.',
    );
  });

  it('words a branch many trackers have', () => {
    expect(deleteTagText(4, 5)).toBe(
      'This tag and the 3 tags under it will be deleted. 5 trackers have one of them, and keep everything else. This cannot be undone.',
    );
  });
});
