import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CLOCK_KEY } from '@/lib/clock';

const mocks = vi.hoisted(() => ({
  settings: {
    showHomeFreshness: true,
    sound: true,
    snoozeMinutes: 30,
    reminderTimes: null as null | { morning: string; afternoon: string; evening: string },
  },
  setSnoozeMinutes: vi.fn(),
  setReminderTimes: vi.fn(),
}));
vi.mock('@/lib/userSettings', () => ({
  useUserSettings: () => ({ ...mocks.settings, isLoading: false }),
  snoozeMinutesOf: (minutes: number) => minutes,
  setSnoozeMinutes: mocks.setSnoozeMinutes,
  setReminderTimes: mocks.setReminderTimes,
}));

import { ReminderSettings } from './ReminderSettings';

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.setItem(CLOCK_KEY, JSON.stringify('12'));
  mocks.settings.snoozeMinutes = 30;
  mocks.settings.reminderTimes = null;
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
});
afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

it('sets how long Snooze lasts', () => {
  render(<ReminderSettings />);
  expect(screen.getByRole('button', { name: '30 min' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', { name: '1 hr' }));
  expect(mocks.setSnoozeMinutes).toHaveBeenCalledWith(60);
});

it('shows the default quick times until the user sets their own', () => {
  render(<ReminderSettings />);
  expect(screen.getByRole('button', { name: 'Morning time: 8:00 AM' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Afternoon time: 1:00 PM' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Evening time: 6:00 PM' })).toBeInTheDocument();
});

it('sets a quick time on the dial, saved once', () => {
  mocks.settings.reminderTimes = { morning: '07:00', afternoon: '12:00', evening: '19:00' };
  render(<ReminderSettings />);
  fireEvent.click(screen.getByRole('button', { name: 'Evening time: 7:00 PM' }));
  const sheet = screen.getByRole('dialog', { name: 'Evening time' });
  fireEvent.click(sheet.querySelector('[data-hour="21"]') as HTMLElement);
  fireEvent.click(sheet.querySelector('[data-minute="30"]') as HTMLElement);
  expect(mocks.setReminderTimes).not.toHaveBeenCalled();
  fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }));
  expect(mocks.setReminderTimes).toHaveBeenCalledExactlyOnceWith({
    morning: '07:00',
    afternoon: '12:00',
    evening: '21:30',
  });
});

it('writes nothing when the time is saved as it was', () => {
  render(<ReminderSettings />);
  fireEvent.click(screen.getByRole('button', { name: 'Morning time: 8:00 AM' }));
  fireEvent.click(
    within(screen.getByRole('dialog', { name: 'Morning time' })).getByRole('button', {
      name: 'Save',
    }),
  );
  expect(mocks.setReminderTimes).not.toHaveBeenCalled();
});
