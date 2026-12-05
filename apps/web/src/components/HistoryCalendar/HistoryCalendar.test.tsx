import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { HistoryCalendar } from './HistoryCalendar';

const TODAY = '2026-12-03';
const counts = new Map([
  ['2026-12-01', 1],
  ['2026-11-12', 3],
]);

it('fills in the days with entries and picks one, keeping its own month', () => {
  const onSelectDay = vi.fn();
  render(<HistoryCalendar counts={counts} today={TODAY} onSelectDay={onSelectDay} />);
  expect(screen.getByText('December 2026')).toBeInTheDocument();
  const day = screen.getByRole('button', { name: 'Tuesday, December 1, 2026, done' });
  expect(day).not.toHaveAttribute('aria-pressed');
  fireEvent.click(day);
  expect(onSelectDay).toHaveBeenCalledWith('2026-12-01');
  expect(screen.getByRole('button', { name: 'Next month' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
  expect(screen.getByText('November 2026')).toBeInTheDocument();
});

it('toggles a picked day, describes each by its count and stops at the first month', () => {
  function Controlled() {
    const [selected, setSelected] = useState<string | null>(null);
    const [month, setMonth] = useState('2026-12-01');
    return (
      <HistoryCalendar
        counts={counts}
        today={TODAY}
        month={month}
        onMonthChange={setMonth}
        firstMonth="2026-11-01"
        selected={selected}
        describe={(count) => `${count} entries`}
        onSelectDay={(date) => setSelected((day) => (day === date ? null : date))}
      />
    );
  }
  render(<Controlled />);
  const day = screen.getByRole('button', { name: 'Tuesday, December 1, 2026, 1 entries' });
  expect(day).toHaveAttribute('aria-pressed', 'false');
  fireEvent.click(day);
  expect(day).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(day);
  expect(day).toHaveAttribute('aria-pressed', 'false');

  const previous = screen.getByRole('button', { name: 'Previous month' });
  fireEvent.click(previous);
  expect(screen.getByText('November 2026')).toBeInTheDocument();
  expect(
    screen.getByRole('button', { name: 'Thursday, November 12, 2026, 3 entries' }),
  ).toBeVisible();
  expect(previous).toBeDisabled();
});
