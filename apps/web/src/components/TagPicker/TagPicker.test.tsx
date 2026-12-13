import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { makeTag } from '@/test/tags';

// New tag pulls in the tag form, whose writes would open the device database.
vi.mock('@/lib/tags', () => ({ createTag: vi.fn(), updateTag: vi.fn() }));

import { TagPicker } from './TagPicker';

const root = makeTag('root', 'Home', null, { icon: 'house', color: 'teal' });
const child = makeTag('child', 'Kitchen', root.id);

beforeEach(() => localStorage.clear());
beforeEach(() =>
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  ),
);
afterEach(() => vi.unstubAllGlobals());

it('assigns secondary tags independently of the primary, with full path labels', () => {
  const onChange = vi.fn();
  render(
    <TagPicker
      tags={[root, child]}
      primaryTagId={child.id}
      secondaryTagIds={[root.id]}
      onChange={onChange}
    />,
    { wrapper: TooltipProvider },
  );
  expect(screen.getByRole('region', { name: 'Secondary tags' })).toBeInTheDocument();
  expect(screen.getByRole('checkbox', { name: 'Home' })).toBeChecked();
  // The primary is marked, and may be secondary too.
  const primary = screen.getByRole('checkbox', { name: 'Home / Kitchen' });
  expect(primary).not.toBeChecked();
  expect(primary).toHaveAccessibleDescription('Primary');
  fireEvent.click(primary);
  expect(onChange).toHaveBeenCalledWith(child.id, true);
  fireEvent.click(screen.getByRole('checkbox', { name: 'Home' }));
  expect(onChange).toHaveBeenLastCalledWith(root.id, false);
});

it('searches full ancestry and lets users collapse and reopen branches', async () => {
  render(
    <TagPicker tags={[root, child]} primaryTagId={null} secondaryTagIds={[]} onChange={() => {}} />,
    { wrapper: TooltipProvider },
  );
  fireEvent.click(screen.getByRole('button', { name: 'Collapse Home' }));
  // Exiting rows are inert while their height animation finishes.
  expect(screen.queryByRole('checkbox', { name: 'Home / Kitchen' })).toBeNull();
  fireEvent.change(screen.getByRole('textbox', { name: 'Find tags' }), {
    target: { value: 'home' },
  });
  expect(await screen.findByRole('checkbox', { name: 'Home / Kitchen' })).toBeInTheDocument();
  const collapse = screen.getByRole('button', { name: 'Collapse Home' });
  expect(collapse).toBeDisabled();
  expect(collapse).toHaveAttribute('aria-expanded', 'true');
  fireEvent.change(screen.getByRole('textbox', { name: 'Find tags' }), {
    target: { value: '' },
  });
  expect(screen.queryByRole('checkbox', { name: 'Home / Kitchen' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Expand Home' }));
  expect(await screen.findByRole('checkbox', { name: 'Home / Kitchen' })).toBeInTheDocument();
});

it('offers a new tag beside the search, and only when asked to', () => {
  const onNewTag = vi.fn();
  const { rerender } = render(
    <TagPicker tags={[root]} primaryTagId={null} secondaryTagIds={[]} onChange={() => {}} />,
    { wrapper: TooltipProvider },
  );
  expect(screen.queryByRole('button', { name: 'New tag' })).toBeNull();
  rerender(
    <TagPicker
      tags={[root]}
      primaryTagId={null}
      secondaryTagIds={[]}
      onChange={() => {}}
      onNewTag={onNewTag}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'New tag' }));
  expect(onNewTag).toHaveBeenCalledOnce();
});

it('offers a new tag when the home has none yet', () => {
  const onNewTag = vi.fn();
  render(
    <TagPicker
      tags={[]}
      primaryTagId={null}
      secondaryTagIds={[]}
      onChange={() => {}}
      onNewTag={onNewTag}
    />,
    { wrapper: TooltipProvider },
  );
  expect(screen.getByText('No tags yet. Make one to group trackers.')).toBeInTheDocument();
  expect(screen.queryByRole('textbox', { name: 'Find tags' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'New tag' }));
  expect(onNewTag).toHaveBeenCalledOnce();
});
