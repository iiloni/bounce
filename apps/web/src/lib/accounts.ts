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
import { clearLocalData, deleteOnceFree } from './localData';
import { countQueuedWrites, isInUse } from './localStore';
import { loadPage, reloadPage } from './pageLoad';
import { dropPushSubscription, leavePush, syncPush } from './push';
import { getServerUrl } from './serverUrl';
import {
  callOffSignOut,
  countHeld,
  dropLeftHold,
  type GoesOn,
  isHeld,
  isLeaving,
  isLeavingMark,
  isSignOutOver,
  leftHold,
  markLeaving,
  SETTLE_MS,
  STUCK_MS,
  signOutLock,
  stillMarked,
  type Unsent,
} from './signOutMark';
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

/** What the device has of an account's session, to tell a new one from it. */
const tokenOf = (userId: string) =>
  getAccounts().find(({ user }) => user.id === userId)?.token ?? null;

// The session this page began with.
const pageToken = pageUser && tokenOf(pageUser.id);

/**
 * Whether an account that was signing out has a session other than that of `token`. While it still has
 * its mark, another tab may only be halfway through forgetting it: the next account's token is then
 * stored before the next account is.
 */
function hasNewSession(userId: string, token: string | null) {
  const now = tokenOf(userId);
  return !isLeaving(userId) && now !== null && now !== token;
}

/**
 * Signs an account out of this device: has the server let it go, then deletes what the device has of
 * it, its session last. From here on no tab saves or sends a change for it.
 *
 * Its user agreed to lose `agreed` changes, or any number if that is null. They are counted again
 * once no tab can save more. If there are more by then, nothing happens and it returns how many.
 *
 * It ends as soon as the account signs in again (`stillMarked`), and deletes no more. `token` is of the
 * session that is to end.
 */
async function leaveDevice(
  { user, token }: { user: Account['user']; token: string | null },
  agreed: number | null,
  {
    leaveServer,
    forget,
    onInUse,
  }: {
    leaveServer: (goesOn: GoesOn) => Promise<void>;
    forget: () => void;
    onInUse?: () => void;
  },
): Promise<Unsent | null> {
  const userId = user.id;
  const leave = async () => {
    // Whether it was cut short before, and is finished here.
    const wasLeaving = isLeaving(userId);
    // From before the waits: this tab can fall asleep in each of them.
    const goesOn = stillMarked(userId);
    if (agreed !== null || !wasLeaving) {
      // In turn with a count in another tab, which would let go of this mark as its own.
      const unsent = await withAccountStorage(userId, () => {
        // It signed in again while this waited. Its user was not asked about that session.
        if (hasNewSession(userId, token)) return { pending: null };
        if (agreed !== null) return countHeld(userId, agreed, () => unsyncedChanges({ user }));
        markLeaving(userId);
        return null;
      });
      if (unsent) return unsent;
    }
    try {
      await leaveServer(goesOn);
    } catch (error) {
      // The user is told that it failed, so all is as it was: nothing has been deleted yet.
      if (!wasLeaving) callOffSignOut(userId);
      throw error;
    }
    await withAccountStorage(userId, async () => {
      // A fresh sign-in can finish while the old session is being revoked remotely.
      if (!(await goesOn())) return;
      await deleteData(userId, goesOn, onInUse);
      if (await goesOn()) forget();
    });
    return null;
  };
  // Shared: two tabs that sign the same account out do not wait for each other.
  return navigator.locks
    ? navigator.locks.request(signOutLock(userId), { mode: 'shared' }, leave)
    : leave();
}

/** Without Web Locks nothing says that a sign-out has ended, so it gets longer than one takes. */
const SIGN_OUT_LIMIT_MS = 10_000;

/**
 * Waits until no other tab is signing the account out, or one has taken too long to. That tab's last
 * changes to local storage can arrive after its lock was taken or let go.
 */
async function signOutEnded(userId: string) {
  if (navigator.locks) {
    const limit = performance.now() + STUCK_MS;
    do await after(SETTLE_MS);
    while (!(await isSignOutOver(userId)) && performance.now() < limit);
  } else await after(SETTLE_MS + SIGN_OUT_LIMIT_MS);
  await after(SETTLE_MS);
}

/**
 * Leaves an account that was signed out in another tab. This page holds its data and outbox,
 * so it loads again as another account, or at sign-in, once it holds no open draft the load
 * would drop. A switch in another tab changes nothing here; a reorder there changes only the
 * number in this page's address.
 *
 * A sign-out whose tab closed midway, or is stuck, is finished here, as the next page to load would do
 * (`finishSignOuts`). Its user asked for it, and agreed to lose what was not sent. Nothing has been
 * saved since: this page would otherwise go on refusing every change.
 *
 * If the account signs in again before this page could leave, the page loads again: its outbox went
 * with the old session, so it can keep nothing. So it does if the sign-in went ahead of a stuck tab,
 * which may have deleted the outbox and not come to forgetting the account.
 *
 * One whose tab closed while it counted the unsent changes again is no sign-out yet: nobody has
 * agreed to that number. Then this page only goes on saving.
 */
export function followAccountChanges() {
  let stopWaiting: (() => void) | null = null;
  let leaving = false;
  let stopped = false;
  let looking = false;
  /** Whether a sign-out was left for this page to finish. */
  let interrupted = false;
  /** Whether the account has left since this page loaded, also if it is back. */
  let wasGone = false;
  /** Whether it was signing out at some time since then. */
  let wasLeaving = false;
  const lookForInterrupted = async () => {
    if (!pageUser || looking || interrupted || pageAccountGone() || !isHeld(pageUser.id)) return;
    looking = true;
    const hold = leftHold(pageUser.id);
    await signOutEnded(pageUser.id).catch(() => {});
    looking = false;
    if (stopped) return;
    if (hold) dropLeftHold(pageUser.id, hold);
    interrupted = isLeaving(pageUser.id);
    if (interrupted) follow();
    // It is counted once more.
    else void lookForInterrupted();
  };
  const follow = () => {
    // It may have signed in again since.
    if (pageUser && !isLeaving(pageUser.id)) interrupted = false;
    wasGone ||=
      pageAccountGone() ||
      (wasLeaving && pageUser !== null && hasNewSession(pageUser.id, pageToken));
    if (leaving || !(interrupted || wasGone)) return;
    if (isUpdateReloadBlocked()) {
      stopWaiting ??= watchUpdateReloadBlocked(follow);
      return;
    }
    leaving = true;
    if (wasGone && !pageAccountGone()) {
      reloadPage();
      return;
    }
    if (!wasGone) {
      signOutCurrentAccount().then(
        (unsent) => {
          if (!unsent) return;
          // It signed in again while this page waited for its turn.
          leaving = false;
          follow();
        },
        (error: unknown) => {
          // The next page to load finishes it.
          console.warn('A sign-out that was cut short could not be finished.', error);
          leaving = false;
        },
      );
      return;
    }
    const user = pageUser;
    const goesOn = stillMarked(user?.id ?? '');
    const isGone = async () => (await goesOn()) && pageAccountGone();
    // The tab that signed it out could not delete a database this one had open.
    const cleared = user
      ? Promise.resolve(
          withAccountStorage(user.id, async () => {
            if (await isGone()) await clearLocalData(user.id, isGone);
          }),
        ).catch(() => {})
      : Promise.resolve();
    // Not a reload: the address names this account, and maybe a page the next does not have.
    void cleared.then(() => loadPage('/'));
  };
  const noteLeaving = (event?: StorageEvent) => {
    if (!pageUser) return;
    // The mark can be gone again by the time a tab that slept hears of it.
    const wasMarked = event?.key === removedKey(pageUser.id) && isLeavingMark(event.newValue);
    wasLeaving ||= wasMarked || isLeaving(pageUser.id);
  };
  const onStorage = (event: StorageEvent) => {
    if (event.storageArea !== localStorage) return;
    noteLeaving(event);
    followAccountNumber();
    follow();
    void lookForInterrupted();
  };
  window.addEventListener('storage', onStorage);
  noteLeaving();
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
export async function unsyncedChanges({ user }: Pick<Account, 'user'>) {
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
 * session until it expires; the device forgets it either way. The notifications of an account that has
 * signed in again are left alone.
 */
async function leaveServer(
  account: Account | undefined,
  goesOn: GoesOn,
  endSession: () => Promise<unknown>,
) {
  const timeUp = after(SERVER_WAIT_MS);
  const quiet = account
    ? leavePush(account, goesOn).then(
        () => true,
        () => false,
      )
    : false;
  // Asked here too: after a slow server it takes a second, which `DROP_MS` does not allow for.
  if (!(await Promise.race([quiet, timeUp])) && (await goesOn()))
    await Promise.race([dropPushSubscription(goesOn).catch(() => undefined), after(DROP_MS)]);
  await Promise.race([endSession().catch(() => undefined), timeUp]);
}

async function deleteData(userId: string, goesOn: GoesOn, onInUse?: () => void) {
  await clearLocalData(userId, goesOn).catch((error: unknown) => {
    // A tab that has it open deletes it as it leaves (`followAccountChanges`), or this page once it
    // is free, if it stays. What is left after that goes with the next page to load
    // (`finishSignOuts`).
    if (onInUse && isInUse(error)) return onInUse();
    console.warn("Some of a signed-out account's data is still on this device.", error);
  });
}

/**
 * Signs an account out of this device and deletes its data here, unless it has more unsent changes
 * by now than the `agreed` ones that its user was told of (`leaveDevice`). Then it stays as it was,
 * and its user has to be asked again.
 */
export async function signOutAccount({ user, token }: Account, agreed: number | null) {
  const { id } = user;
  if (id === getSignedInUser()?.id) return signOutCurrentAccount(agreed);
  // It may have signed in again since the caller read it, as while its user was asked once more.
  const account = { user, token: tokenOf(id) ?? token };
  let inUse = false;
  const unsent = await leaveDevice(account, agreed, {
    leaveServer: (goesOn) =>
      leaveServer(account, goesOn, () =>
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
    onInUse: () => {
      inUse = true;
    },
  });
  if (unsent) return unsent;
  // This page stays, so no start follows to do it.
  if (inUse) void deleteOnceFree([id]);
  // The browser's subscription was dropped if the server could not be told; this makes one
  // again for the accounts that stay.
  void syncPush();
  return null;
}

/**
 * Signs out the account in use, then carries on as another if one is signed in. With `agreed`, only
 * as `signOutAccount` does. Without, its user has confirmed it already.
 */
export async function signOutCurrentAccount(agreed: number | null = null): Promise<Unsent | null> {
  const user = getSignedInUser();
  const account = getAccounts().find((other) => other.user.id === user?.id);
  // Read now: this device can have forgotten it by the time a late request is sent.
  const token = getAuthToken() ?? '';
  // The accounts that stay signed in go on ringing.
  const leave = (goesOn: GoesOn) =>
    leaveServer(account, goesOn, () =>
      authClient.signOut({ fetchOptions: { auth: { type: 'Bearer', token }, keepalive: true } }),
    );
  if (user) {
    const unsent = await leaveDevice({ user, token: account?.token ?? null }, agreed, {
      leaveServer: leave,
      forget: clearAuthToken,
    });
    if (unsent) return unsent;
  } else {
    // Nobody is known to sign in again without a user.
    await leave(async () => true);
    clearAuthToken();
  }
  // It signed in again meanwhile, in another tab, and this page goes on with that session.
  if (user && !pageAccountGone()) {
    loadPage(accountPath(user.id));
    return null;
  }
  const next = getAccounts()[0];
  if (next) activateAccount(next.user.id);
  // A full load drops this user's synced data from memory.
  loadPage(next ? accountPath(next.user.id) : '/login');
  return null;
}
