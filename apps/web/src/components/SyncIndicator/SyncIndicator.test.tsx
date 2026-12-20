import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { StayError } from '@/lib/leavePage';
import { updateSyncStatus } from '@/lib/syncStatus';
import { SyncIndicator } from './SyncIndicator';

const mocks = vi.hoisted(() => ({
  prepare: vi.fn<() => Promise<void>>(),
  endExpiredSession: vi.fn(),
}));
vi.mock('@/lib/leavePage', async (original) => ({
  ...(await original<typeof import('@/lib/leavePage')>()),
  prepareToLeavePage: mocks.prepare,
}));
vi.mock('@/lib/auth', () => ({ endExpiredSession: mocks.endExpiredSession }));

const synced = {
  pending: 0,
  offline: false,
  signedOut: false,
  incompatibility: null,
  sharedTab: false,
};
afterEach(() => {
  act(() => updateSyncStatus(synced));
  vi.clearAllMocks();
});

it('says nothing while changes reach the server', () => {
  render(<SyncIndicator />);
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
});

it.each([
  [{ pending: 1 }, 'Saving…'],
  [{ offline: true }, 'Offline'],
  [{ offline: true, pending: 2 }, 'Offline · 2 unsaved'],
  [{ offline: true, sharedTab: true }, 'Offline · use the other tab'],
  [{ signedOut: true, offline: true, pending: 1 }, 'Signed out · 1 unsaved'],
  [{ incompatibility: 'client-too-old', pending: 3 }, 'Update the app to sync · 3 unsaved'],
  [{ incompatibility: 'server-too-old' }, 'Update the server to sync'],
] as const)('shows %j', (changes, label) => {
  updateSyncStatus(changes);
  render(<SyncIndicator />);
  expect(screen.getByRole('status')).toHaveTextContent(label);
});

it('signs in again once writes are stored, keeping the unsaved count readable', async () => {
  mocks.prepare.mockResolvedValue();
  act(() => updateSyncStatus({ signedOut: true, pending: 1 }));
  render(<SyncIndicator />);
  expect(screen.getByRole('status')).toHaveTextContent('Signed out · 1 unsaved');
  fireEvent.click(screen.getByRole('button', { name: 'Sign in again' }));
  await waitFor(() => expect(mocks.endExpiredSession).toHaveBeenCalledOnce());
  expect(mocks.prepare).toHaveBeenCalledOnce();
});

it.each([
  [new StayError('Finish what you are editing first.'), 'Finish what you are editing first.'],
  [new Error('peekOutbox failed'), 'Changes are still being saved on this device.'],
])('stays while leaving would lose something, and says why', async (reason, text) => {
  mocks.prepare.mockRejectedValueOnce(reason);
  act(() => updateSyncStatus({ signedOut: true }));
  render(<SyncIndicator />);
  const button = screen.getByRole('button', { name: 'Sign in again' });
  fireEvent.click(button);
  expect(await screen.findByRole('alert')).toHaveTextContent(text);
  expect(mocks.endExpiredSession).not.toHaveBeenCalled();
  expect(button).toBeEnabled();
});

it('has no way to sign in while the session stands', () => {
  act(() => updateSyncStatus({ incompatibility: 'client-too-old' }));
  render(<SyncIndicator />);
  expect(screen.queryByRole('button', { name: 'Sign in again' })).not.toBeInTheDocument();
});
