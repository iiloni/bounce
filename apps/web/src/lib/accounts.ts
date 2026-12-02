import {
  type Account,
  accountPath,
  activateAccount,
  authClient,
  clearAuthToken,
  followAccountNumber,
  forgetAccount,
  getAccounts,
  getSignedInUser,
  pageAccountGone,
  removedKey,
  SWITCHED_KEY,
  withAccountStorage,
} from './auth';
import { clearLocalData } from './localData';
import { countQueuedWrites } from './localStore';
import { loadPage, reloadPage } from './pageLoad';
import { dropPushSubscription, leavePush, syncPush } from './push';
import { getServerUrl } from './serverUrl';
import { getSyncStatus } from './syncStatus';
import { isUpdateReloadBlocked, watchUpdateReloadBlocked } from './useUpdateReloadBlocked';

/**
 * Several accounts can be signed in on one device (Throw's ADR 0016). A tab shows one of them:
 * its outbox is the one sending, and tabs can show different accounts side by side. An account
 * open in no tab keeps its session, its copy of its data and its unsent writes until it is
 * switched to.
 */

/** Changes the account this tab shows and loads `path` as it. A full load, so the collections
 * open that account's data. */
export function switchAccount(userId: string, path = '/') {
  if (userId === getSignedInUser()?.id || !activateAccount(userId)) return;
  sessionStorage.setItem(SWITCHED_KEY, 'true');
  const target = new URL(accountPath(userId, path), window.location.href);
  // A change of fragment alone loads nothing.
  if (target.pathname + target.search === window.location.pathname + window.location.search) {
    window.history.replaceState(window.history.state, '', target);
    reloadPage();
  } else loadPage(target);
}

// Who this page was loaded for, still known after the account has been signed out.
const pageUser = getSignedInUser();

/**
 * Leaves an account that was signed out in another tab. This page holds its data and outbox,
 * so it loads again as another account, or at sign-in, once it holds no open draft the load
 * would drop. A switch in another tab changes nothing here; a reorder there changes only the
 * number in this page's address.
 */
export function followAccountChanges() {
  let stopWaiting: (() => void) | null = null;
  let leaving = false;
  const follow = () => {
    if (leaving || !pageAccountGone()) return;
    if (isUpdateReloadBlocked()) {
      stopWaiting ??= watchUpdateReloadBlocked(follow);
      return;
    }
    leaving = true;
    const user = pageUser;
    // The tab that signed it out could not delete a database this one had open.
    const cleared = user
      ? Promise.resolve(
          withAccountStorage(user.id, async () => {
            if (localStorage.getItem(removedKey(user.id)) !== 'true' || !pageAccountGone()) return;
            await clearLocalData(user.id);
          }),
        ).catch(() => {})
      : Promise.resolve();
    // Not a reload: the address names this account, and maybe a page the next does not have.
    void cleared.then(() => loadPage('/'));
  };
  const onStorage = (event: StorageEvent) => {
    if (event.storageArea !== localStorage) return;
    followAccountNumber();
    follow();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener('storage', onStorage);
    stopWaiting?.();
  };
}

/** Whether this page load is the one a switch asked for. True once. */
export function arrivedBySwitching() {
  const switched = sessionStorage.getItem(SWITCHED_KEY) === 'true';
  sessionStorage.removeItem(SWITCHED_KEY);
  return switched;
}

/** How many of an account's changes on this device have not reached the server. */
export async function unsyncedChanges({ user }: Account) {
  const queued = await countQueuedWrites(user.id);
  if (user.id !== getSignedInUser()?.id) return queued;
  const { pending, sharedTab } = getSyncStatus();
  // Another tab keeps the outbox, or this one does and its writes are in it. Those it could not
  // store are in neither.
  return sharedTab ? queued + pending : Math.max(queued, pending);
}

/**
 * While the session still stands, the server must stop sending this browser the account's
 * notifications. Not for long, though: a connection that never answers must not hold up
 * leaving, and then the browser drops its subscription instead, for the accounts that stay to
 * make again.
 */
async function stopRinging(account: Account) {
  const left = await Promise.race([
    leavePush(account).then(
      () => true,
      () => false,
    ),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 5000)),
  ]);
  if (!left) await dropPushSubscription().catch(() => undefined);
}

async function deleteData(userId: string) {
  await clearLocalData(userId).catch((error: unknown) => {
    // A tab that has it open deletes it as it leaves (`followAccountChanges`). What is left
    // after that goes with the next page to load (`finishSignOuts`).
    console.warn("Some of a signed-out account's data is still on this device.", error);
  });
}

/** Signs an account out of this device and deletes its data here. */
export async function signOutAccount(account: Account) {
  if (account.user.id === getSignedInUser()?.id) return signOutCurrentAccount();
  const { id } = account.user;
  localStorage.setItem(removedKey(id), 'true');
  await stopRinging(account);
  // Offline the server keeps the session until it expires; the device forgets it either way.
  await fetch(`${getServerUrl()}/api/auth/sign-out`, {
    method: 'POST',
    // The browser's own cookie is another account's session.
    credentials: 'omit',
    headers: { Authorization: `Bearer ${account.token}`, 'Content-Type': 'application/json' },
    body: '{}',
    signal: AbortSignal.timeout(5000),
  }).catch(() => undefined);
  await withAccountStorage(id, async () => {
    // A fresh sign-in can finish while the old session is being revoked remotely.
    if (localStorage.getItem(removedKey(id)) !== 'true') return;
    await deleteData(id);
    forgetAccount(id);
  });
  // The browser's subscription was dropped if the server could not be told; this makes one
  // again for the accounts that stay.
  void syncPush();
}

/** Signs out the account in use, then carries on as another if one is signed in. */
export async function signOutCurrentAccount() {
  const user = getSignedInUser();
  const account = getAccounts().find((other) => other.user.id === user?.id);
  if (user) localStorage.setItem(removedKey(user.id), 'true');
  // The accounts that stay signed in go on ringing.
  if (account) await stopRinging(account);
  else await dropPushSubscription().catch(() => undefined);
  // Offline the server keeps the session until it expires; the device forgets it either way.
  await authClient
    .signOut({ fetchOptions: { signal: AbortSignal.timeout(5000) } })
    .catch(() => undefined);
  const clean = async () => {
    if (user) await deleteData(user.id);
    clearAuthToken();
  };
  if (user) {
    await withAccountStorage(user.id, async () => {
      if (localStorage.getItem(removedKey(user.id)) === 'true') await clean();
    });
  } else await clean();
  const next = getAccounts()[0];
  if (next) activateAccount(next.user.id);
  // A full load drops this user's synced data from memory.
  loadPage(next ? accountPath(next.user.id) : '/login');
}
