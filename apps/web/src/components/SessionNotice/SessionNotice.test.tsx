import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { updateSyncStatus } from '@/lib/syncStatus';
import { SessionNotice } from './SessionNotice';

const mocks = vi.hoisted(() => ({ endExpiredSession: vi.fn(), reloadPage: vi.fn() }));
vi.mock('@/lib/auth', () => ({ endExpiredSession: mocks.endExpiredSession }));
vi.mock('@/lib/pageLoad', () => ({ reloadPage: mocks.reloadPage }));

beforeEach(() => {
  vi.clearAllMocks();
  updateSyncStatus({ signedOut: false, incompatibility: null });
});

it('stays out of the way while the server answers', () => {
  render(<SessionNotice />);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('offers to sign in again once the session has ended', () => {
  updateSyncStatus({ signedOut: true });
  render(<SessionNotice />);
  fireEvent.click(screen.getByRole('button', { name: 'Sign in again' }));
  expect(mocks.endExpiredSession).toHaveBeenCalledOnce();
});

it('says which side is out of date, before anything about the session', () => {
  updateSyncStatus({ signedOut: true, incompatibility: 'client-too-old' });
  const { unmount } = render(<SessionNotice />);
  expect(screen.getByRole('alert')).toHaveTextContent('older than the Bounce server');
  fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
  expect(mocks.reloadPage).toHaveBeenCalledOnce();
  unmount();

  updateSyncStatus({ incompatibility: 'server-too-old' });
  render(<SessionNotice />);
  expect(screen.getByRole('alert')).toHaveTextContent('newer than the Bounce server');
});
