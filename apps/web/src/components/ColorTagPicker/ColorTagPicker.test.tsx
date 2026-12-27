import { fireEvent, render, screen } from '@testing-library/react';
import { MotionGlobalConfig } from 'motion/react';
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { makeTag } from '@/test/tags';

// New tag pulls in the tag form, whose writes would open the device database.
vi.mock('@/lib/tags', () => ({ createTag: vi.fn(), updateTag: vi.fn() }));

import { ColorTagPicker } from './ColorTagPicker';

// A view still leaves before the next comes, but at once: a busy machine can draw so few frames that
// the wait for the next one ran out.
MotionGlobalConfig.skipAnimations = true;

const tags = [
  makeTag('home', 'Home', null, { color: 'teal' }),
  makeTag('kitchen', 'Kitchen', 'home'),
  makeTag('car', 'Car', null, { color: 'amber' }),
  makeTag('errands', 'Errands'),
];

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

function Harness({ onChange }: { onChange: (id: string | null) => void }) {
  const [primary, setPrimary] = useState<string | null>(null);
  return (
    <ColorTagPicker
      tags={tags}
      primaryTagId={primary}
      onChange={(id) => {
        setPrimary(id);
        onChange(id);
      }}
    />
  );
}

it('offers only colors a tag holds, and opens a picked tag’s children', async () => {
  const onChange = vi.fn();
  render(<Harness onChange={onChange} />, { wrapper: TooltipProvider });
  const swatches = screen.getAllByRole('button').flatMap((button) => {
    const name = button.getAttribute('aria-label') ?? '';
    return name.includes(':') ? [name] : [];
  });
  // In palette order, as the tag form's color picker lists them.
  expect(swatches).toEqual(['Amber: Car', 'Teal: Home']);
  expect(screen.getByRole('button', { name: 'No color tag' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Teal: Home' }));
  expect(onChange).toHaveBeenLastCalledWith('home');
  fireEvent.click(await screen.findByRole('button', { name: 'Home / Kitchen' }));
  expect(onChange).toHaveBeenLastCalledWith('kitchen');
  fireEvent.click(screen.getByRole('button', { name: 'Back from Home' }));
  const swatch = await screen.findByRole('button', { name: 'Teal: Home' });
  expect(swatch).toHaveAttribute('aria-pressed', 'true');
  // Focus follows into the new view, onto what is picked there.
  expect(swatch).toHaveFocus();
  // Picking the primary's root again only opens it, keeping the more specific primary.
  onChange.mockClear();
  fireEvent.click(swatch);
  expect(await screen.findByRole('button', { name: 'Back from Home' })).toBeInTheDocument();
  expect(onChange).not.toHaveBeenCalled();
});

it('reaches uncolored tags one step away and clears the primary', async () => {
  const onChange = vi.fn();
  render(<Harness onChange={onChange} />, { wrapper: TooltipProvider });
  fireEvent.click(screen.getByRole('button', { name: 'Tags without a color' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Errands' }));
  expect(onChange).toHaveBeenLastCalledWith('errands');
  fireEvent.click(screen.getByRole('button', { name: 'Back to colors' }));
  fireEvent.click(await screen.findByRole('button', { name: 'No color tag' }));
  expect(onChange).toHaveBeenLastCalledWith(null);
});

it('offers a new tag at the open view’s level, with a free color at the top', async () => {
  const onNewTag = vi.fn();
  render(
    <ColorTagPicker tags={tags} primaryTagId={null} onChange={() => {}} onNewTag={onNewTag} />,
    { wrapper: TooltipProvider },
  );
  fireEvent.click(screen.getByRole('button', { name: 'New tag' }));
  // Red is the first color in palette order that no root holds.
  expect(onNewTag).toHaveBeenLastCalledWith({ parentId: null, color: 'red', branch: null });
  fireEvent.click(screen.getByRole('button', { name: 'Teal: Home' }));
  await screen.findByRole('button', { name: 'Back from Home' });
  fireEvent.click(screen.getByRole('button', { name: 'New tag' }));
  expect(onNewTag).toHaveBeenLastCalledWith({ parentId: 'home', color: null, branch: 'home' });
});

it('makes an uncolored top-level tag from the uncolored view', async () => {
  const onNewTag = vi.fn();
  render(
    <ColorTagPicker
      tags={tags}
      primaryTagId={null}
      onChange={() => {}}
      onNewTag={onNewTag}
      initialBranch="uncolored"
    />,
    { wrapper: TooltipProvider },
  );
  fireEvent.click(screen.getByRole('button', { name: 'New tag' }));
  expect(onNewTag).toHaveBeenLastCalledWith({
    parentId: null,
    color: null,
    branch: 'uncolored',
  });
});

it('opens on the branch it was left at, and offers a new tag only when asked to', () => {
  const { rerender } = render(
    <ColorTagPicker tags={tags} primaryTagId="kitchen" onChange={() => {}} initialBranch="home" />,
    { wrapper: TooltipProvider },
  );
  expect(screen.getByRole('button', { name: 'Home / Kitchen' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect(screen.queryByRole('button', { name: 'New tag' })).toBeNull();
  rerender(
    <ColorTagPicker
      tags={tags}
      primaryTagId="kitchen"
      onChange={() => {}}
      onNewTag={() => {}}
      initialBranch="home"
    />,
  );
  expect(screen.getByRole('button', { name: 'New tag' })).toBeInTheDocument();
});
