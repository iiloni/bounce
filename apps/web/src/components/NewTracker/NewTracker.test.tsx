import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { newTrackerOpen } from '@/lib/dockState';
import { isUpdateReloadBlocked } from '@/lib/useUpdateReloadBlocked';
import { NewTracker } from './NewTracker';

const mocks = vi.hoisted(() => ({ createTracker: vi.fn(() => 'new-id'), editTracker: vi.fn() }));
vi.mock('@/lib/trackers', () => mocks);
vi.mock('@/lib/collections', () => ({
  useHome: () => ({ home: { timeZone: 'UTC' }, isLoading: false }),
  useCategories: () => ({ categories: [], isLoading: false }),
}));
vi.mock('@/lib/tags', () => ({ useTags: () => ({ tags: [], isLoading: false }) }));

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

it('opens only when asked, on its name', () => {
  render(<NewTracker />);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  act(() => newTrackerOpen.set(true));
  expect(screen.getByRole('dialog', { name: 'New tracker' })).toBeInTheDocument();
  expect(screen.getByLabelText('Name')).toHaveFocus();
});

it('creates a tracker and closes, holding updates while it has a name', () => {
  act(() => newTrackerOpen.set(true));
  render(<NewTracker />);
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Filter' } });
  expect(isUpdateReloadBlocked()).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Create tracker' }));
  expect(mocks.createTracker).toHaveBeenCalledWith(
    expect.objectContaining({ name: 'Filter', scheduleType: 'relative' }),
    '2026-11-30',
    [],
  );
  expect(isUpdateReloadBlocked()).toBe(false);
  expect(newTrackerOpen.get()).toBe(false);
});
