import { useState } from 'react';
import { toast } from 'sonner';
import { accountLabel } from '@/components/AccountAvatar/AccountAvatar';
import { ManagementSurface } from '@/components/ManagementSurface/ManagementSurface';
import { Button } from '@/components/ui/button';
import { signOutAccount } from '@/lib/accounts';
import { haptics } from '@/lib/haptics';
import { refreshAccounts, signOutRequest } from './deviceAccounts';

/**
 * Asks before an account signs out from the list of them. It lives with the app's frame, so
 * the list that asked can close first.
 */
export function SignOutAccountHost() {
  const account = signOutRequest.use();
  const [leaving, setLeaving] = useState(false);
  const close = () => {
    if (!leaving) signOutRequest.set(null);
  };

  async function signOut() {
    if (!account) return;
    haptics.warning();
    setLeaving(true);
    try {
      // Signing out the account in use loads the page again; any other just leaves the list.
      await signOutAccount(account);
      signOutRequest.set(null);
      refreshAccounts();
    } catch {
      toast.error('Could not finish signing out. Try again.');
    } finally {
      setLeaving(false);
    }
  }

  return (
    <ManagementSurface
      open={account !== null}
      title={account ? `Sign out ${accountLabel(account)}?` : 'Sign out?'}
      onClose={close}
    >
      <p className="mb-5 text-muted-foreground text-sm">
        You can sign in to it again on this device at any time.
      </p>
      <div className="flex justify-end gap-2 pb-1">
        <Button variant="ghost" disabled={leaving} onClick={close}>
          Cancel
        </Button>
        <Button variant="destructive" disabled={leaving} onClick={signOut}>
          Sign out
        </Button>
      </div>
    </ManagementSurface>
  );
}
