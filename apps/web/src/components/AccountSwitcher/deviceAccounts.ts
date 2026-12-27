import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { switchAccount, unsyncedChanges } from '@/lib/accounts';
import { type Account, getAccounts, getSignedInUser } from '@/lib/auth';
import { haptics } from '@/lib/haptics';
import { leftLate } from '@/lib/localData';
import type { Unsent } from '@/lib/signOutMark';
import { createStore } from '@/lib/store';
import { isUpdateReloadBlocked } from '@/lib/useUpdateReloadBlocked';

/** Bumped when this tab changes the device's accounts; other tabs tell it by storage events. */
const accountsChanged = createStore(0);
export const refreshAccounts = () => accountsChanged.set(accountsChanged.get() + 1);

/** The accounts signed in on this device (Throw's ADR 0016), kept current as any tab changes them. */
export function useDeviceAccounts() {
  const version = accountsChanged.use();
  const left = leftLate.use();
  const [accounts, setAccounts] = useState(getAccounts);
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-reads when this tab changes them.
  useEffect(() => setAccounts(getAccounts()), [version, left]);
  useEffect(() => {
    const refresh = (event: StorageEvent) => {
      if (event.storageArea === localStorage) setAccounts(getAccounts());
    };
    window.addEventListener('storage', refresh);
    return () => window.removeEventListener('storage', refresh);
  }, []);
  const user = getSignedInUser();
  const current = accounts.find((account) => account.user.id === user?.id) ?? null;
  return { accounts, setAccounts, current };
}

/** Leaving an account loads the page again, which would drop an open form's draft. */
export function canLeave(action: string) {
  if (!isUpdateReloadBlocked()) return true;
  toast(`Finish or close what you are editing before ${action}.`);
  return false;
}

export function switchTo(account: Account) {
  if (!canLeave('switching accounts')) return false;
  haptics.success();
  switchAccount(account.user.id);
  return true;
}

/**
 * The sign-out waiting to be confirmed; `SignOutAccountHost` asks. `pending` is how many unsent
 * changes it would delete, or null when that could not be read. `again` is set when it was confirmed
 * with fewer.
 */
export const signOutRequest = createStore<({ account: Account; again?: boolean } & Unsent) | null>(
  null,
);

/** Signing out deletes the account's data on the device, so it is always asked first. */
export async function askToSignOut(account: Account) {
  if (account.user.id === getSignedInUser()?.id && !canLeave('signing out')) return false;
  haptics.toggle();
  const pending = await unsyncedChanges(account).catch(() => null);
  signOutRequest.set({ account, pending });
  return true;
}

/** What signing out deletes besides the device's copy of what the server has. */
export function unsyncedWarning(pending: number | null) {
  if (pending === 0) return null;
  if (pending === null)
    return 'This device could not be checked for changes that have not reached the server. Signing out deletes any.';
  return pending === 1
    ? 'Signing out deletes 1 change that has not reached the server.'
    : `Signing out deletes ${pending} changes that have not reached the server.`;
}
