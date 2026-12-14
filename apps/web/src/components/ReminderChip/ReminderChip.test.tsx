import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CLOCK_KEY } from '@/lib/clock';
import {
  completion,
  dueReminder,
  onceReminder,
  relativeTracker,
  unscheduledTracker,
} from '@/test/trackers';
import { ReminderChip } from './ReminderChip';

const TODAY = '2026-12-03';
const now = new Date(`${TODAY}T10:00:00.000Z`);
const sheets = relativeTracker('Bed sheets', 14);
// Due Dec 9.
const completions = [completion(sheets.id, '2026-11-25')];

function chip(reminder: Parameters<typeof ReminderChip>[0]['reminder'], dueOn: string | null) {
  const onOpen = vi.fn();
  render(
    <ReminderChip
      reminder={reminder}
      tracker={sheets}
      completions={completions}
      dueOn={dueOn}
      zone="UTC"
      today={TODAY}
      now={now}
      onOpen={onOpen}
    />,
  );
  return onOpen;
}

beforeEach(() => localStorage.setItem(CLOCK_KEY, JSON.stringify('12')));
afterEach(() => localStorage.clear());

it('says what a due reminder is set to and when it rings next, and opens it', () => {
  const onOpen = chip(
    dueReminder(sheets.id, { daysBefore: 2, time: '08:00', repeatDaily: true }),
    '2026-12-09',
  );
  const button = screen.getByRole('button', {
    name: 'Reminder: 2 days before, 8:00 AM, every day until done. Next Mon 8:00 AM',
  });
  fireEvent.click(button);
  expect(onOpen).toHaveBeenCalled();
});

it('says when a snooze rings', () => {
  chip(
    dueReminder(
      sheets.id,
      { daysBefore: 0, time: '08:00' },
      { snoozedUntil: `${TODAY}T10:30:00.000Z`, snoozedFor: '2026-12-09' },
    ),
    '2026-12-09',
  );
  expect(screen.getByText('Snoozed until Today 10:30 AM')).toBeInTheDocument();
});

it('waits for a due date when there is none', () => {
  const fresh = relativeTracker('Gutters', 90);
  render(
    <ReminderChip
      reminder={dueReminder(fresh.id, { daysBefore: 0, time: '08:00' })}
      tracker={fresh}
      completions={[]}
      dueOn={null}
      zone="UTC"
      today={TODAY}
      now={now}
      onOpen={vi.fn()}
    />,
  );
  expect(screen.getByText('Rings once it has a due date')).toBeInTheDocument();
});

it('strikes through a one-off with nothing left to ring for', () => {
  chip(
    { ...onceReminder(sheets.id, `${TODAY}T09:00`, TODAY), firedAt: `${TODAY}T09:00:00.000Z` },
    '2026-12-09',
  );
  expect(screen.getByRole('button', { name: /^Past reminder: Today 9:00 AM/ }));
  expect(screen.getByText('Today 9:00 AM')).toHaveClass('line-through');
  expect(screen.getByText('Rang Today 9:00 AM')).toBeInTheDocument();
});

it('says a pending one-off rings just once', () => {
  chip(onceReminder(sheets.id, '2026-12-05T17:00', TODAY), '2026-12-09');
  expect(
    screen.getByRole('button', { name: 'Reminder: Sat 5:00 PM. Just once' }),
  ).toBeInTheDocument();
});

it('marks a due reminder paused on a tracker with no schedule', () => {
  const sponge = unscheduledTracker('Dish sponge');
  render(
    <ReminderChip
      reminder={dueReminder(sponge.id, { daysBefore: 2, time: '08:00' })}
      tracker={sponge}
      completions={[completion(sponge.id, '2026-11-25')]}
      dueOn={null}
      zone="UTC"
      today={TODAY}
      now={now}
      onOpen={vi.fn()}
    />,
  );
  expect(
    screen.getByRole('button', {
      name: 'Paused reminder: 2 days before, 8:00 AM. Paused while it has no schedule',
    }),
  ).toBeInTheDocument();
});
