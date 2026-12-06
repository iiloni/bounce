import type { Reminder } from '@bounce/shared';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PushState } from '@/lib/push';
import { dueReminder, relativeTracker } from '@/test/trackers';

const mocks = vi.hoisted(() => ({
  reminders: [] as Reminder[],
  push: 'on' as PushState | null,
  enablePush: vi.fn(),
  restoreReminder: vi.fn(),
}));
vi.mock('@/lib/collections', () => ({ useHome: () => ({ home: { timeZone: 'UTC' } }) }));
vi.mock('@/lib/reminders', () => ({
  useTrackerReminders: () => ({ reminders: mocks.reminders, isLoading: false }),
  restoreReminder: mocks.restoreReminder,
}));
vi.mock('@/lib/push', () => ({ usePushState: () => mocks.push, enablePush: mocks.enablePush }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));
// The sheet's own tests cover it; here it says what it was asked for, and removes on request.
vi.mock('@/components/ReminderPanel/ReminderPanel', () => ({
  ReminderSheet: ({
    request,
    reminders,
    onRemoved,
    onClose,
  }: {
    request: { kind: string; reminderId?: string } | null;
    reminders: Reminder[];
    onRemoved: (reminder: Reminder) => void;
    onClose: () => void;
  }) =>
    request && (
      <div role="dialog" aria-label={request.kind}>
        <button
          type="button"
          onClick={() => {
            const removed = reminders.find(({ id }) => id === request.reminderId);
            if (removed) onRemoved(removed);
            onClose();
          }}
        >
          Remove reminder
        </button>
      </div>
    ),
}));

import { TrackerReminders } from './TrackerReminders';

const sheets = relativeTracker('Bed sheets', 14);

function show() {
  return render(<TrackerReminders tracker={sheets} completions={[]} dueOn={null} />);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.reminders = [];
  mocks.push = 'on';
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-03T10:00:00.000Z'));
});
afterEach(() => vi.useRealTimers());

it('has none until the user sets one', () => {
  show();
  expect(screen.queryByRole('region', { name: 'Reminders' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Add reminder' }));
  expect(screen.getByRole('dialog', { name: 'new' })).toBeInTheDocument();
});

it('lists the tracker’s reminders, each opening its own', () => {
  const due = dueReminder(sheets.id, { daysBefore: 1, time: '08:00' });
  mocks.reminders = [due];
  show();
  const section = screen.getByRole('region', { name: 'Reminders' });
  fireEvent.click(screen.getByRole('button', { name: /^Reminder: 1 day before/ }));
  expect(screen.getByRole('dialog', { name: 'edit' })).toBeInTheDocument();
  expect(section).toBeInTheDocument();
  // Notifications are on here: nothing more to say.
  expect(screen.queryByText(/Notifications are/)).toBeNull();
});

it('offers a removed reminder back', () => {
  const due = dueReminder(sheets.id, { daysBefore: 1, time: '08:00' });
  mocks.reminders = [due];
  const { rerender } = show();
  fireEvent.click(screen.getByRole('button', { name: /^Reminder: 1 day before/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Remove reminder' }));
  mocks.reminders = [];
  rerender(<TrackerReminders tracker={sheets} completions={[]} dueOn={null} />);
  expect(screen.getByText('Reminder removed.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  expect(mocks.restoreReminder).toHaveBeenCalledWith(due);
  expect(screen.queryByText('Reminder removed.')).toBeNull();
});

it('says quietly when this device will not ring, and turns notifications on from there', async () => {
  mocks.reminders = [dueReminder(sheets.id, { daysBefore: 1, time: '08:00' })];
  mocks.push = 'off';
  const { rerender } = show();
  expect(screen.getByText('Notifications are off on this device.')).toBeInTheDocument();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Turn on' })));
  expect(mocks.enablePush).toHaveBeenCalled();

  mocks.push = 'blocked';
  rerender(<TrackerReminders tracker={sheets} completions={[]} dueOn={null} />);
  expect(screen.getByText(/Notifications are blocked here/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Turn on' })).toBeNull();

  mocks.push = 'unsupported';
  rerender(<TrackerReminders tracker={sheets} completions={[]} dueOn={null} />);
  expect(screen.getByText(/Reminders ring where you turned them on/)).toBeInTheDocument();
});
