import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { createTag } from '@/lib/tags';
import { makeTag } from '@/test/tags';
import { relativeTracker } from '@/test/trackers';

vi.mock('@/lib/trackers', () => ({}));
vi.mock('@/lib/tags', () => ({ createTag: vi.fn(() => 'made'), updateTag: vi.fn() }));

import { BulkTags, BulkTiming } from './BulkActions';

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
  fireEvent.click(within(sheet).getByRole('button', { name: 'Save tag' }));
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
