import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { lastMainPage } from '@/lib/dockState';
import { trackerFormDock } from '@/lib/trackerFormDock';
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
  toast: vi.fn(),
}));
vi.mock('sonner', () => ({ toast: mocks.toast }));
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

const form = () => screen.getByRole('form', { name: 'New tracker' });

it('makes a tracker on its own page, then goes back where it came from', async () => {
  const { unmount } = render(<NewTrackerPage />);
  expect(screen.getByRole('heading', { name: 'New tracker' })).toBeInTheDocument();
  expect(screen.getByLabelText('Name')).toHaveFocus();
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Filter' } });
  expect(isUpdateReloadBlocked()).toBe(true);
  // On a phone its way on is in the dock, which submits it, as Enter does.
  expect(trackerFormDock.get()).toMatchObject({ step: 0, creates: false });
  fireEvent.submit(form());
  fireEvent.submit(form());
  // Create waits a moment on the step it was moved to.
  await waitFor(() =>
    expect(trackerFormDock.get()).toMatchObject({ creates: true, waiting: false }),
  );
  fireEvent.submit(form());
  expect(mocks.createTracker).toHaveBeenCalledWith(
    expect.objectContaining({ name: 'Filter', scheduleType: 'relative' }),
    '2026-11-30',
    [],
  );
  expect(isUpdateReloadBlocked()).toBe(false);
  expect(mocks.back).toHaveBeenCalledOnce();
  unmount();
  await act(() => Promise.resolve());
  expect(mocks.toast).not.toHaveBeenCalled();
  expect(trackerFormDock.get()).toBeNull();
});

it('goes to the main page last open when there is nothing to go back to', async () => {
  mocks.canGoBack = false;
  lastMainPage.set('/insights');
  const { unmount } = render(<NewTrackerPage />);
  act(() => trackerFormDock.get()!.back());
  expect(mocks.createTracker).not.toHaveBeenCalled();
  expect(mocks.navigate).toHaveBeenCalledWith({ to: '/insights', replace: true });
  unmount();
  await act(() => Promise.resolve());
  // Nothing was in it, so nothing was discarded.
  expect(mocks.toast).not.toHaveBeenCalled();
});

it('says when it leaves a form with something in it, and Undo carries on from there', async () => {
  const { unmount } = render(<NewTrackerPage />);
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Gutters' } });
  fireEvent.submit(form());
  fireEvent.click(screen.getByRole('radio', { name: 'Every 6 months' }));
  unmount();
  await act(() => Promise.resolve());
  expect(mocks.toast).toHaveBeenCalledWith('Discarded “Gutters”.', {
    action: { label: 'Undo', onClick: expect.any(Function) },
  });
  // A new form starts empty, until Undo opens the one left.
  const fresh = render(<NewTrackerPage />);
  expect(screen.getByLabelText('Name')).toHaveValue('');
  fresh.unmount();
  const [, { action }] = mocks.toast.mock.calls[0] as unknown as [
    string,
    { action: { onClick: () => void } },
  ];
  action.onClick();
  expect(mocks.navigate).toHaveBeenCalledWith({ to: '/trackers/new' });
  const restored = render(<NewTrackerPage />, { reactStrictMode: true });
  expect(screen.getByRole('heading', { name: /How often/ })).toBeInTheDocument();
  expect(screen.getByRole('radio', { name: 'Every 6 months' })).toBeChecked();
  // Development's second mount does not count as leaving it.
  await act(() => Promise.resolve());
  expect(mocks.toast).toHaveBeenCalledOnce();
  restored.unmount();
  await act(() => Promise.resolve());
  expect(mocks.toast).toHaveBeenCalledTimes(2);
});
