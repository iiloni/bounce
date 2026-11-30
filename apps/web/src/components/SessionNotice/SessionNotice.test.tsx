import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { DraftOpenError } from '@/lib/leavePage';
import { updateSyncStatus } from '@/lib/syncStatus';
import { SessionNotice } from './SessionNotice';

const mocks = vi.hoisted(() => ({
  endExpiredSession: vi.fn(),
  prepareToLeavePage: vi.fn(),
  reloadForWebUpdate: vi.fn(),
  updates: { target: null, reloading: false, error: null as string | null },
}));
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
  [new DraftOpenError('Finish what you are editing first.'), 'Finish what you are editing first.'],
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
