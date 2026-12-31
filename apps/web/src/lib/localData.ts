import { Capacitor } from '@capacitor/core';
import {
  forgetAccount,
  getAccounts,
  getSignedInUser,
  removedKey,
  withAccountStorage,
} from './auth';
import { catalogViewKey } from './catalog';
import { deleteLocalDatabase, deleteOutbox, isInUse } from './localStore';
import { clearNoteDrafts } from './noteDrafts';
import { dropLeftSubscription, pushEnabledKey } from './push';
import { type GoesOn, stillMarked } from './signOutMark';
import { createStore } from './store';

let open: { userId: string; clear: (goesOn: GoesOn) => Promise<void> } | null = null;

/** Called with what this page has open, which only the page can close and delete. */
export function registerLocalData(userId: string, clear: (goesOn: GoesOn) => Promise<void>) {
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
 * as it leaves, or else this page once it is free (`deleteOnceFree`) or the next to load
 * (`finishSignOuts`). It stops once the sign-out no longer `goesOn`, for which the caller has just
 * asked.
 */
export async function clearLocalData(userId: string, goesOn: GoesOn) {
  localStorage.removeItem(pushEnabledKey(userId));
  localStorage.removeItem(catalogViewKey(userId));
  clearNoteDrafts(userId);
  await clearPhoneReminders(userId).catch((error: unknown) => {
    console.warn("A signed-out account's reminders may still ring on this phone.", error);
  });
  if (!(await goesOn())) return;
  if (open?.userId === userId) return open.clear(goesOn);
  // Both are tried: what cannot be deleted must not keep the rest.
  const results = await Promise.allSettled([
    deleteOutbox(userId),
    deleteLocalDatabase(userId, goesOn),
  ]);
  const errors = results.flatMap((result) => (result.status === 'rejected' ? [result.reason] : []));
  // The one that is worth another try comes first (`deleteOnceFree`).
  if (errors.length > 0) throw errors.find(isInUse) ?? errors[0];
}

/**
 * How long to wait before trying again to delete a database that is in use. The browser lets go of
 * a closed tab's files a moment after the tab is gone.
 */
const TRY_AGAIN_MS = [100, 400, 1500];

/**
 * Deletes what each account has left here, if it is still signing out or signed out. Returns those
 * with a database in use, and the `goesOn` of each that was still listed. It holds an account's lock no
 * longer than that, or signing in would wait. `wait` comes first, a time in which this tab can fall
 * asleep and the account sign in again.
 */
async function deleteLeftData(userIds: string[], wait = 0) {
  const accounts = userIds.map((userId) => ({ userId, goesOn: stillMarked(userId) }));
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  const finished: GoesOn[] = [];
  const inUse: string[] = [];
  await Promise.all(
    accounts.map(async ({ userId, goesOn }) => {
      try {
        await withAccountStorage(userId, async () => {
          // It signed in again meanwhile, or its changes are only being counted.
          if (!(await goesOn())) return;
          await clearLocalData(userId, goesOn);
          if (!(await goesOn())) return;
          // Still listed: its sign-out stopped before the end, maybe before the server was told.
          if (getAccounts().some(({ user }) => user.id === userId)) finished.push(goesOn);
          forgetAccount(userId);
        });
      } catch (error) {
        if (isInUse(error)) inUse.push(userId);
      }
    }),
  );
  return { finished, inUse };
}

/** How many accounts that were still listed have left since the page started, for its list of them. */
export const leftLate = createStore(0);

/**
 * Tries again to delete the databases of signed-out accounts that were in use, for two seconds in
 * all. After that they are left to the next page to load.
 */
export async function deleteOnceFree(userIds: string[]) {
  // One that this page shows is left to `followAccountChanges`: the page opens its database itself.
  const shown = getSignedInUser()?.id;
  let inUse = userIds.filter((userId) => userId !== shown);
  for (const wait of TRY_AGAIN_MS) {
    if (inUse.length === 0) return;
    const tried = await deleteLeftData(inUse, wait);
    inUse = tried.inUse;
    // Its notifications are not dropped here: by now the launch's `syncPush` has renewed the
    // subscription without this account, and dropping that would silence those that stay.
    if (tried.finished.length > 0) leftLate.set(leftLate.get() + 1);
  }
  if (inUse.length > 0)
    console.warn("Some of a signed-out account's data is still on this device, in use.");
}

/**
 * Finishes sign-outs that a closed page or another tab left half done, before this page opens
 * anyone's data. An account still listed here had asked to sign out, and is refused its writes.
 * Settles after one try, as the page waits for it to start.
 */
export async function finishSignOuts() {
  const prefix = removedKey('');
  const userIds = Object.keys(localStorage)
    .filter((key) => key.startsWith(prefix))
    .map((key) => key.slice(prefix.length))
    // Another server's, in a development app that has been built for both.
    .filter((userId) => !userId.includes('/'));
  const { finished, inUse } = await deleteLeftData(userIds);
  // The server may not have been told to stop sending this browser the account's
  // notifications. Not waited for: the page need not. One that has really left is enough.
  const anyGoesOn = async () =>
    (await Promise.all(finished.map((goesOn) => goesOn()))).some((goes) => goes);
  if (finished.length > 0) void dropLeftSubscription(anyGoesOn).catch(() => undefined);
  void deleteOnceFree(inUse);
}
