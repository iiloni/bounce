import { trackerState } from '@bounce/shared';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { completion, relativeTracker, usageTracker } from '@/test/trackers';
import { BounceButton, CardStatusLine, CardTitle, EffortChips, UseButton } from './TrackerCard';

const TODAY = '2026-12-03';

it('opens from the name’s button, or shows the name as plain text with nothing to open it', () => {
  const onActivate = vi.fn();
  const { rerender } = render(<CardTitle name="Bed sheets" onActivate={onActivate} />);
  fireEvent.click(screen.getByRole('button', { name: 'Bed sheets' }));
  expect(onActivate).toHaveBeenCalledOnce();
  rerender(<CardTitle name="Bed sheets" />);
  expect(screen.getByRole('heading', { level: 3 })).toHaveTextContent('Bed sheets');
  expect(screen.queryByRole('button')).toBeNull();
});

it('puts the bold status first on one line, then the dates and a pending reminder', () => {
  const sheets = relativeTracker('Bed sheets', 14);
  const state = trackerState(sheets, [completion(sheets.id, '2026-11-16')], TODAY);
  render(
    <CardStatusLine
      tracker={sheets}
      state={state}
      today={TODAY}
      reminder="Reminder Sat 5:00 PM"
      statusClassName="text-attention"
    />,
  );
  const line = screen.getByText('17d / 14d · Last Nov 16').closest('p')!;
  expect(line).toHaveTextContent(/^3d overdue.*17d \/ 14d · Last Nov 16.*Reminder Sat 5:00 PM$/);
  expect(within(line).getByText('3d overdue').parentElement).toHaveClass(
    'font-bold',
    'text-attention',
  );
});

it('shows duration and energy, and nothing without either', () => {
  const { rerender } = render(
    <EffortChips tracker={relativeTracker('Oven', 30, { durationMinutes: 45, energy: 'high' })} />,
  );
  const effort = screen.getByRole('list', { name: 'Effort' });
  expect(within(effort).getAllByRole('listitem')).toHaveLength(2);
  rerender(<EffortChips tracker={relativeTracker('Bins', 7)} />);
  expect(screen.queryByRole('list', { name: 'Effort' })).toBeNull();
});

it('bounces and counts a use in one tap, with buttons at least 44 px and not pills', () => {
  const razor = usageTracker('Razor blade', 5);
  const onBounce = vi.fn();
  const onUse = vi.fn();
  render(
    <>
      <UseButton tracker={razor} onUse={onUse} />
      <BounceButton tracker={razor} onBounce={onBounce} className="bg-primary" />
    </>,
  );
  const bounce = screen.getByRole('button', { name: 'Bounce Razor blade' });
  const use = screen.getByRole('button', { name: 'Log a use of Razor blade' });
  fireEvent.click(bounce);
  fireEvent.click(use);
  expect(onBounce).toHaveBeenCalledWith(razor);
  expect(onUse).toHaveBeenCalledWith(razor);
  for (const button of [bounce, use]) {
    expect(button).toHaveClass('h-11', 'min-w-11', 'rounded-lg');
  }
  expect(bounce).toHaveClass('bg-primary');
});
