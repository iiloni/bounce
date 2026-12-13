import type { Reminder } from '@bounce/shared';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLOCK_KEY } from '@/lib/clock';
import {
  completion,
  dueReminder,
  onceReminder,
  relativeTracker,
  unscheduledTracker,
} from '@/test/trackers';

const mocks = vi.hoisted(() => ({
  addDueReminder: vi.fn(),
  addOnceReminder: vi.fn(),
  editDueReminder: vi.fn(),
  moveOnceReminder: vi.fn(),
  removeReminder: vi.fn(),
  snoozeReminder: vi.fn(),
  ask: vi.fn(),
  settings: {
    showHomeFreshness: true,
    sound: true,
    snoozeMinutes: 30,
    reminderTimes: null as null | { morning: string; afternoon: string; evening: string },
  },
}));
vi.mock('@/lib/reminders', () => ({
  addDueReminder: mocks.addDueReminder,
  addOnceReminder: mocks.addOnceReminder,
  editDueReminder: mocks.editDueReminder,
  moveOnceReminder: mocks.moveOnceReminder,
  removeReminder: mocks.removeReminder,
  snoozeReminder: mocks.snoozeReminder,
}));
vi.mock('@/lib/push', () => ({ askForPushOnReminder: mocks.ask }));
vi.mock('@/lib/userSettings', () => ({
  useUserSettings: () => ({ ...mocks.settings, isLoading: false }),
  snoozeMinutesOf: (minutes: number) => minutes,
}));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));

import { ReminderPanel } from './ReminderPanel';

const TODAY = '2026-12-03';
const sheets = relativeTracker('Bed sheets', 14);
// Due Dec 9.
const completions = [completion(sheets.id, '2026-11-25')];

function panel(reminder: Reminder | null = null, now = new Date(`${TODAY}T10:00:00.000Z`)) {
  const onDone = vi.fn();
  const onRemoved = vi.fn();
  render(
    <ReminderPanel
      tracker={sheets}
      completions={completions}
      zone="UTC"
      today={TODAY}
      now={now}
      reminder={reminder}
      onDone={onDone}
      onRemoved={onRemoved}
    />,
  );
  return { onDone, onRemoved };
}

const status = () => screen.getByRole('status');
const choose = (name: string | RegExp) => fireEvent.click(screen.getByRole('radio', { name }));
const submit = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.setItem(CLOCK_KEY, JSON.stringify('12'));
  mocks.settings.reminderTimes = null;
  mocks.settings.snoozeMinutes = 30;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${TODAY}T10:00:00.000Z`));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('a new reminder', () => {
  it('rings before the due date, and asks for notifications as it is set', () => {
    const { onDone } = panel();
    expect(screen.getByRole('radio', { name: 'Before it’s due' })).toBeChecked();
    expect(status()).toHaveTextContent('Rings Wed 8:00 AM');
    choose('Day before');
    choose(/^Evening/);
    expect(status()).toHaveTextContent('Rings Tue 6:00 PM');
    fireEvent.click(screen.getByRole('switch', { name: 'Every day until done' }));
    submit('Set reminder');
    expect(mocks.ask).toHaveBeenCalledOnce();
    expect(mocks.addDueReminder).toHaveBeenCalledWith(sheets.id, {
      daysBefore: 1,
      time: '18:00',
      repeatDaily: true,
    });
    expect(onDone).toHaveBeenCalled();
  });

  it('counts any number of days before on the stepper', () => {
    panel();
    choose('Custom days before');
    expect(screen.getByRole('status', { name: 'Days before' })).toHaveTextContent(
      'On the due date',
    );
    for (let tap = 0; tap < 3; tap += 1) {
      fireEvent.click(screen.getByRole('button', { name: 'Days before: more' }));
    }
    expect(screen.getByRole('status', { name: 'Days before' })).toHaveTextContent('3 days before');
    submit('Set reminder');
    expect(mocks.addDueReminder).toHaveBeenCalledWith(sheets.id, {
      daysBefore: 3,
      time: '08:00',
      repeatDaily: false,
    });
  });

  it('rings just once at the user’s quick times, starting at the next one ahead', () => {
    mocks.settings.reminderTimes = { morning: '07:00', afternoon: '12:30', evening: '17:00' };
    panel();
    choose('Just once');
    expect(screen.getByRole('radio', { name: 'Today' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Afternoon, 12:30 PM' })).toBeChecked();
    choose('Tomorrow');
    choose('Evening, 5:00 PM');
    expect(status()).toHaveTextContent('Rings Tomorrow 5:00 PM');
    submit('Set reminder');
    expect(mocks.addOnceReminder).toHaveBeenCalledWith(sheets.id, '2026-12-04T17:00', 'UTC');
  });

  it('takes any time on the dial', () => {
    const { container } = render(
      <ReminderPanel
        tracker={sheets}
        completions={completions}
        zone="UTC"
        today={TODAY}
        now={new Date(`${TODAY}T10:00:00.000Z`)}
        reminder={null}
        onDone={vi.fn()}
      />,
    );
    choose('Just once');
    choose('Custom time');
    fireEvent.click(container.querySelector('[data-hour="21"]') as HTMLElement);
    fireEvent.click(container.querySelector('[data-minute="45"]') as HTMLElement);
    expect(status()).toHaveTextContent('Rings Today 9:45 PM');
    submit('Set reminder');
    expect(mocks.addOnceReminder).toHaveBeenCalledWith(sheets.id, '2026-12-03T21:45', 'UTC');
  });

  it('will not set one for a time that has passed', () => {
    panel(null, new Date(`${TODAY}T15:00:00.000Z`));
    choose('Just once');
    // After the afternoon, a new one starts at the evening.
    expect(screen.getByRole('radio', { name: /^Evening/ })).toBeChecked();
    choose(/^Morning/);
    expect(status()).toHaveTextContent('That time has passed');
    expect(screen.getByRole('button', { name: 'Set reminder' })).toBeDisabled();
    expect(mocks.ask).not.toHaveBeenCalled();
  });
});

describe('a reminder already set', () => {
  it('changes only the fields that changed, without asking for notifications again', () => {
    const due = dueReminder(sheets.id, { daysBefore: 2, time: '08:00' });
    const { onDone } = panel(due);
    // Its kind is fixed.
    expect(screen.queryByRole('radio', { name: 'Just once' })).toBeNull();
    expect(screen.getByRole('radio', { name: 'Custom days before' })).toBeChecked();
    choose(/^Afternoon/);
    submit('Save');
    expect(mocks.editDueReminder).toHaveBeenCalledWith(due.id, { time: '13:00' });
    expect(mocks.ask).not.toHaveBeenCalled();
    expect(onDone).toHaveBeenCalled();
  });

  it('closes without a write when nothing changed', () => {
    const { onDone } = panel(dueReminder(sheets.id, { daysBefore: 0, time: '08:00' }));
    submit('Save');
    expect(mocks.editDueReminder).not.toHaveBeenCalled();
    expect(onDone).toHaveBeenCalled();
  });

  it('moves a one-off to another day', () => {
    const once = onceReminder(sheets.id, '2026-12-05T17:00', TODAY);
    panel(once);
    expect(screen.getByRole('radio', { name: 'Custom day' })).toBeChecked();
    expect(status()).toHaveTextContent('Rings Sat 5:00 PM');
    choose('Tomorrow');
    submit('Save');
    expect(mocks.moveOnceReminder).toHaveBeenCalledWith(once.id, '2026-12-04T17:00', 'UTC');
  });

  it('is removed, for the detail to offer Undo', () => {
    const once = onceReminder(sheets.id, '2026-12-05T17:00', TODAY);
    const { onRemoved, onDone } = panel(once);
    submit('Remove reminder');
    expect(mocks.removeReminder).toHaveBeenCalledWith(once.id);
    expect(onRemoved).toHaveBeenCalledWith(once);
    expect(onDone).toHaveBeenCalled();
  });

  it('snoozes one that has just rung, for the user’s snooze length', () => {
    mocks.settings.snoozeMinutes = 15;
    const due = dueReminder(
      sheets.id,
      { daysBefore: 0, time: '08:00', repeatDaily: true },
      { firedAt: `${TODAY}T08:00:00.000Z` },
    );
    panel(due);
    submit('Snooze 15 min');
    expect(mocks.snoozeReminder).toHaveBeenCalledWith(
      due.id,
      new Date(`${TODAY}T10:15:00.000Z`),
      '2026-12-09',
    );
  });

  it('says how long it is snoozed for, and offers no second snooze', () => {
    const once = {
      ...onceReminder(sheets.id, '2026-12-03T09:00', TODAY),
      firedAt: `${TODAY}T09:00:00.000Z`,
      snoozedUntil: `${TODAY}T10:30:00.000Z`,
    };
    panel(once);
    expect(status()).toHaveTextContent('Snoozed until Today 10:30 AM');
    expect(screen.queryByRole('button', { name: /^Snooze/ })).toBeNull();
  });

  it('offers no snooze for one that has not rung', () => {
    panel(dueReminder(sheets.id, { daysBefore: 0, time: '08:00' }));
    expect(screen.queryByRole('button', { name: /^Snooze/ })).toBeNull();
  });
});

describe('a tracker with no schedule', () => {
  const sponge = unscheduledTracker('Dish sponge');
  function spongePanel(reminder: Reminder | null, logged = true) {
    const onRemoved = vi.fn();
    render(
      <ReminderPanel
        tracker={sponge}
        completions={logged ? [completion(sponge.id, '2026-11-25')] : []}
        zone="UTC"
        today={TODAY}
        now={new Date(`${TODAY}T10:00:00.000Z`)}
        reminder={reminder}
        onDone={vi.fn()}
        onRemoved={onRemoved}
      />,
    );
    return { onRemoved };
  }

  it('is only reminded once, with no due date to ring before', () => {
    spongePanel(null);
    expect(screen.queryByRole('radio', { name: 'Before it’s due' })).toBeNull();
    expect(screen.queryByRole('radio', { name: 'Just once' })).toBeNull();
    expect(screen.getByRole('radio', { name: 'Today' })).toBeChecked();
    choose('Tomorrow');
    expect(status()).toHaveTextContent(/^Rings Tomorrow/);
    submit('Set reminder');
    expect(mocks.addOnceReminder).toHaveBeenCalledWith(
      sponge.id,
      expect.stringMatching(/^2026-12-04T/),
      'UTC',
    );
    expect(mocks.addDueReminder).not.toHaveBeenCalled();
  });

  it('pauses a reminder before its due date, left from a schedule it had, which can go', () => {
    const { onRemoved } = spongePanel(dueReminder(sponge.id, { daysBefore: 1, time: '08:00' }));
    expect(status()).toHaveTextContent('Paused while it has no schedule');
    expect(screen.queryByRole('button', { name: /^Snooze/ })).toBeNull();
    submit('Remove reminder');
    expect(mocks.removeReminder).toHaveBeenCalled();
    expect(onRemoved).toHaveBeenCalled();
  });

  it('says a snoozed one is paused, not snoozed', () => {
    spongePanel({
      ...dueReminder(sponge.id, { daysBefore: 0, time: '08:00' }),
      firedAt: `${TODAY}T08:00:00.000Z`,
      snoozedUntil: `${TODAY}T10:30:00.000Z`,
    });
    expect(status()).toHaveTextContent('Paused while it has no schedule');
  });

  it('turns a new reminder into a one-off when the schedule goes while it is open', () => {
    const props = {
      completions,
      zone: 'UTC',
      today: TODAY,
      now: new Date(`${TODAY}T10:00:00.000Z`),
      reminder: null,
      onDone: vi.fn(),
    };
    const { rerender } = render(<ReminderPanel tracker={sheets} {...props} />);
    expect(screen.getByRole('radio', { name: 'Before it’s due' })).toBeChecked();
    rerender(
      <ReminderPanel tracker={{ ...sheets, scheduleType: 'none', schedule: {} }} {...props} />,
    );
    expect(screen.queryByRole('radio', { name: 'Before it’s due' })).toBeNull();
    expect(screen.getByRole('radio', { name: 'Today' })).toBeChecked();
    submit('Set reminder');
    expect(mocks.addOnceReminder).toHaveBeenCalled();
    expect(mocks.addDueReminder).not.toHaveBeenCalled();
  });
});

it('rings a one-off set just after a Bounce in the same minute', () => {
  // The minute the panel was handed, and a completion made since.
  const minute = new Date(`${TODAY}T10:00:00.000Z`);
  vi.setSystemTime(new Date(`${TODAY}T10:00:40.000Z`));
  const sponge = unscheduledTracker('Dish sponge');
  render(
    <ReminderPanel
      tracker={sponge}
      completions={[completion(sponge.id, TODAY, null, { createdAt: `${TODAY}T10:00:20.000Z` })]}
      zone="UTC"
      today={TODAY}
      now={minute}
      reminder={null}
      onDone={vi.fn()}
    />,
  );
  choose('Tomorrow');
  expect(status()).toHaveTextContent(/^Rings Tomorrow/);
});
