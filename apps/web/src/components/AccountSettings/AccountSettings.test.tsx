import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({
  changeAccountName: vi.fn(),
  changePassword: vi.fn(),
  signOut: vi.fn(),
  unsyncedChanges: vi.fn(),
}));
const account = { user: { id: 'user-1', name: 'Old Name', email: 'old@example.com' }, token: 't' };
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock('@/lib/auth', () => ({
  authClient: { changePassword: auth.changePassword },
  changeAccountName: auth.changeAccountName,
  getAccounts: () => [account],
  getSignedInUser: () => account.user,
}));
vi.mock('@/lib/accounts', () => ({
  signOutCurrentAccount: auth.signOut,
  unsyncedChanges: auth.unsyncedChanges,
}));
vi.mock('@/lib/syncStatus', () => ({ updateSyncStatus: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/components/ManagementSurface/ManagementSurface', () => ({
  ManagementSurface: ({
    open,
    title,
    children,
  }: {
    open: boolean;
    title: string;
    children: ReactNode;
  }) =>
    open && (
      <section role="dialog" aria-label={title}>
        {children}
      </section>
    ),
}));

import { signOutRequest } from '@/components/AccountSwitcher/deviceAccounts';
import { ChangeName, ChangePassword, SignOut } from './AccountSettings';

beforeEach(() => {
  for (const mock of Object.values(auth)) mock.mockReset();
  auth.unsyncedChanges.mockResolvedValue(0);
  signOutRequest.set(null);
});

it('rejects a blank name, keeps a failed draft and closes once saved', async () => {
  const onChanged = vi.fn();
  render(<ChangeName name="Old Name" onChanged={onChanged} />);
  fireEvent.click(screen.getByRole('button', { name: 'Change name' }));
  const field = screen.getByLabelText('Name');
  fireEvent.change(field, { target: { value: '   ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save name' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Enter a name');
  expect(auth.changeAccountName).not.toHaveBeenCalled();

  auth.changeAccountName.mockResolvedValueOnce({ error: { message: 'Session expired' } });
  fireEvent.change(field, { target: { value: '  New Name ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save name' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Session expired');
  expect(screen.getByLabelText('Name')).toHaveValue('  New Name ');

  auth.changeAccountName.mockResolvedValueOnce({ error: null });
  fireEvent.click(screen.getByRole('button', { name: 'Save name' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(auth.changeAccountName).toHaveBeenLastCalledWith('New Name');
  expect(onChanged).toHaveBeenCalledOnce();
});

it('checks the new password before sending it and signs other devices out', async () => {
  render(<ChangePassword />);
  fireEvent.click(screen.getByRole('button', { name: 'Change password' }));
  fireEvent.change(screen.getByLabelText('Current password'), { target: { value: 'old-pass' } });
  fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'short' } });
  fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: 'short' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save password' }));
  expect(screen.getByRole('alert')).toHaveTextContent('between 8 and 128');

  fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'new-password' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save password' }));
  expect(screen.getByRole('alert')).toHaveTextContent('do not match');
  expect(auth.changePassword).not.toHaveBeenCalled();

  auth.changePassword.mockResolvedValueOnce({ error: null });
  fireEvent.change(screen.getByLabelText('Confirm new password'), {
    target: { value: 'new-password' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save password' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(auth.changePassword).toHaveBeenCalledWith({
    currentPassword: 'old-pass',
    newPassword: 'new-password',
    revokeOtherSessions: true,
  });
});

it('signs out once, and says so when it could not', async () => {
  auth.signOut.mockRejectedValueOnce(new Error('Storage unavailable'));
  render(<SignOut />);
  const button = screen.getByRole('button', { name: 'Sign out' });
  fireEvent.click(button);
  expect(button).toBeDisabled();
  await waitFor(() => expect(button).toBeEnabled());
  expect(toast.error).toHaveBeenCalledOnce();
  expect(signOutRequest.get()).toBeNull();

  auth.signOut.mockReturnValueOnce(new Promise(() => {}));
  fireEvent.click(button);
  expect(button).toBeDisabled();
  fireEvent.click(button);
  await waitFor(() => expect(auth.signOut).toHaveBeenCalledTimes(2));
  expect(button).toBeDisabled();
});

it('asks after all when a change was saved as it signed out', async () => {
  auth.signOut.mockResolvedValueOnce({ pending: 1 });
  render(<SignOut />);
  const button = screen.getByRole('button', { name: 'Sign out' });
  fireEvent.click(button);
  await waitFor(() => expect(signOutRequest.get()).toEqual({ account, pending: 1 }));
  expect(auth.signOut).toHaveBeenCalledExactlyOnceWith(0);
  await waitFor(() => expect(button).toBeEnabled());
});

it.each([2, null])(
  'asks first when signing out would delete unsent changes (%s)',
  async (pending) => {
    if (pending === null) auth.unsyncedChanges.mockRejectedValue(new Error('Locked'));
    else auth.unsyncedChanges.mockResolvedValue(pending);
    render(<SignOut />);
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(signOutRequest.get()).toEqual({ account, pending }));
    expect(auth.signOut).not.toHaveBeenCalled();
  },
);
