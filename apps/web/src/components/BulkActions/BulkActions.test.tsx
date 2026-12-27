import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { createTag } from '@/lib/tags';
import { editTrackers } from '@/lib/trackers';
import { makeTag } from '@/test/tags';
import { relativeTracker, unscheduledTracker, usageTracker } from '@/test/trackers';

vi.mock('sonner', () => ({ toast: vi.fn() }));
vi.mock('@/lib/trackers', () => ({
  editTrackers: vi.fn(() => null),
  deleteTrackers: vi.fn(() => []),
  restoreTrackers: vi.fn(() => []),
  undoBulkEdit: vi.fn(),
}));
// No test here is about a hint, and a new tag's sheet has a tooltip on each of its many icons.
vi.mock('@/components/Hint/Hint', () => ({
  Hint: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('@/lib/tags', () => ({ createTag: vi.fn(() => 'made'), updateTag: vi.fn() }));

import { BulkTags, BulkTiming, SelectionToolbar } from './BulkActions';

const home = makeTag('home', 'Home', null, { icon: 'house', color: 'teal' });
const car = makeTag('car', 'Car', null, { icon: 'car', color: 'red' });
const quick = makeTag('quick', 'Quick');
const outdoor = makeTag('outdoor', 'Outdoor');
const tags = [home, car, quick, outdoor];

const a = relativeTracker('A', 7, { primaryTagId: 'home', priority: 'high', leadDays: 3 });
const b = relativeTracker('B', 7, { primaryTagId: 'car', priority: 'high', escalation: 'steep' });

beforeEach(() => {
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

it('adds and takes away only the secondary tags changed, mixed ones left as they are', () => {
  const onApply = vi.fn();
  render(
    <BulkTags
      trackers={[a, b]}
      tagIds={
        new Map([
          [a.id, ['quick', 'outdoor']],
          [b.id, ['quick']],
        ])
      }
      tags={tags}
      onApply={onApply}
      onCancel={vi.fn()}
    />,
    { wrapper: TooltipProvider },
  );
  const quickBox = screen.getByRole('checkbox', { name: 'Quick' }) as HTMLInputElement;
  const outdoorBox = screen.getByRole('checkbox', { name: 'Outdoor' }) as HTMLInputElement;
  expect(quickBox).toBeChecked();
  expect(outdoorBox.indeterminate).toBe(true);
  const apply = screen.getByRole('button', { name: 'Apply to 2 trackers' });
  expect(apply).toBeDisabled();
  fireEvent.click(quickBox);
  expect(quickBox).not.toBeChecked();
  fireEvent.click(apply);
  expect(onApply).toHaveBeenLastCalledWith({
    changes: {},
    tags: { added: [], removed: ['quick'] },
  });
  // Back to as they were changes nothing.
  fireEvent.click(quickBox);
  expect(apply).toBeDisabled();
  fireEvent.click(outdoorBox);
  expect(outdoorBox).toBeChecked();
  fireEvent.click(apply);
  expect(onApply).toHaveBeenLastCalledWith({
    changes: {},
    tags: { added: ['outdoor'], removed: [] },
  });
});

it('sets or clears the primary tag of them all', () => {
  const onApply = vi.fn();
  render(
    <BulkTags
      trackers={[a, b]}
      tagIds={new Map()}
      tags={tags}
      onApply={onApply}
      onCancel={vi.fn()}
    />,
    { wrapper: TooltipProvider },
  );
  expect(screen.getByText('Mixed')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'No color tag' }));
  fireEvent.click(screen.getByRole('button', { name: 'Apply to 2 trackers' }));
  expect(onApply).toHaveBeenCalledWith({
    changes: { primaryTagId: null },
    tags: { added: [], removed: [] },
  });
});

it('makes a tag in place, as the tracker form does, and adds it to them all', () => {
  const onApply = vi.fn();
  render(
    <BulkTags
      trackers={[a, b]}
      tagIds={new Map()}
      tags={tags}
      onApply={onApply}
      onCancel={vi.fn()}
    />,
    { wrapper: TooltipProvider },
  );
  const [, secondaryNew] = screen.getAllByRole('button', { name: 'New tag' });
  fireEvent.click(secondaryNew!);
  const sheet = screen.getByRole('dialog', { name: 'New tag' });
  fireEvent.change(within(sheet).getByLabelText('Name'), { target: { value: 'Weekend' } });
  // By text: a role lookup works out the name of every icon's button in the sheet.
  fireEvent.click(within(sheet).getByText('Save tag', { selector: 'button' }));
  expect(createTag).toHaveBeenCalledWith('Weekend', expect.objectContaining({ parentId: null }));
  // jsdom keeps the page hidden after Radix's dialog leaves.
  fireEvent.click(screen.getByRole('button', { name: 'Apply to 2 trackers', hidden: true }));
  expect(onApply).toHaveBeenCalledWith({ changes: {}, tags: { added: ['made'], removed: [] } });
});

it('changes only the timing moved off what they share or Mixed', () => {
  const onApply = vi.fn();
  render(<BulkTiming trackers={[a, b]} onApply={onApply} onCancel={vi.fn()} />, {
    wrapper: TooltipProvider,
  });
  // Both are high; their escalation and lead differ.
  expect(screen.getByRole('radio', { name: 'High' })).toBeChecked();
  expect(screen.getByRole('radio', { name: 'Keep each escalation' })).toBeChecked();
  expect(screen.getByRole('radio', { name: 'Keep each lead time' })).toBeChecked();
  const apply = screen.getByRole('button', { name: 'Apply to 2 trackers' });
  expect(apply).toBeDisabled();
  fireEvent.click(screen.getByRole('radio', { name: 'Custom lead time' }));
  expect(apply).toBeDisabled();
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Lead time in days' }), {
    target: { value: '5' },
  });
  fireEvent.click(screen.getByRole('radio', { name: 'Gentle' }));
  fireEvent.click(apply);
  expect(onApply).toHaveBeenLastCalledWith({ changes: { escalation: 'gentle', leadDays: 5 } });
  fireEvent.click(screen.getByRole('radio', { name: 'Default lead time' }));
  fireEvent.click(screen.getByRole('radio', { name: 'Keep each escalation' }));
  fireEvent.click(apply);
  expect(onApply).toHaveBeenLastCalledWith({ changes: { leadDays: null } });
});

it('sets a lead in days only on dated trackers, leaving a usage counter’s in its schedule', () => {
  const razor = usageTracker('Razor', 5, { leadDays: 9 });
  const onApply = vi.fn();
  const { unmount } = render(
    <BulkTiming trackers={[razor]} onApply={onApply} onCancel={vi.fn()} />,
    { wrapper: TooltipProvider },
  );
  expect(screen.queryByRole('group', { name: 'Lead time' })).toBeNull();
  fireEvent.click(screen.getByRole('radio', { name: 'Low' }));
  fireEvent.click(screen.getByRole('button', { name: 'Apply to 1 tracker' }));
  expect(onApply).toHaveBeenLastCalledWith({ changes: { priority: 'low' }, leadFor: new Set() });
  unmount();

  render(<BulkTiming trackers={[a, razor]} onApply={onApply} onCancel={vi.fn()} />, {
    wrapper: TooltipProvider,
  });
  // The usage counter's leadDays, kept for a dated schedule, is not what A shares.
  fireEvent.click(screen.getByRole('radio', { name: 'Custom lead time' }));
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Lead time in days' }), {
    target: { value: '5' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Apply to 2 trackers' }));
  expect(onApply).toHaveBeenLastCalledWith({
    changes: { leadDays: 5 },
    leadFor: new Set([a.id]),
  });
});

it('sets priority and timing only on the selected trackers that have a schedule', () => {
  const sponge = unscheduledTracker('Sponge');
  const toolbar = (trackers: ReturnType<typeof relativeTracker>[]) => (
    <SelectionToolbar
      trackers={trackers}
      tagIds={new Map()}
      tags={tags}
      canSelectAll={false}
      onSelectAll={vi.fn()}
      onDone={vi.fn()}
    />
  );
  const { rerender } = render(toolbar([sponge]), { wrapper: TooltipProvider });
  expect(screen.queryByRole('button', { name: 'Priority & timing' })).toBeNull();
  rerender(toolbar([a, sponge]));
  fireEvent.click(screen.getByRole('button', { name: 'Priority & timing' }));
  const sheet = screen.getByRole('dialog', { name: 'Priority & timing of 1 tracker' });
  expect(within(sheet).getByText('1 tracker with no schedule is left as it is.')).toBeTruthy();
  fireEvent.click(within(sheet).getByRole('radio', { name: 'Low' }));
  fireEvent.click(within(sheet).getByRole('button', { name: 'Apply to 1 tracker' }));
  expect(editTrackers).toHaveBeenCalledWith([a.id], { changes: { priority: 'low' } });
});
