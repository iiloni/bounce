import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { switchAccount } from '@/lib/accounts';
import { type Account, getAccounts, getSignedInUser } from '@/lib/auth';
import { haptics } from '@/lib/haptics';
import { createStore } from '@/lib/store';
import { isUpdateReloadBlocked } from '@/lib/useUpdateReloadBlocked';

/** Bumped when this tab changes the device's accounts; other tabs tell it by storage events. */
const accountsChanged = createStore(0);
export const refreshAccounts = () => accountsChanged.set(accountsChanged.get() + 1);

/** The accounts signed in on this device (Throw's ADR 0016), kept current as any tab changes them. */
export function useDeviceAccounts() {
  const version = accountsChanged.use();
  const [accounts, setAccounts] = useState(getAccounts);
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-reads when this tab changes them.
  useEffect(() => setAccounts(getAccounts()), [version]);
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

/** The sign-out waiting to be confirmed; `SignOutAccountHost` asks. */
export const signOutRequest = createStore<Account | null>(null);

/** Signing out from a list is always asked first: the button sits beside the one to switch. */
export function askToSignOut(account: Account) {
  if (account.user.id === getSignedInUser()?.id && !canLeave('signing out')) return false;
  haptics.toggle();
  signOutRequest.set(account);
  return true;
}
