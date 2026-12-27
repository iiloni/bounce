import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StayError } from '@/lib/leavePage';
import { updateSyncStatus } from '@/lib/syncStatus';
import { SyncIndicator } from './SyncIndicator';

const mocks = vi.hoisted(() => ({
  prepare: vi.fn<() => Promise<void>>(),
  endExpiredSession: vi.fn(),
  needs: vi.fn(),
  discard: vi.fn(),
  toast: vi.fn(),
}));
vi.mock('sonner', () => ({ toast: { error: mocks.toast } }));
vi.mock('@/lib/collections', () => ({
  discardBlockedWrite: mocks.discard,
  whatNeeds: mocks.needs,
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
  const nothing = { ids: [], text: '' };
  beforeEach(() => {
    mocks.needs.mockReset().mockReturnValue(nothing);
    mocks.discard.mockReset().mockResolvedValue(null);
    mocks.toast.mockReset();
  });
  const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  /** Opens the question, which waits for what goes with the change. */
  async function ask() {
    press('Discard change…');
    await screen.findByRole('button', { name: 'Keep it' });
  }

  it('says which, and discards it only once confirmed', async () => {
    updateSyncStatus({ blocked, pending: 3 });
    render(<SyncIndicator />);
    expect(screen.getByRole('status')).toHaveTextContent('Blocked · 3 unsaved');
    press('Details');
    const details = screen.getByRole('dialog', { name: 'Blocked change' });
    expect(details).toHaveTextContent('Tracker “Bed sheets”');
    await ask();
    expect(details).toHaveTextContent('The changes after it are then sent.');
    expect(details).not.toHaveTextContent('What needs it');
    press('Keep it');
    await ask();
    expect(mocks.discard).not.toHaveBeenCalled();
    press('Discard');
    await waitFor(() => expect(mocks.discard).toHaveBeenCalledExactlyOnceWith('write-1', []));
  });

  it('says what goes with it before it can be discarded, and asks again if that is more by then', async () => {
    mocks.needs.mockReturnValue({ ids: ['a'], text: 'Bounce of “Bed sheets”' });
    mocks.discard.mockResolvedValueOnce({
      ids: ['a', 'b'],
      text: 'Bounce of “Bed sheets” and later changes to it',
    });
    updateSyncStatus({ blocked, pending: 3 });
    render(<SyncIndicator />);
    press('Details');
    await ask();
    const details = screen.getByRole('dialog', { name: 'Blocked change' });
    expect(details).toHaveTextContent('What needs it goes too: Bounce of “Bed sheets”.');
    expect(details).toHaveTextContent('The other changes after it are then sent.');
    press('Discard');
    expect(await screen.findByRole('alert')).toHaveTextContent('Nothing is discarded yet.');
    expect(details).toHaveTextContent('Bounce of “Bed sheets” and later changes to it.');
    press('Discard');
    await waitFor(() => expect(mocks.discard).toHaveBeenLastCalledWith('write-1', ['a', 'b']));
  });

  it('keeps the focus on its buttons when they change', async () => {
    updateSyncStatus({ blocked, pending: 1 });
    render(<SyncIndicator />);
    press('Details');
    await ask();
    expect(screen.getByRole('button', { name: 'Keep it' })).toHaveFocus();
    press('Keep it');
    expect(screen.getByRole('button', { name: 'Discard change…' })).toHaveFocus();
  });

  it('says so when it could not be discarded, and can be tried again', async () => {
    vi.spyOn(console, 'warn').mockImplementationOnce(() => {});
    mocks.discard.mockRejectedValueOnce(new Error('The outbox is closed'));
    updateSyncStatus({ blocked, pending: 1 });
    render(<SyncIndicator />);
    press('Details');
    await ask();
    press('Discard');
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be discarded');
    press('Discard');
    await waitFor(() => expect(mocks.discard).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it('says that more goes with it also when the question was closed meanwhile', async () => {
    let answer = (_: unknown) => {};
    mocks.discard.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    updateSyncStatus({ blocked, pending: 1 });
    render(<SyncIndicator />);
    press('Details');
    await ask();
    press('Discard');
    await waitFor(() => expect(mocks.discard).toHaveBeenCalled());
    act(() => updateSyncStatus({ blocked: null, offline: true }));
    answer({ ids: ['a'], text: 'Bounce of “Bed sheets”' });
    await waitFor(() =>
      expect(mocks.toast).toHaveBeenCalledExactlyOnceWith('A change was not discarded', {
        description: 'More changes need it now.',
      }),
    );
  });

  it('says so too when the question went away with “Blocked” meanwhile', async () => {
    vi.spyOn(console, 'warn').mockImplementationOnce(() => {});
    let fail = () => {};
    mocks.discard.mockReturnValueOnce(
      new Promise((_, reject) => {
        fail = () => reject(new Error('The outbox is closed'));
      }),
    );
    updateSyncStatus({ blocked, pending: 1 });
    render(<SyncIndicator />);
    press('Details');
    await ask();
    press('Discard');
    await waitFor(() => expect(mocks.discard).toHaveBeenCalled());
    act(() => updateSyncStatus({ blocked: null, offline: true }));
    expect(screen.queryByRole('dialog')).toBeNull();
    fail();
    await waitFor(() =>
      expect(mocks.toast).toHaveBeenCalledExactlyOnceWith('A change was not discarded', {
        description: 'Try again in a moment.',
      }),
    );
  });

  it('gives way to being offline, which is why nothing is sent then', () => {
    updateSyncStatus({ blocked, offline: true, pending: 1 });
    render(<SyncIndicator />);
    expect(screen.getByRole('status')).toHaveTextContent('Offline · 1 unsaved');
    expect(screen.queryByRole('button')).toBeNull();
  });
});
