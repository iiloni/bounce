import {
  type Account,
  accountPath,
  activateAccount,
  authClient,
  clearAuthToken,
  followAccountNumber,
  forgetAccount,
  getAccounts,
  getAuthToken,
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
import { callOffSignOut, isLeaving, markLeaving } from './signOutMark';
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

const after = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Held by a tab that is signing the account out, so the browser lets go of it with the tab. */
const signOutLock = (userId: string) => `${removedKey(userId)}:running`;

/**
 * Signs an account out of this device: has the server let it go, then deletes what the device has of
 * it, its session last. From here on no tab saves or sends a change for it.
 */
async function leaveDevice(
  userId: string,
  { leaveServer, forget }: { leaveServer: () => Promise<void>; forget: () => void },
) {
  const leave = async () => {
    // Whether it was cut short before, and is finished here.
    const wasLeaving = isLeaving(userId);
    markLeaving(userId);
    try {
      await leaveServer();
    } catch (error) {
      // The user is told that it failed, so all is as it was: nothing has been deleted yet.
      if (!wasLeaving) callOffSignOut(userId);
      throw error;
    }
    await withAccountStorage(userId, async () => {
      // A fresh sign-in can finish while the old session is being revoked remotely.
      if (!isLeaving(userId)) return;
      await deleteData(userId);
      forget();
    });
  };
  // Shared: two tabs that sign the same account out do not wait for each other.
  if (navigator.locks)
    await navigator.locks.request(signOutLock(userId), { mode: 'shared' }, leave);
  else await leave();
}

/**
 * How long another tab's last changes to local storage can take to arrive here, which may be after
 * its lock was taken or let go.
 */
const SETTLE_MS = 1000;
/** Without Web Locks nothing says that a sign-out has ended, so it gets longer than one takes. */
const SIGN_OUT_LIMIT_MS = 10_000;

/** Waits until no other tab is signing the account out. */
async function signOutEnded(userId: string) {
  const isFree = () =>
    // Not in line for it, or a sign-out that is asked for in this tab would wait behind that.
    navigator.locks.request(signOutLock(userId), { ifAvailable: true }, (lock) => lock !== null);
  if (navigator.locks) {
    do await after(SETTLE_MS);
    while (!(await isFree()));
  } else await after(SETTLE_MS + SIGN_OUT_LIMIT_MS);
  await after(SETTLE_MS);
}

/**
 * Leaves an account that was signed out in another tab. This page holds its data and outbox,
 * so it loads again as another account, or at sign-in, once it holds no open draft the load
 * would drop. A switch in another tab changes nothing here; a reorder there changes only the
 * number in this page's address.
 *
 * A sign-out whose tab closed midway is finished here, as the next page to load would do
 * (`finishSignOuts`). Its user asked for it, and agreed to lose what was not sent. Nothing has been
 * saved since: this page would otherwise go on refusing every change.
 */
export function followAccountChanges() {
  let stopWaiting: (() => void) | null = null;
  let leaving = false;
  let stopped = false;
  let looking = false;
  /** Whether a sign-out was left for this page to finish. */
  let interrupted = false;
  const lookForInterrupted = async () => {
    if (!pageUser || looking || interrupted || pageAccountGone() || !isLeaving(pageUser.id)) return;
    looking = true;
    await signOutEnded(pageUser.id).catch(() => {});
    looking = false;
    if (stopped) return;
    interrupted = true;
    follow();
  };
  const follow = () => {
    // It may have signed in again since.
    if (pageUser && !isLeaving(pageUser.id)) interrupted = false;
    if (leaving || !(interrupted || pageAccountGone())) return;
    if (isUpdateReloadBlocked()) {
      stopWaiting ??= watchUpdateReloadBlocked(follow);
      return;
    }
    leaving = true;
    if (!pageAccountGone()) {
      signOutCurrentAccount().catch((error: unknown) => {
        // The next page to load finishes it.
        console.warn('A sign-out that was cut short could not be finished.', error);
        leaving = false;
      });
      return;
    }
    const user = pageUser;
    // The tab that signed it out could not delete a database this one had open.
    const cleared = user
      ? Promise.resolve(
          withAccountStorage(user.id, async () => {
            if (!isLeaving(user.id) || !pageAccountGone()) return;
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
    void lookForInterrupted();
  };
  window.addEventListener('storage', onStorage);
  void lookForInterrupted();
  return () => {
    stopped = true;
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

/** How long signing out waits for the server in all: for its notifications, then its session. */
const SERVER_WAIT_MS = 5000;
/** How long after that for the browser, which takes a moment to drop its subscription. */
const DROP_MS = 1000;

/**
 * Has the server let an account go, as far as it answers in time. While the session still stands,
 * it must stop sending this browser the account's notifications. If it does not in that time, the
 * browser drops its subscription instead, for the accounts that stay to make again. `endSession`
 * is asked even with no time left, and has to outlive the page. Offline the server keeps the
 * session until it expires; the device forgets it either way.
 */
async function leaveServer(account: Account | undefined, endSession: () => Promise<unknown>) {
  const timeUp = after(SERVER_WAIT_MS);
  const quiet = account
    ? leavePush(account).then(
        () => true,
        () => false,
      )
    : false;
  if (!(await Promise.race([quiet, timeUp])))
    await Promise.race([dropPushSubscription().catch(() => undefined), after(DROP_MS)]);
  await Promise.race([endSession().catch(() => undefined), timeUp]);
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
  await leaveDevice(id, {
    leaveServer: () =>
      leaveServer(account, () =>
        fetch(`${getServerUrl()}/api/auth/sign-out`, {
          method: 'POST',
          // The browser's own cookie is another account's session.
          credentials: 'omit',
          headers: { Authorization: `Bearer ${account.token}`, 'Content-Type': 'application/json' },
          body: '{}',
          keepalive: true,
        }),
      ),
    forget: () => forgetAccount(id),
  });
  // The browser's subscription was dropped if the server could not be told; this makes one
  // again for the accounts that stay.
  void syncPush();
}

/** Signs out the account in use, then carries on as another if one is signed in. */
export async function signOutCurrentAccount() {
  const user = getSignedInUser();
  const account = getAccounts().find((other) => other.user.id === user?.id);
  // Read now: this device can have forgotten it by the time a late request is sent.
  const token = getAuthToken() ?? '';
  // The accounts that stay signed in go on ringing.
  const leave = () =>
    leaveServer(account, () =>
      authClient.signOut({ fetchOptions: { auth: { type: 'Bearer', token }, keepalive: true } }),
    );
  if (user) await leaveDevice(user.id, { leaveServer: leave, forget: clearAuthToken });
  else {
    await leave();
    clearAuthToken();
  }
  // It signed in again meanwhile, in another tab, and this page goes on with that session.
  if (user && !pageAccountGone()) return loadPage(accountPath(user.id));
  const next = getAccounts()[0];
  if (next) activateAccount(next.user.id);
  // A full load drops this user's synced data from memory.
  loadPage(next ? accountPath(next.user.id) : '/login');
}
