import { type Tracker, trackerState } from '@bounce/shared';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { HOLD_MS } from '@/lib/longPress';
import { emphasisOf } from '@/lib/pulse';
import { completion, monthlyTracker, relativeTracker, usageTracker, use } from '@/test/trackers';
import { PulseCard, type PulseSection } from './PulseCard';

const TODAY = '2026-12-03';

function show(
  tracker: Tracker,
  done: string[],
  section: PulseSection = 'needsBounce',
  extra: Partial<Parameters<typeof PulseCard>[0]> = {},
) {
  const state = trackerState(
    tracker,
    done.map((on) => completion(tracker.id, on, on)),
    TODAY,
  );
  const onBounce = vi.fn();
  render(
    <PulseCard
      card={{ tracker, state, emphasis: emphasisOf(tracker, state) }}
      section={section}
      today={TODAY}
      onBounce={onBounce}
      {...extra}
    />,
  );
  return { onBounce, card: screen.getByRole('article', { name: tracker.name }) };
}

it('leads with the name and a plain status, with dates, and bounces in one tap', () => {
  const sheets = relativeTracker('Bed sheets', 14);
  const { card, onBounce } = show(sheets, ['2026-11-16']);
  expect(card).toHaveTextContent('Bed sheets');
  expect(card).toHaveTextContent('3d overdue');
  expect(card).toHaveTextContent('3 days after due');
  expect(card).toHaveTextContent('17d / 14d · Last Nov 16');
  expect(card).toHaveTextContent('Repeats from each completion.');
  // Nothing that reads as a score or a badge.
  expect(card).not.toHaveTextContent('%');
  fireEvent.click(screen.getByRole('button', { name: 'Bounce Bed sheets' }));
  expect(onBounce).toHaveBeenCalledWith(sheets);
});

it('counts a usage counter in uses, with +1 beside Bounce', () => {
  const razor = usageTracker('Razor blade', 5);
  const rows = [
    completion(razor.id, '2026-11-28'),
    ...[1, 2, 3, 4].map(() => use(razor.id, TODAY)),
  ];
  const state = trackerState(razor, rows, TODAY);
  const onBounce = vi.fn();
  const onUse = vi.fn();
  render(
    <PulseCard
      card={{ tracker: razor, state, emphasis: emphasisOf(razor, state) }}
      section="comingUp"
      today={TODAY}
      onBounce={onBounce}
      onUse={onUse}
    />,
  );
  const card = screen.getByRole('article', { name: 'Razor blade' });
  expect(card).toHaveTextContent('1 use left');
  expect(card).toHaveTextContent('4 / 5 uses · Since Nov 28');
  expect(card).toHaveTextContent('Counted in uses.');
  fireEvent.click(screen.getByRole('button', { name: 'Log a use of Razor blade' }));
  expect(onUse).toHaveBeenCalledWith(razor);
  expect(onBounce).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Bounce Razor blade' }));
  expect(onBounce).toHaveBeenCalledWith(razor);
});

it('offers +1 only on a usage counter', () => {
  const onUse = vi.fn();
  show(relativeTracker('Bed sheets', 14), ['2026-11-16'], 'needsBounce', { onUse });
  expect(screen.queryByRole('button', { name: /^Log a use/ })).toBeNull();
});

it('stands out when severe, and stays calm otherwise', () => {
  const trash = relativeTracker('Trash', 3, { priority: 'high', escalation: 'steep' });
  expect(show(trash, ['2026-11-24']).card).toHaveAttribute('data-emphasis', 'severe');
  const windows = relativeTracker('Windows', 30, { priority: 'low', escalation: 'gentle' });
  expect(show(windows, ['2026-10-31']).card).toHaveAttribute('data-emphasis', 'calm');
});

it('marks a calendar tracker and keeps its miss on a quiet line', () => {
  const rent = monthlyTracker('Rent', [1], '2026-10-01');
  const { card } = show(rent, ['2026-10-01']);
  expect(card).toHaveTextContent('On calendar dates.');
  expect(card).toHaveTextContent('Monthly on the 1st · Due Dec 1');
  expect(card).toHaveTextContent('Missed Nov 1');
});

it('shows a pending one-off reminder quietly', () => {
  const { card } = show(relativeTracker('Plants', 7), ['2026-11-30'], 'fresh', {
    reminder: 'Reminder Sat 5:00 PM',
  });
  expect(card).toHaveTextContent('Reminder Sat 5:00 PM');
});

it('shows the due-line meter at full width, dashed while nothing was logged', () => {
  const { card } = show(relativeTracker('Water filter', 60), []);
  expect(card).toHaveTextContent('Not logged yet');
  const meter = screen.getByRole('img', { name: 'Meter: nothing logged yet' });
  expect(card).toContainElement(meter);
  expect(meter.querySelector('[data-meter-track="dashed"]')).toBeInTheDocument();
});

it('draws an overdue card’s meter past its due line, its tone set by the card’s priority', () => {
  const trash = relativeTracker('Trash', 3, { priority: 'high', escalation: 'steep' });
  const { card } = show(trash, ['2026-11-24']);
  const meter = card.querySelector('[data-meter]');
  expect(meter).toHaveAttribute('data-status', 'overdue');
  expect(meter?.querySelector('[data-meter-severity]')).toHaveAttribute('data-tone', 'severe');
  expect(card).not.toHaveTextContent(/priority|urgent/i);
});

it('opens the tracker from its name only when something can open it', () => {
  const sheets = relativeTracker('Bed sheets', 14);
  const { card } = show(sheets, ['2026-11-16']);
  expect(screen.queryByRole('button', { name: 'Bed sheets' })).not.toBeInTheDocument();
  expect(card).not.toHaveClass('cursor-pointer');
  const onSelectTracker = vi.fn();
  const vacuum = relativeTracker('Vacuum', 7);
  show(vacuum, [TODAY], 'fresh', { onSelectTracker });
  fireEvent.click(screen.getByRole('button', { name: 'Vacuum' }));
  expect(onSelectTracker).toHaveBeenCalledExactlyOnceWith(vacuum.id);
});

it('opens from a tap anywhere on the card but its own controls', () => {
  const onSelectTracker = vi.fn();
  const sheets = relativeTracker('Bed sheets', 14);
  const { card, onBounce } = show(sheets, ['2026-11-16'], 'needsBounce', { onSelectTracker });
  fireEvent.click(screen.getByText('17d / 14d · Last Nov 16'));
  expect(onSelectTracker).toHaveBeenCalledExactlyOnceWith(sheets.id);
  fireEvent.click(card.querySelector('[data-meter]')!);
  expect(onSelectTracker).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole('button', { name: 'Bounce Bed sheets' }));
  expect(onBounce).toHaveBeenCalledOnce();
  expect(onSelectTracker).toHaveBeenCalledTimes(2);
});

it('keeps its dates, a miss and a reminder on one line under its name, above the meter', () => {
  const rent = monthlyTracker('Rent', [1], '2026-10-01');
  const { card } = show(rent, ['2026-10-01'], 'needsBounce', {
    reminder: 'Reminder Sat 5:00 PM',
  });
  const line = screen.getByText('Monthly on the 1st · Due Dec 1').closest('p')!;
  expect(line).toHaveTextContent(/overdue.*Due Dec 1.*Missed Nov 1.*Reminder Sat 5:00 PM$/);
  const meter = card.querySelector('[data-meter]')!;
  expect(line.compareDocumentPosition(meter) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  // The name has the card's whole width: no button shares its row.
  const name = screen.getByRole('heading', { level: 3, name: 'Rent' });
  expect(within(name.parentElement!).queryAllByRole('button')).toEqual([]);
});

it('ends with its effort and Bounce at the bottom right, less round than a pill', () => {
  const sheets = relativeTracker('Bed sheets', 14, { durationMinutes: 20, energy: 'low' });
  const { card } = show(sheets, ['2026-11-16']);
  const bounce = screen.getByRole('button', { name: 'Bounce Bed sheets' });
  const meter = card.querySelector('[data-meter]')!;
  expect(meter.compareDocumentPosition(bounce) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(bounce.parentElement?.lastElementChild).toBe(bounce);
  expect(bounce.parentElement).toHaveClass('ml-auto');
  expect(bounce).toHaveClass('rounded-lg', 'h-11');
  expect(bounce).not.toHaveClass('rounded-full');
  const effort = within(card).getByRole('list', { name: 'Effort' });
  expect(within(effort).getByText('Takes 20 min')).toHaveClass('sr-only');
  expect(within(effort).getByText('Low energy')).toHaveClass('sr-only');
  // Its effort first, then its buttons, which wrap as one when both do not fit.
  expect(effort.nextElementSibling).toBe(bounce.parentElement);
  expect(effort.parentElement).toHaveClass('flex-wrap');
  // Pulse is about what needs attention, so it leaves out the catalog's tags.
  expect(within(card).queryByRole('button', { name: /Kitchen/ })).toBeNull();
});

it('leaves effort out when a tracker has none', () => {
  show(relativeTracker('Bins', 7), ['2026-11-30']);
  expect(screen.queryByRole('list', { name: 'Effort' })).toBeNull();
});

it('logs a past date on a long-press, but not on a slide, a scroll or a held Bounce', () => {
  vi.useFakeTimers();
  try {
    const onLogPast = vi.fn();
    const sheets = relativeTracker('Bed sheets', 14);
    const { card, onBounce } = show(sheets, ['2026-11-16'], 'needsBounce', { onLogPast });
    const press = (target: Element, moveBy = 0) => {
      fireEvent.pointerDown(target, { button: 0, pointerId: 1, clientX: 10, clientY: 10 });
      if (moveBy)
        fireEvent.pointerMove(target, { pointerId: 1, clientX: 10, clientY: 10 + moveBy });
      act(() => vi.advanceTimersByTime(HOLD_MS + 10));
      fireEvent.pointerUp(target, { pointerId: 1, clientX: 10, clientY: 10 + moveBy });
    };

    press(card, 40);
    expect(onLogPast).not.toHaveBeenCalled();

    fireEvent.pointerDown(card, { button: 0, pointerId: 1, clientX: 10, clientY: 10 });
    fireEvent.pointerCancel(card, { pointerId: 1 });
    act(() => vi.advanceTimersByTime(HOLD_MS + 10));
    expect(onLogPast).not.toHaveBeenCalled();

    const bounce = screen.getByRole('button', { name: 'Bounce Bed sheets' });
    press(bounce);
    expect(onLogPast).not.toHaveBeenCalled();

    press(card, 3);
    expect(onLogPast).toHaveBeenCalledWith(sheets);
    // The click that ends the hold does nothing.
    fireEvent.click(bounce);
    expect(onBounce).not.toHaveBeenCalled();

    fireEvent.contextMenu(card);
    expect(onLogPast).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});

it('offers Log past date only when something can log it', () => {
  show(relativeTracker('Bed sheets', 14), ['2026-11-16']);
  expect(
    screen.queryByRole('button', { name: 'Log past date for Bed sheets' }),
  ).not.toBeInTheDocument();
});

it('logs a past date from its button, which only a mouse or keyboard has', () => {
  const onLogPast = vi.fn();
  const onSelectTracker = vi.fn();
  const sheets = relativeTracker('Bed sheets', 14);
  show(sheets, ['2026-11-16'], 'needsBounce', { onLogPast, onSelectTracker });
  const button = screen.getByRole('button', { name: 'Log past date for Bed sheets' });
  expect(button).toHaveClass(
    'pointer-coarse:hidden',
    'opacity-0',
    'group-focus-within/card:opacity-100',
  );
  fireEvent.click(button);
  expect(onLogPast).toHaveBeenCalledWith(sheets);
  // The tap is the button's own: it does not open the tracker as well.
  expect(onSelectTracker).not.toHaveBeenCalled();
});

it('stays marked while its tracker is open beside the page', () => {
  const { card } = show(relativeTracker('Bed sheets', 14), ['2026-11-16'], 'needsBounce', {
    open: true,
  });
  expect(card).toHaveAttribute('data-open', 'true');
  expect(card).toHaveClass('ring-brand');
});

it('wears its primary tag’s color in every section, fullest in Needs Bounce', () => {
  const sheets = relativeTracker('Bed sheets', 14);
  const { card } = show(sheets, ['2026-11-16'], 'needsBounce', { color: 'teal' });
  expect(card).toHaveAttribute('data-color', 'teal');
  expect(card).toHaveClass('bg-tint', 'tint-ink');
  expect(card).not.toHaveClass('bg-card');
  cleanup();

  const coming = show(relativeTracker('Fridge', 30), ['2026-11-06'], 'comingUp', { color: 'teal' });
  expect(coming.card).toHaveClass('bg-tint/70');
  expect(screen.getByRole('button', { name: 'Bounce Fridge' })).toHaveClass('bg-foreground/[0.07]');
  cleanup();

  const fresh = show(relativeTracker('Vacuum', 7), ['2026-12-01'], 'fresh', { color: 'teal' });
  expect(fresh.card).toHaveClass('bg-tint/40', 'border-tint');
});

it('keeps the neutral card without a color', () => {
  const { card } = show(relativeTracker('Bed sheets', 14), ['2026-11-16']);
  expect(card).not.toHaveAttribute('data-color');
  expect(card).toHaveClass('bg-card');
  expect(card).not.toHaveClass('tint-ink');
});

it('shows severity on a colored card by its edge, keeping the tag’s color', () => {
  const trash = relativeTracker('Trash', 3, { priority: 'high', escalation: 'steep' });
  const { card } = show(trash, ['2026-11-24'], 'needsBounce', { color: 'red' });
  expect(card).toHaveAttribute('data-emphasis', 'severe');
  expect(card).toHaveClass('bg-tint', 'border-attention/80', 'ring-attention/50');
  expect(card.querySelector('.text-attention')).toHaveTextContent('overdue');
});
