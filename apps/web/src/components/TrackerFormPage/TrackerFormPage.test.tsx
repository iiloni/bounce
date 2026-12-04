import type { Tracker } from '@bounce/shared';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { lastMainPage } from '@/lib/dockState';
import { isUpdateReloadBlocked } from '@/lib/useUpdateReloadBlocked';
import { EditTrackerPage, NewTrackerPage } from './TrackerFormPage';

// Steps change at once: jsdom runs no exit animation for AnimatePresence to wait on.
vi.mock('motion/react', async (original) => ({
  ...(await original<typeof import('motion/react')>()),
  AnimatePresence: ({ children }: { children: ReactNode }) => children,
}));

const mocks = vi.hoisted(() => ({
  createTracker: vi.fn(() => 'new-id'),
  editTracker: vi.fn(),
  openTrackerDetail: vi.fn(),
  trackers: [] as object[],
  canGoBack: true,
  back: vi.fn(),
  navigate: vi.fn(),
  resolved: [] as Array<() => void>,
}));
vi.mock('@tanstack/react-router', () => ({
  useRouter: () => ({
    history: { canGoBack: () => mocks.canGoBack, back: mocks.back },
    navigate: mocks.navigate,
    subscribe: (_: string, listener: () => void) => {
      mocks.resolved.push(listener);
      return () => mocks.resolved.splice(mocks.resolved.indexOf(listener), 1);
    },
  }),
}));
vi.mock('@/components/Page/Page', () => ({
  Page: ({ title, children }: { title: string; children: ReactNode }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  ),
}));
vi.mock('@/components/TrackerDetail/TrackerDetail', () => ({
  openTrackerDetail: mocks.openTrackerDetail,
}));
vi.mock('@/lib/trackers', () => ({
  createTracker: mocks.createTracker,
  editTracker: mocks.editTracker,
}));
vi.mock('@/lib/collections', () => ({
  useHome: () => ({ home: { timeZone: 'UTC' }, isLoading: false }),
  useTrackers: () => ({ trackers: mocks.trackers, isLoading: false }),
}));
vi.mock('@/lib/tags', () => ({
  useTags: () => ({ tags: [], isLoading: false }),
  useTrackerTagIds: () => ({ tagIds: [], isLoading: false }),
}));

const filter = {
  id: 'tracker-1',
  name: 'Filter',
  notes: null,
  primaryTagId: null,
  scheduleType: 'relative',
  schedule: { every: 3, unit: 'month' },
  leadDays: null,
  escalation: 'standard',
  priority: 'normal',
  durationMinutes: null,
  energy: null,
  deletedAt: null,
  createdAt: '',
  updatedAt: '',
} as Tracker;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.trackers = [filter];
  mocks.canGoBack = true;
  mocks.resolved = [];
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-30T12:00:00Z'));
  // The edit form's details hold the new tag sheet, which asks for the layout.
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
});
afterEach(() => {
  act(() => lastMainPage.set('/'));
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('makes a tracker on its own page, then goes back where it came from', async () => {
  render(<NewTrackerPage />);
  expect(screen.getByRole('heading', { name: 'New tracker' })).toBeInTheDocument();
  expect(screen.getByLabelText('Name')).toHaveFocus();
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Filter' } });
  expect(isUpdateReloadBlocked()).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  // Create waits a moment on the step it was moved to.
  await waitFor(() => expect(screen.getByRole('button', { name: 'Create tracker' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Create tracker' }));
  expect(mocks.createTracker).toHaveBeenCalledWith(
    expect.objectContaining({ name: 'Filter', scheduleType: 'relative' }),
    '2026-11-30',
    [],
  );
  expect(isUpdateReloadBlocked()).toBe(false);
  expect(mocks.back).toHaveBeenCalledOnce();
});

it('goes to the main page last open when there is nothing to go back to', () => {
  mocks.canGoBack = false;
  lastMainPage.set('/insights');
  render(<NewTrackerPage />);
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(mocks.createTracker).not.toHaveBeenCalled();
  expect(mocks.navigate).toHaveBeenCalledWith({ to: '/insights', replace: true });
});

it('edits a tracker, then shows its detail again once back', () => {
  render(<EditTrackerPage trackerId="tracker-1" />);
  expect(screen.getByRole('form', { name: 'Edit Filter' })).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Water filter' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(mocks.editTracker).toHaveBeenCalledWith(
    'tracker-1',
    expect.objectContaining({ changes: expect.objectContaining({ name: 'Water filter' }) }),
  );
  expect(mocks.back).toHaveBeenCalledOnce();
  expect(mocks.openTrackerDetail).not.toHaveBeenCalled();
  for (const listener of [...mocks.resolved]) listener();
  expect(mocks.openTrackerDetail).toHaveBeenCalledWith('tracker-1');
  expect(mocks.resolved).toHaveLength(0);
});

it('says so when the tracker is not here', () => {
  mocks.trackers = [];
  render(<EditTrackerPage trackerId="tracker-1" />);
  expect(screen.queryByRole('form')).not.toBeInTheDocument();
  expect(screen.getByText(/This tracker is not here/)).toBeInTheDocument();
});
