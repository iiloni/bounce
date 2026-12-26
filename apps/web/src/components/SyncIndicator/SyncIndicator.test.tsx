import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StayError } from '@/lib/leavePage';
import { updateSyncStatus } from '@/lib/syncStatus';
import { SyncIndicator } from './SyncIndicator';

const mocks = vi.hoisted(() => ({
  prepare: vi.fn<() => Promise<void>>(),
  endExpiredSession: vi.fn(),
  discard: vi.fn(async () => {}),
}));
vi.mock('@/lib/collections', () => ({ discardBlockedWrite: mocks.discard }));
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
  blocked: null,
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

describe('a change that something in front of the server refuses', () => {
  const blocked = { id: 'write-1', label: 'Tracker “Bed sheets”' };

  it('says which, and discards it only once confirmed', async () => {
    updateSyncStatus({ blocked, pending: 3 });
    render(<SyncIndicator />);
    expect(screen.getByRole('status')).toHaveTextContent('Blocked · 3 unsaved');
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    expect(screen.getByRole('dialog', { name: 'Blocked change' })).toHaveTextContent(
      'Tracker “Bed sheets”',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Discard change…' }));
    fireEvent.click(screen.getByRole('button', { name: 'Keep it' }));
    fireEvent.click(screen.getByRole('button', { name: 'Discard change…' }));
    expect(mocks.discard).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(mocks.discard).toHaveBeenCalledExactlyOnceWith('write-1'));
  });

  it('keeps the focus on its buttons when they change', () => {
    updateSyncStatus({ blocked, pending: 1 });
    render(<SyncIndicator />);
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    fireEvent.click(screen.getByRole('button', { name: 'Discard change…' }));
    expect(screen.getByRole('button', { name: 'Keep it' })).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Keep it' }));
    expect(screen.getByRole('button', { name: 'Discard change…' })).toHaveFocus();
  });

  it('says so when it could not be discarded, and can be tried again', async () => {
    vi.spyOn(console, 'warn').mockImplementationOnce(() => {});
    mocks.discard.mockRejectedValueOnce(new Error('The outbox is closed'));
    updateSyncStatus({ blocked, pending: 1 });
    render(<SyncIndicator />);
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    fireEvent.click(screen.getByRole('button', { name: 'Discard change…' }));
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be discarded');
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(mocks.discard).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('gives way to being offline, which is why nothing is sent then', () => {
    updateSyncStatus({ blocked, offline: true, pending: 1 });
    render(<SyncIndicator />);
    expect(screen.getByRole('status')).toHaveTextContent('Offline · 1 unsaved');
    expect(screen.queryByRole('button')).toBeNull();
  });
});
