import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { lastMainPage } from '@/lib/dockState';
import { isUpdateReloadBlocked } from '@/lib/useUpdateReloadBlocked';
import { NewTrackerPage } from './TrackerFormPage';

// Steps change at once: jsdom runs no exit animation for AnimatePresence to wait on.
vi.mock('motion/react', async (original) => ({
  ...(await original<typeof import('motion/react')>()),
  AnimatePresence: ({ children }: { children: ReactNode }) => children,
}));

const mocks = vi.hoisted(() => ({
  createTracker: vi.fn(() => 'new-id'),
  canGoBack: true,
  back: vi.fn(),
  navigate: vi.fn(),
}));
vi.mock('@tanstack/react-router', () => ({
  useRouter: () => ({
    history: { canGoBack: () => mocks.canGoBack, back: mocks.back },
    navigate: mocks.navigate,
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
vi.mock('@/lib/trackers', () => ({ createTracker: mocks.createTracker }));
vi.mock('@/lib/collections', () => ({
  useHome: () => ({ home: { timeZone: 'UTC' }, isLoading: false }),
}));
vi.mock('@/lib/tags', () => ({ useTags: () => ({ tags: [], isLoading: false }) }));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.canGoBack = true;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-30T12:00:00Z'));
  // The form's details hold the new tag sheet, which asks for the layout.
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
