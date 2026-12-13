import type { Reminder } from '@bounce/shared';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PushState } from '@/lib/push';
import { dueReminder, relativeTracker } from '@/test/trackers';

const mocks = vi.hoisted(() => ({
  reminders: [] as Reminder[],
  push: 'on' as PushState | null,
  enablePush: vi.fn(),
  restoreReminder: vi.fn(),
  toast: vi.fn(),
}));
vi.mock('@/lib/collections', () => ({ useHome: () => ({ home: { timeZone: 'UTC' } }) }));
vi.mock('@/lib/reminders', () => ({
  useTrackerReminders: () => ({ reminders: mocks.reminders, isLoading: false }),
  restoreReminder: mocks.restoreReminder,
}));
vi.mock('@/lib/push', () => ({ usePushState: () => mocks.push, enablePush: mocks.enablePush }));
vi.mock('sonner', () => ({ toast: Object.assign(mocks.toast, { error: vi.fn() }) }));
// The panel's own tests cover it; here it says which reminder it holds, and removes on request.
vi.mock('@/components/ReminderPanel/ReminderPanel', () => ({
  ReminderPanel: ({
    reminder,
    onRemoved,
    onDone,
  }: {
    reminder: Reminder | null;
    onRemoved?: (reminder: Reminder) => void;
    onDone: () => void;
  }) => (
    <fieldset aria-label={reminder ? `Editing ${reminder.id}` : 'Setting a new one'}>
      <button type="button" onClick={onDone}>
        Set reminder
      </button>
      {reminder && (
        <button
          type="button"
          onClick={() => {
            onRemoved?.(reminder);
            onDone();
          }}
        >
          Remove reminder
        </button>
      )}
    </fieldset>
  ),
}));

import { RemindersPanel, TrackerReminders } from './TrackerReminders';

const sheets = relativeTracker('Bed sheets', 14);
const chip = /^Reminder: 1 day before/;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.reminders = [];
  mocks.push = 'on';
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-03T10:00:00.000Z'));
});
afterEach(() => vi.useRealTimers());

describe('TrackerReminders', () => {
  const onOpen = vi.fn();
  const show = () =>
    render(<TrackerReminders tracker={sheets} completions={[]} dueOn={null} onOpen={onOpen} />);

  it('shows nothing until the user sets one', () => {
    const { container } = show();
    expect(container).toBeEmptyDOMElement();
  });

  it('lists the tracker’s reminders, each opening its own', () => {
    const due = dueReminder(sheets.id, { daysBefore: 1, time: '08:00' });
    mocks.reminders = [due];
    show();
    expect(screen.getByRole('region', { name: 'Tracker reminders' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: chip }));
    expect(onOpen).toHaveBeenCalledWith(due.id);
    // Notifications are on here: nothing more to say.
    expect(screen.queryByText(/Notifications are/)).toBeNull();
  });

  it('says quietly when this device will not ring, and turns notifications on from there', async () => {
    mocks.reminders = [dueReminder(sheets.id, { daysBefore: 1, time: '08:00' })];
    mocks.push = 'off';
    const { rerender } = show();
    expect(screen.getByText('Notifications are off on this device.')).toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Turn on' })));
    expect(mocks.enablePush).toHaveBeenCalled();

    const again = () =>
      rerender(<TrackerReminders tracker={sheets} completions={[]} dueOn={null} onOpen={onOpen} />);
    mocks.push = 'blocked';
    again();
    expect(screen.getByText(/Notifications are blocked here/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Turn on' })).toBeNull();

    mocks.push = 'unsupported';
    again();
    expect(screen.getByText(/Reminders ring where you turned them on/)).toBeInTheDocument();

    mocks.push = 'on';
    again();
    expect(screen.queryByText(/Notifications|Reminders ring/)).toBeNull();
  });
});

describe('RemindersPanel', () => {
  const onRequest = vi.fn();
  const onDone = vi.fn();
  const panel = (request: Parameters<typeof RemindersPanel>[0]['request']) => (
    <RemindersPanel
      tracker={sheets}
      completions={[]}
      dueOn={null}
      request={request}
      onRequest={onRequest}
      onDone={onDone}
    />
  );

  it('opens straight on a new reminder while there are none', () => {
    render(panel(null));
    expect(screen.getByRole('heading', { name: 'New reminder' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Setting a new one' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Back to reminders' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Set reminder' }));
    expect(onDone).toHaveBeenCalledOnce();
  });

  it('lists the reminders to pick from, and adds another', () => {
    const due = dueReminder(sheets.id, { daysBefore: 1, time: '08:00' });
    mocks.reminders = [due];
    mocks.push = 'off';
    render(panel(null));
    expect(screen.getByRole('heading', { name: 'Reminders' })).toBeInTheDocument();
    expect(screen.getByText('Notifications are off on this device.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: chip }));
    expect(onRequest).toHaveBeenLastCalledWith({ kind: 'edit', reminderId: due.id });
    fireEvent.click(screen.getByRole('button', { name: 'Add reminder' }));
    expect(onRequest).toHaveBeenLastCalledWith({ kind: 'new' });
  });

  it('holds the reminder asked for, goes back to the list, and folds away when done', () => {
    const due = dueReminder(sheets.id, { daysBefore: 1, time: '08:00' });
    mocks.reminders = [due];
    const { rerender } = render(panel({ kind: 'edit', reminderId: due.id }));
    expect(screen.getByRole('heading', { name: 'Reminder' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: `Editing ${due.id}` })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back to reminders' }));
    expect(onRequest).toHaveBeenLastCalledWith(null);
    fireEvent.click(screen.getByRole('button', { name: 'Set reminder' }));
    expect(onDone).toHaveBeenCalledOnce();

    rerender(panel({ kind: 'new' }));
    expect(screen.getByRole('heading', { name: 'New reminder' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Setting a new one' })).toBeInTheDocument();

    rerender(panel({ kind: 'edit', reminderId: 'gone' }));
    expect(screen.getByText('This reminder is no longer set.')).toBeInTheDocument();
  });

  it('offers a removed reminder back', () => {
    const due = dueReminder(sheets.id, { daysBefore: 1, time: '08:00' });
    mocks.reminders = [due];
    render(panel({ kind: 'edit', reminderId: due.id }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove reminder' }));
    expect(onDone).toHaveBeenCalledOnce();
    const [message, { action }] = mocks.toast.mock.lastCall!;
    expect(message).toBe('Reminder removed.');
    expect(action.label).toBe('Undo');
    action.onClick();
    expect(mocks.restoreReminder).toHaveBeenCalledWith(due);
  });
});
