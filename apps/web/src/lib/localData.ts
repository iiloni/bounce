import { Capacitor } from '@capacitor/core';
import { forgetAccount, getAccounts, removedKey, withAccountStorage } from './auth';
import { catalogViewKey } from './catalog';
import { deleteLocalDatabase, deleteOutbox } from './localStore';
import { clearNoteDrafts } from './noteDrafts';
import { dropLeftSubscription, pushEnabledKey } from './push';

let open: { userId: string; clear: () => Promise<void> } | null = null;

/** Called with what this page has open, which only the page can close and delete. */
export function registerLocalData(userId: string, clear: () => Promise<void>) {
  open = { userId, clear };
}

/** The Android app's alarms and token for the account (`nativeReminders.ts`). */
async function clearPhoneReminders(userId: string) {
  if (!Capacitor.isNativePlatform()) return;
  const { nativeReminders } = await import('./nativeReminders');
  await nativeReminders.clear(userId);
}

/**
 * Deletes what this device keeps for an account besides its session: its copy of the synced
 * data, its unsent writes, its notes drafts, how it views the catalog and, on Android, the
 * alarms the phone rings for it. Signing out calls it,
 * with new sign-ins as the same account held back until it is done. Rejects while another tab has the database open; that tab deletes it
 * as it leaves, or else the next page to load does (`finishSignOuts`).
 */
export async function clearLocalData(userId: string) {
  localStorage.removeItem(pushEnabledKey(userId));
  localStorage.removeItem(catalogViewKey(userId));
  clearNoteDrafts(userId);
  await clearPhoneReminders(userId).catch((error: unknown) => {
    console.warn("A signed-out account's reminders may still ring on this phone.", error);
  });
  if (open?.userId === userId) return open.clear();
  // Both are tried: what cannot be deleted must not keep the rest.
  const results = await Promise.allSettled([deleteOutbox(userId), deleteLocalDatabase(userId)]);
  const failed = results.find((result) => result.status === 'rejected');
  if (failed) throw failed.reason;
}

/**
 * Finishes sign-outs that a closed page or another tab left half done, before this page opens
 * anyone's data. An account still listed here had asked to sign out, and is refused its writes.
 */
export async function finishSignOuts() {
  const prefix = removedKey('');
  const userIds = Object.keys(localStorage)
    .filter((key) => key.startsWith(prefix))
    .map((key) => key.slice(prefix.length))
    // Another server's, in a development app that has been built for both.
    .filter((userId) => !userId.includes('/'));
  let finished = false;
  await Promise.allSettled(
    userIds.map((userId) =>
      withAccountStorage(userId, async () => {
        // It signed in again meanwhile.
        if (localStorage.getItem(removedKey(userId)) !== 'true') return;
        await clearLocalData(userId);
        // Still listed: its sign-out stopped before the end, maybe before the server was told.
        if (getAccounts().some(({ user }) => user.id === userId)) finished = true;
        forgetAccount(userId);
      }),
    ),
  );
  // The server may not have been told to stop sending this browser the account's
  // notifications. Not waited for: the page need not.
  if (finished) void dropLeftSubscription().catch(() => undefined);
}
