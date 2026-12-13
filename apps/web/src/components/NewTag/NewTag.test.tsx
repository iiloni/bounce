import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { makeTag } from '@/test/tags';

const actions = vi.hoisted(() => ({ createTag: vi.fn(() => 'made'), updateTag: vi.fn() }));
vi.mock('@/lib/tags', () => actions);

import { NewTagButton, NewTagSheet } from './NewTag';

beforeEach(() => {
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

it('asks for a new tag from its button', () => {
  const onClick = vi.fn();
  render(<NewTagButton onClick={onClick} />, { wrapper: TooltipProvider });
  fireEvent.click(screen.getByRole('button', { name: 'New tag' }));
  expect(onClick).toHaveBeenCalledOnce();
});

it('makes the tag where it was asked for and hands its id back', async () => {
  const home = makeTag('home', 'Home', null, { color: 'teal' });
  const onCreated = vi.fn();
  const onClose = vi.fn();
  const sheet = (open: boolean) => (
    <NewTagSheet
      request={open ? { parentId: 'home', onCreated } : null}
      tags={[home]}
      onClose={onClose}
    />
  );
  const { rerender } = render(sheet(false), { wrapper: TooltipProvider });
  expect(screen.queryByRole('dialog')).toBeNull();
  rerender(sheet(true));
  const dialog = await screen.findByRole('dialog', { name: 'New tag' });
  const name = within(dialog).getByRole('textbox', { name: 'Name' });
  expect(name).toHaveFocus();
  expect(within(dialog).getByRole('combobox', { name: 'Parent tag' })).toHaveValue('home');
  fireEvent.change(name, { target: { value: 'Kitchen' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Save tag' }));
  expect(actions.createTag).toHaveBeenCalledWith('Kitchen', {
    name: 'Kitchen',
    parentId: 'home',
    color: null,
    icon: null,
  });
  expect(onCreated).toHaveBeenCalledWith('made');
  expect(onClose).toHaveBeenCalledOnce();
});
