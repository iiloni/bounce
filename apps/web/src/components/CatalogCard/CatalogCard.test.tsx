import { trackerState } from '@bounce/shared';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { makeTag } from '@/test/tags';
import {
  completion,
  monthlyTracker,
  relativeTracker,
  unscheduledTracker,
  usageTracker,
  use,
} from '@/test/trackers';
import { CatalogCard, type CatalogCardProps } from './CatalogCard';

const TODAY = '2026-12-03';
const tags = [
  makeTag('home', 'Home', null, { color: 'teal' }),
  makeTag('kitchen', 'Kitchen', 'home'),
  makeTag('quick', 'Quick'),
];

function show(changes: Partial<CatalogCardProps> = {}) {
  const tracker =
    changes.tracker ??
    relativeTracker('Bed sheets', 14, {
      primaryTagId: 'kitchen',
      durationMinutes: 20,
      energy: 'low',
    });
  const props: CatalogCardProps = {
    tracker,
    state: trackerState(tracker, [completion(tracker.id, '2026-11-16')], TODAY),
    tagIds: ['quick'],
    tags,
    today: TODAY,
    onBounce: vi.fn(),
    onOpen: vi.fn(),
    ...changes,
  };
  render(<CatalogCard {...props} />, { wrapper: TooltipProvider });
  return { ...props, card: screen.getByRole('article', { name: tracker.name }) };
}

it('shows the status, meter, schedule, tags and effort of a tracker', () => {
  const { card } = show();
  expect(within(card).getByRole('heading', { level: 3 })).toHaveTextContent('Bed sheets');
  expect(card).toHaveTextContent('3d overdue');
  expect(card).toHaveTextContent('17d / 14d · Last Nov 16');
  expect(card.querySelector('[data-meter]')).not.toBeNull();
  // The primary first, by its own name; its path on a tap.
  expect(within(card).getByRole('button', { name: 'Home / Kitchen' })).toHaveTextContent('Kitchen');
  expect(within(card).getByRole('button', { name: 'Quick' })).toBeInTheDocument();
  const effort = within(card).getByRole('list', { name: 'Effort' });
  expect(within(effort).getByText('Takes 20 min')).toHaveClass('sr-only');
  expect(within(effort).getByText('Low energy')).toHaveClass('sr-only');
});

it('keeps its status and schedule on one line, and its tags before its effort and Bounce', () => {
  const { card } = show();
  const status = within(card).getByText('3d overdue');
  const line = status.closest('p');
  expect(line).toHaveTextContent('3d overdue');
  expect(line).toHaveTextContent('17d / 14d · Last Nov 16');
  // Bold status first, then the quieter schedule.
  expect(status.parentElement).toHaveClass('font-bold');
  const bounce = within(card).getByRole('button', { name: 'Bounce Bed sheets' });
  // Its effort beside Bounce, as one item; its tags before them, as another, so that they take a
  // row of their own rather than wrap beside the rest.
  const effort = within(card).getByRole('list', { name: 'Effort' });
  expect(effort.parentElement).toBe(bounce.parentElement);
  expect(bounce.parentElement?.lastElementChild).toBe(bounce);
  const footer = bounce.parentElement?.parentElement as HTMLElement;
  expect(footer).toHaveClass('flex-wrap');
  const badges = within(card).getByRole('button', { name: 'Home / Kitchen' }).parentElement;
  expect(badges?.parentElement).toBe(footer);
  expect(footer.firstElementChild).toBe(badges);
  // As square as the app's other buttons, not a pill.
  expect(bounce).not.toHaveClass('rounded-full');
});

it('keeps Bounce at the end of its row with neither tags nor effort', () => {
  const { card } = show({ tracker: relativeTracker('Bins', 7), tagIds: [] });
  const bounce = within(card).getByRole('button', { name: 'Bounce Bins' });
  expect(bounce.parentElement?.lastElementChild).toBe(bounce);
  expect(within(card).queryByRole('list', { name: 'Effort' })).toBeNull();
});

it('shows a tracker with no schedule by how long ago it was done, with no meter', () => {
  const sponge = unscheduledTracker('Dish sponge');
  const { card, onBounce } = show({
    tracker: sponge,
    state: trackerState(sponge, [completion(sponge.id, '2026-11-28')], TODAY),
  });
  expect(card).toHaveTextContent('5d ago');
  expect(within(card).getByText('Done 5 days ago')).toHaveClass('sr-only');
  expect(card).toHaveTextContent('No schedule · Last Nov 28');
  expect(card.querySelector('[data-meter]')).toBeNull();
  fireEvent.click(within(card).getByRole('button', { name: 'Bounce Dish sponge' }));
  expect(onBounce).toHaveBeenCalledWith(sponge);
});

it('shows a usage counter’s uses, with +1 beside Bounce', () => {
  const razor = usageTracker('Razor blade', 5);
  const onUse = vi.fn();
  const { card, onBounce } = show({
    tracker: razor,
    state: trackerState(
      razor,
      [completion(razor.id, '2026-11-28'), use(razor.id, '2026-12-01'), use(razor.id, TODAY)],
      TODAY,
    ),
    onUse,
  });
  expect(card).toHaveTextContent('3 uses left');
  expect(card.querySelector('[data-meter]')).not.toBeNull();
  fireEvent.click(within(card).getByRole('button', { name: 'Log a use of Razor blade' }));
  expect(onUse).toHaveBeenCalledWith(razor);
  fireEvent.click(within(card).getByRole('button', { name: 'Bounce Razor blade' }));
  expect(onBounce).toHaveBeenCalledWith(razor);
});

it('takes the color of its primary tag’s root, and stays plain without one', () => {
  const { card } = show();
  expect(card).toHaveAttribute('data-color', 'teal');
  expect(card).toHaveClass('bg-tint');
  cleanup();
  const plain = show({ tracker: relativeTracker('Bins', 7), tagIds: ['quick'] }).card;
  expect(plain).not.toHaveAttribute('data-color');
  expect(plain).toHaveClass('bg-card');
});

it('leaves effort out when a tracker has none, and says when an earlier date was missed', () => {
  const tracker = monthlyTracker('Rent', [1], '2026-10-01');
  const { card } = show({
    tracker,
    state: trackerState(tracker, [completion(tracker.id, '2026-10-01', '2026-10-01')], TODAY),
    tagIds: [],
  });
  expect(within(card).queryByRole('list', { name: 'Effort' })).toBeNull();
  expect(card).toHaveTextContent('2d overdue');
  expect(within(card).getByText('Missed Nov 1')).toBeInTheDocument();
});

it('bounces in one tap, and opens from its name or the card, with no menu of its own', () => {
  const { card, tracker, onBounce, onOpen } = show();
  fireEvent.click(within(card).getByRole('button', { name: 'Bounce Bed sheets' }));
  expect(onBounce).toHaveBeenCalledWith(tracker);
  expect(onOpen).not.toHaveBeenCalled();

  fireEvent.click(within(card).getByRole('button', { name: 'Bed sheets' }));
  expect(onOpen).toHaveBeenCalledTimes(1);
  fireEvent.click(within(card).getByText('3d overdue'));
  expect(onOpen).toHaveBeenCalledTimes(2);
  expect(onOpen).toHaveBeenLastCalledWith(tracker.id);
  // A tag shows its path rather than opening the card.
  fireEvent.click(within(card).getByRole('button', { name: 'Home / Kitchen' }));
  expect(onOpen).toHaveBeenCalledTimes(2);
  // The rest of what can be done with it is in its detail.
  expect(within(card).queryByRole('button', { name: /^More for/ })).toBeNull();
});

it('selects from its checkbox, a modified click or a long-press, and opens otherwise', () => {
  const onSelect = vi.fn();
  const { card, onOpen, tracker } = show({ onSelect });
  fireEvent.click(within(card).getByRole('button', { name: 'Select Bed sheets' }));
  expect(onSelect).toHaveBeenLastCalledWith(tracker.id, false);
  fireEvent.click(card, { shiftKey: true });
  expect(onSelect).toHaveBeenLastCalledWith(tracker.id, true);
  fireEvent.click(card, { metaKey: true });
  expect(onSelect).toHaveBeenLastCalledWith(tracker.id, false);
  fireEvent.contextMenu(card);
  expect(onSelect).toHaveBeenCalledTimes(4);
  expect(onOpen).not.toHaveBeenCalled();
  fireEvent.click(card);
  expect(onOpen).toHaveBeenCalledWith(tracker.id);
});

it('while selecting, a tap selects, and Bounce steps aside', () => {
  const onSelect = vi.fn();
  const { card, onOpen, tracker } = show({ onSelect, selecting: true, selected: true });
  expect(card).toHaveAttribute('data-selected');
  expect(within(card).queryByRole('button', { name: 'Select Bed sheets' })).toBeNull();
  const name = within(card).getByRole('button', { name: 'Bed sheets' });
  expect(name).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(name);
  expect(onSelect).toHaveBeenCalledWith(tracker.id, false);
  expect(onOpen).not.toHaveBeenCalled();
  expect(within(card).getByRole('button', { name: 'Bounce Bed sheets' })).toHaveClass('invisible');
});

it('cannot be selected without onSelect', () => {
  const { card } = show();
  expect(within(card).queryByRole('button', { name: 'Select Bed sheets' })).toBeNull();
  expect(within(card).getByRole('button', { name: 'Bed sheets' })).not.toHaveAttribute(
    'aria-pressed',
  );
});
