import { fireEvent, render, screen, within } from '@testing-library/react';
import { createPortal } from 'react-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { makeTag } from '@/test/tags';

const actions = vi.hoisted(() => ({ createTag: vi.fn(), updateTag: vi.fn() }));
vi.mock('@/lib/tags', () => actions);

import { TagEditor } from './TagForm';

const home = makeTag('home', 'Home', null, { color: 'teal', icon: 'house' });
const kitchen = makeTag('kitchen', 'Kitchen', 'home');
const garage = makeTag('garage', 'Garage', null, { color: 'red', icon: 'car' });
const shelves = makeTag('shelves', 'Shelves', 'garage');
const tags = [home, kitchen, garage, shelves];

beforeEach(() => {
  actions.createTag.mockReset();
  actions.updateTag.mockReset();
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

const name = () => screen.getByRole('textbox', { name: 'Name' });
const parent = () => screen.getByRole('combobox', { name: 'Parent tag' });
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save tag' }));

it('offers parents by their path, leaving out the tag’s own branch', () => {
  render(<TagEditor tags={tags} initial={{ tag: home, parentId: null }} onDone={() => {}} />, {
    wrapper: TooltipProvider,
  });
  expect(parent()).toHaveValue('');
  expect(
    within(parent())
      .getAllByRole('option')
      .map((option) => option.textContent),
  ).toEqual(['None (top level)', 'Garage', 'Garage / Shelves']);
});

it('sends only what changed', () => {
  const onDone = vi.fn();
  render(<TagEditor tags={tags} initial={{ tag: kitchen, parentId: 'home' }} onDone={onDone} />, {
    wrapper: TooltipProvider,
  });
  expect(
    within(parent())
      .getAllByRole('option')
      .map((option) => option.textContent),
  ).toEqual(['None (top level)', 'Garage', 'Garage / Shelves', 'Home']);
  fireEvent.change(name(), { target: { value: ' Pantry ' } });
  save();
  expect(actions.updateTag).toHaveBeenCalledExactlyOnceWith('kitchen', { name: 'Pantry' });
  expect(onDone).toHaveBeenCalledOnce();
});

it('saves nothing when nothing changed, and still closes', () => {
  const onDone = vi.fn();
  render(<TagEditor tags={tags} initial={{ tag: home, parentId: null }} onDone={onDone} />, {
    wrapper: TooltipProvider,
  });
  save();
  expect(actions.updateTag).not.toHaveBeenCalled();
  expect(onDone).toHaveBeenCalledOnce();
});

it('clears a root’s color and icon when it moves under another tag', () => {
  render(<TagEditor tags={tags} initial={{ tag: home, parentId: null }} onDone={() => {}} />, {
    wrapper: TooltipProvider,
  });
  expect(screen.getByRole('group', { name: 'Color' })).toBeInTheDocument();
  expect(screen.getByRole('group', { name: 'Icon' })).toBeInTheDocument();
  fireEvent.change(parent(), { target: { value: 'shelves' } });
  expect(screen.queryByRole('group', { name: 'Color' })).toBeNull();
  expect(screen.queryByRole('group', { name: 'Icon' })).toBeNull();
  save();
  expect(actions.updateTag).toHaveBeenCalledExactlyOnceWith('home', {
    parentId: 'shelves',
    color: null,
    icon: null,
  });
});

it('creates a new tag with its starting color, and hands its id to whoever asked for it', () => {
  actions.createTag.mockReturnValue('made');
  const onCreated = vi.fn();
  const { unmount } = render(
    <TagEditor
      tags={[home]}
      initial={{ parentId: null, color: 'red' }}
      onDone={() => {}}
      onCreated={onCreated}
    />,
    { wrapper: TooltipProvider },
  );
  expect(screen.getByRole('button', { name: 'Red' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.change(name(), { target: { value: 'Ops' } });
  save();
  expect(actions.createTag).toHaveBeenLastCalledWith('Ops', {
    name: 'Ops',
    parentId: null,
    color: 'red',
    icon: null,
  });
  expect(onCreated).toHaveBeenCalledWith('made');
  unmount();
  // The tag manager asks for nothing back, and still creates the tag.
  actions.createTag.mockClear();
  render(<TagEditor tags={[home]} initial={{ parentId: 'home' }} onDone={() => {}} />, {
    wrapper: TooltipProvider,
  });
  expect(parent()).toHaveValue('home');
  fireEvent.change(name(), { target: { value: 'Attic' } });
  save();
  expect(actions.createTag).toHaveBeenCalledExactlyOnceWith('Attic', {
    name: 'Attic',
    parentId: 'home',
    color: null,
    icon: null,
  });
});

it('clears a tag’s color and icon from the empty choices', () => {
  render(<TagEditor tags={[home]} initial={{ tag: home, parentId: null }} onDone={() => {}} />, {
    wrapper: TooltipProvider,
  });
  const noColor = screen.getByRole('button', { name: 'No color' });
  const noIcon = screen.getByRole('button', { name: 'No icon' });
  expect(noColor).toHaveAttribute('aria-pressed', 'false');
  fireEvent.click(noColor);
  fireEvent.click(noIcon);
  expect(noColor).toHaveAttribute('aria-pressed', 'true');
  expect(noIcon).toHaveAttribute('aria-pressed', 'true');
  save();
  expect(actions.updateTag).toHaveBeenCalledExactlyOnceWith('home', { color: null, icon: null });
});

it('marks each taken color with its tag’s icon and says which tag holds it', () => {
  render(<TagEditor tags={tags} initial={{ tag: home, parentId: null }} onDone={() => {}} />, {
    wrapper: TooltipProvider,
  });
  // The tag's own color stays free to keep.
  const teal = screen.getByRole('button', { name: 'Teal' });
  expect(teal).not.toHaveAttribute('aria-disabled');
  expect(teal.querySelector('svg')).toBeNull();
  const red = screen.getByRole('button', { name: 'Red' });
  expect(red).toHaveAttribute('aria-disabled', 'true');
  expect(red).toHaveAccessibleDescription('Red: already used by Garage');
  expect(red.querySelector('svg')).not.toBeNull();
  fireEvent.click(red);
  expect(red).toHaveAttribute('aria-pressed', 'false');
});

it('asks for a name rather than saving a blank one', () => {
  const onDone = vi.fn();
  render(<TagEditor tags={tags} initial={{ parentId: null }} onDone={onDone} />, {
    wrapper: TooltipProvider,
  });
  fireEvent.change(name(), { target: { value: '   ' } });
  save();
  expect(screen.getByRole('alert')).toHaveTextContent('Give the tag a name.');
  expect(actions.createTag).not.toHaveBeenCalled();
  expect(onDone).not.toHaveBeenCalled();
  fireEvent.change(name(), { target: { value: 'Attic' } });
  expect(screen.queryByRole('alert')).toBeNull();
});

it('shows why a write was refused, and stays open', () => {
  actions.createTag.mockImplementation(() => {
    throw new Error('That color is already linked to another tag');
  });
  const onDone = vi.fn();
  render(<TagEditor tags={tags} initial={{ parentId: null }} onDone={onDone} />, {
    wrapper: TooltipProvider,
  });
  fireEvent.change(name(), { target: { value: 'Attic' } });
  save();
  expect(screen.getByRole('alert')).toHaveTextContent(
    'That color is already linked to another tag',
  );
  expect(onDone).not.toHaveBeenCalled();
});

it('keeps its submit from reaching a form it sits over', () => {
  const outer = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());
  render(
    // A sheet portals out of the tracker form's DOM, but React still bubbles through it.
    <form onSubmit={outer}>
      {createPortal(
        <TagEditor tags={tags} initial={{ parentId: null }} onDone={() => {}} />,
        document.body,
      )}
    </form>,
    { wrapper: TooltipProvider },
  );
  fireEvent.change(name(), { target: { value: 'Attic' } });
  save();
  expect(actions.createTag).toHaveBeenCalledOnce();
  expect(outer).not.toHaveBeenCalled();
});
