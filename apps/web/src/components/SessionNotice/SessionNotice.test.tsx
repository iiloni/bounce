import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { StayError } from '@/lib/leavePage';
import { updateSyncStatus } from '@/lib/syncStatus';
import { SessionNotice } from './SessionNotice';

const mocks = vi.hoisted(() => ({
  native: false,
  checkCompatibility: vi.fn(),
  endExpiredSession: vi.fn(),
  prepareToLeavePage: vi.fn(),
  reloadForWebUpdate: vi.fn(),
  updates: { target: null, reloading: false, error: null as string | null },
  navigate: vi.fn(),
  pathname: '/',
}));
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mocks.navigate,
  useRouterState: ({ select }: { select: (state: unknown) => unknown }) =>
    select({ location: { pathname: mocks.pathname } }),
}));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => mocks.native } }));
vi.mock('@/lib/compatibility', () => ({ checkCompatibility: mocks.checkCompatibility }));
vi.mock('@/lib/auth', () => ({ endExpiredSession: mocks.endExpiredSession }));
vi.mock('@/lib/leavePage', async (original) => ({
  ...(await original<typeof import('@/lib/leavePage')>()),
  prepareToLeavePage: mocks.prepareToLeavePage,
}));
vi.mock('@/lib/webUpdates', () => ({
  reloadForWebUpdate: mocks.reloadForWebUpdate,
  useWebUpdates: () => mocks.updates,
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.native = false;
  mocks.pathname = '/';
  mocks.checkCompatibility.mockResolvedValue(undefined);
  mocks.prepareToLeavePage.mockResolvedValue(undefined);
  mocks.updates = { target: null, reloading: false, error: null };
  updateSyncStatus({ signedOut: false, incompatibility: null });
});

it('stays out of the way while the server answers', () => {
  render(<SessionNotice />);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('offers to sign in again once the session has ended', async () => {
  updateSyncStatus({ signedOut: true });
  render(<SessionNotice />);
  fireEvent.click(screen.getByRole('button', { name: 'Sign in again' }));
  await waitFor(() => expect(mocks.endExpiredSession).toHaveBeenCalledOnce());
});

it.each([
  [new StayError('Finish what you are editing first.'), 'Finish what you are editing first.'],
  [new Error('peekOutbox failed'), 'Changes are still being saved on this device.'],
])('stays while leaving would lose something', async (reason, text) => {
  mocks.prepareToLeavePage.mockRejectedValueOnce(reason);
  updateSyncStatus({ signedOut: true });
  render(<SessionNotice />);
  const button = screen.getByRole('button', { name: 'Sign in again' });
  fireEvent.click(button);
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(text));
  expect(mocks.endExpiredSession).not.toHaveBeenCalled();
  expect(button).toBeEnabled();
});

it('says which side is out of date, before anything about the session', () => {
  updateSyncStatus({ signedOut: true, incompatibility: 'client-too-old' });
  const { unmount } = render(<SessionNotice />);
  expect(screen.getByRole('alert')).toHaveTextContent('older than the Bounce server');
  fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
  // An ordinary reload would open the same version from the cache.
  expect(mocks.reloadForWebUpdate).toHaveBeenCalledOnce();
  unmount();

  updateSyncStatus({ incompatibility: 'server-too-old' });
  mocks.updates.error = 'Connect and try again.';
  render(<SessionNotice />);
  expect(screen.getByRole('alert')).toHaveTextContent('newer than the Bounce server');
  expect(screen.getByRole('alert')).toHaveTextContent('Connect and try again.');
});

it('asks for a newer Android app, which no reload brings, and opens Update for it', async () => {
  mocks.native = true;
  updateSyncStatus({ incompatibility: 'client-too-old' });
  const { unmount } = render(<SessionNotice />);
  expect(screen.getByRole('alert')).toHaveTextContent('Install a newer version');
  expect(screen.queryByRole('button', { name: 'Reload' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Open Update' }));
  expect(mocks.navigate).toHaveBeenCalledWith({ to: '/settings/update' });
  unmount();

  // On the Update page itself, the notice checks the server again instead.
  mocks.pathname = '/settings/update';
  render(<SessionNotice />);
  mocks.checkCompatibility.mockRejectedValueOnce(new TypeError('Failed to fetch'));
  const check = screen.getByRole('button', { name: 'Check again' });
  fireEvent.click(check);
  expect(check).toBeDisabled();
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Could not reach'));
  expect(mocks.checkCompatibility).toHaveBeenCalledWith(true);
  expect(mocks.reloadForWebUpdate).not.toHaveBeenCalled();
});

it('has an outdated Android app sign in again first, since finding its update needs a session', async () => {
  mocks.native = true;
  updateSyncStatus({ signedOut: true, incompatibility: 'client-too-old' });
  const { unmount } = render(<SessionNotice />);
  expect(screen.getByRole('alert')).toHaveTextContent('older than the Bounce server');
  expect(screen.getByRole('alert')).toHaveTextContent('your session has ended');
  expect(screen.queryByRole('button', { name: 'Open Update' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Sign in again' }));
  await waitFor(() => expect(mocks.endExpiredSession).toHaveBeenCalledOnce());
  unmount();

  // A server that is too old is updated elsewhere, so the session can wait.
  updateSyncStatus({ incompatibility: 'server-too-old' });
  render(<SessionNotice />);
  expect(screen.getByRole('alert')).toHaveTextContent('Update the server');
  expect(screen.queryByRole('button', { name: 'Sign in again' })).not.toBeInTheDocument();
});
