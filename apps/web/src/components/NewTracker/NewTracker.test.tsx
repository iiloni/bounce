import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { newTrackerOpen } from '@/lib/dockState';
import { isUpdateReloadBlocked } from '@/lib/useUpdateReloadBlocked';
import { NewTracker } from './NewTracker';

const mocks = vi.hoisted(() => ({ createTracker: vi.fn() }));
vi.mock('@/lib/trackers', () => mocks);
vi.mock('@/lib/collections', () => ({
  useHome: () => ({ home: { timeZone: 'UTC' }, isLoading: false }),
}));

beforeEach(() => {
  mocks.createTracker.mockClear();
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-30T12:00:00Z'));
});
afterEach(() => {
  act(() => newTrackerOpen.set(false));
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const tap = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

it('opens only when asked, on its name', () => {
  render(<NewTracker />);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  act(() => newTrackerOpen.set(true));
  expect(screen.getByRole('dialog', { name: 'New tracker' })).toBeInTheDocument();
  expect(screen.getByLabelText('Name')).toHaveFocus();
});

it('creates a tracker of either schedule, but not without a name, and closes', () => {
  act(() => newTrackerOpen.set(true));
  render(<NewTracker />);
  tap('Create tracker');
  expect(mocks.createTracker).not.toHaveBeenCalled();
  type('Name', 'Filter');
  expect(isUpdateReloadBlocked()).toBe(true);
  type('Days', '30');
  type('Last done (optional)', '2026-11-20');
  // The browser refuses a date the schema would.
  expect(screen.getByLabelText('Last done (optional)')).toHaveAttribute('min', '1900-01-01');
  expect(screen.getByLabelText('Last done (optional)')).toHaveAttribute('max', '2026-11-30');
  tap('Create tracker');
  expect(isUpdateReloadBlocked()).toBe(false);
  expect(mocks.createTracker).toHaveBeenLastCalledWith(
    { name: 'Filter', scheduleType: 'relative', schedule: { every: 30, unit: 'day' } },
    '2026-11-20',
  );
  expect(newTrackerOpen.get()).toBe(false);

  act(() => newTrackerOpen.set(true));
  type('Name', 'Bins');
  type('Due', '2');
  tap('Create tracker');
  expect(mocks.createTracker).toHaveBeenLastCalledWith(
    expect.objectContaining({
      name: 'Bins',
      scheduleType: 'fixed_calendar',
      schedule: expect.objectContaining({ frequency: 'weekly', weekdays: [2] }),
    }),
    null,
  );
});
