// `auth.ts` imports this file too. Neither may use the other while it loads.
import { getAccounts, removedKey } from './auth';
import { createStore } from './store';

/**
 * How the tabs of a device know that an account is signing out: a mark in local storage, under
 * `removedKey`. This one stays until the account's data is gone, or until it signs in again. Any other
 * holds the account's changes only while they are counted, and nobody has agreed to lose those yet.
 */
const LEAVING = 'true';

const ownListeners = new Set<() => void>();

/** Whether a mark's value is that of an account that is signing out. */
export const isLeavingMark = (mark: string | null) => mark === LEAVING;

const readMark = (userId: string) => localStorage.getItem(removedKey(userId));

/** Whether the account is signing out, as its user confirmed. That is finished, whatever happens. */
export const isLeaving = (userId: string) => isLeavingMark(readMark(userId));

/** Whether no tab may save or send a change for the account now: it is leaving, or being counted. */
export const isHeld = (userId: string) => readMark(userId) !== null;

function setMark(userId: string, mark: string | null) {
  if (mark === null) localStorage.removeItem(removedKey(userId));
  else localStorage.setItem(removedKey(userId), mark);
  // The browser tells only the other tabs.
  for (const listener of [...ownListeners]) listener();
}

/** From here on no tab saves or sends a change for the account. */
export const markLeaving = (userId: string) => setMark(userId, LEAVING);

/** The account stays after all: its tabs save and send again, at once. */
export const callOffSignOut = (userId: string) => setMark(userId, null);

/** Held, shared with the others, by each tab that may save a change for the account. */
const savingLock = (userId: string) => `${removedKey(userId)}:saving`;

/** Held, shared with the others, by a tab that signs the account out. It goes with the tab. */
export const signOutLock = (userId: string) => `${removedKey(userId)}:running`;

/** Whether no tab is signing the account out. Not in line for the lock, or others would wait. */
export const isSignOutOver = (userId: string) =>
  navigator.locks.request(signOutLock(userId), { ifAvailable: true }, (lock) => lock !== null);

/** How long another tab's last changes to local storage can take to arrive here. */
export const SETTLE_MS = 1000;
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, SETTLE_MS));

/** Longer than a sign-out takes, or anything else that holds its locks, unless its tab is stuck. */
export const STUCK_MS = 20_000;

/**
 * Runs `work` with the lock `name`, and takes it from whoever has it once this tab has waited for too
 * long: a tab is stuck. Often that one, but it can also be one that has only just taken it over. Either
 * goes on with its work without the lock, so it has to look before each step (`stillMarked`).
 */
export async function withLock<T>(name: string, work: () => Promise<T> | T): Promise<T> {
  const { locks } = navigator;
  if (!locks) return work();
  const run: { working?: Promise<T> } = {};
  const begin = () => {
    run.working = (async () => work())();
    return run.working;
  };
  const signal = AbortSignal.timeout(STUCK_MS);
  await locks.request(name, { signal }, begin).catch((error: unknown) => {
    // Once the work has begun, it says itself how it ends, also if another tab takes the lock away.
    if (!run.working && !signal.aborted) throw error;
  });
  if (!run.working)
    await locks.request(name, { steal: true }, begin).catch((error: unknown) => {
      if (!run.working) throw error;
    });
  return run.working as Promise<T>;
}

/**
 * Whether a sign-out may delete more. Not once the account has signed in again, which takes its mark
 * away: what is on the device from then on can be the new session's. Ask right before each step.
 */
export type GoesOn = () => Promise<boolean>;

/**
 * Lets in what other tabs did while this one was asleep. A timer that is overdue as a tab wakes can run
 * before it hears of that. An answer from the browser, which no timer holds up, comes after it.
 */
const hearOthers = async (userId: string) => {
  const name = `${removedKey(userId)}:hear`;
  await navigator.locks?.request(name, { mode: 'shared' }, () => {}).catch(() => {});
};

/** How often to wait at most: the browser can be late with every timer of a tab that is hidden. */
const MOST_SETTLES = 3;

/** `GoesOn` for work that begins now, for as long as the account has `mark`. */
export function stillMarked(userId: string, mark = LEAVING): GoesOn {
  let looked = Date.now();
  // Shared, as steps that run side by side can ask at once.
  let settling: Promise<void> | null = null;
  return async () => {
    // This tab may have been asleep since, or in here, and not have heard yet of what others did.
    for (let waits = 0; waits < MOST_SETTLES; waits += 1) {
      if (!settling && Date.now() - looked <= 2 * SETTLE_MS) break;
      const from = Date.now();
      settling ??= settle().then(() => {
        looked = from;
        settling = null;
      });
      await settling;
    }
    // A new session is stored that long after the mark is gone, so there can be one by now. The last wait
    // may have been late too, and the tab may only just have woken up.
    if (Date.now() - looked > SETTLE_MS) await hearOthers(userId);
    looked = Date.now();
    return readMark(userId) === mark;
  };
}

const finishingSignOut = createStore(false);
/** Whether a sign-in on this page waits for a sign-out of the same account. */
export const useFinishingSignOut = finishingSignOut.use;

/**
 * Whether an account's mark is of a sign-out that can delete nothing more. The mark stays once it is
 * done, and forgetting the account is the last thing it does. Without Web Locks nothing says whether
 * another tab still deletes.
 */
async function isDone(userId: string) {
  const isListed = getAccounts().some(({ user }) => user.id === userId);
  return Boolean(navigator.locks) && isLeaving(userId) && !isListed && isSignOutOver(userId);
}

/**
 * Has `store` keep a new session once no tab deletes the account's data (`withAccountStorage`), or one
 * has taken too long to. The mark goes a moment before that. So a tab that is stuck, or has yet to
 * begin, sees that it is gone before there is anything of the new session to delete.
 */
export async function storeSession(userId: string, store: () => void) {
  const { locks } = navigator;
  const name = removedKey(userId);
  const storeAtOnce = async (isFree: boolean) => {
    if (!isFree || (isHeld(userId) && !(await isDone(userId)))) return false;
    store();
    return true;
  };
  const isStored = locks
    ? await locks.request(name, { ifAvailable: true }, (lock) => storeAtOnce(lock !== null))
    : await storeAtOnce(true);
  if (isStored) return;
  finishingSignOut.set(true);
  try {
    await withLock(name, async () => {
      setMark(userId, null);
      await settle();
      // It is added to the device's list of accounts, which another tab can have changed meanwhile.
      await hearOthers(userId);
      store();
    });
  } finally {
    finishingSignOut.set(false);
  }
}

/**
 * Lets a sign-out know when this page can save no more changes for the account: it has heard of the
 * mark, and `settled` those it was saving. For as long as the page is open.
 */
export async function tellWhenHeld(userId: string, settled: () => Promise<void>) {
  const { locks } = navigator;
  if (!locks) return;
  for (;;) {
    await untilSignOutMark(() => !isHeld(userId));
    await locks.request(savingLock(userId), { mode: 'shared' }, async () => {
      await untilSignOutMark(() => isHeld(userId));
      await settled();
    });
  }
}

/** Why an account was not signed out: how many unsent changes it has now, or null if unknown. */
export type Unsent = { pending: number | null };

/** When this tab last let go of an account whose changes it had counted, by the account's user. */
const letGoAt = new Map<string, number>();

/**
 * Holds the account's changes in every tab while `count` counts them, then has it leave if there are
 * no more than its user `agreed` to lose. Otherwise all go on, and it returns how many there are. If
 * this page closes before that, nobody takes it for a sign-out (`dropLeftHold`).
 */
export async function countHeld(
  userId: string,
  agreed: number,
  count: () => Promise<number>,
): Promise<Unsent | null> {
  // Another tab is signing it out, as its user confirmed there.
  if (isLeaving(userId)) return null;
  let leaves = false;
  // Never the same twice, for others to tell one that was left behind from the next.
  const mark = `counting ${Date.now()}`;
  setMark(userId, mark);
  const goesOn = stillMarked(userId, mark);
  try {
    // A tab that has yet to hear that the last count is over does not say that it may save again.
    const wait = (letGoAt.get(userId) ?? Number.NEGATIVE_INFINITY) + SETTLE_MS - performance.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    // A tab that does not answer in that time, as one the browser has frozen, has the mark by then.
    await navigator.locks
      ?.request(savingLock(userId), { signal: AbortSignal.timeout(SETTLE_MS) }, () => {})
      .catch(() => {});
    const pending = await count().catch(() => null);
    // It has signed in again meanwhile, and nobody agreed to lose anything of that session.
    if (!(await goesOn())) return { pending: null };
    leaves = pending !== null && pending <= agreed;
    return leaves ? null : { pending };
  } finally {
    if (readMark(userId) === mark) setMark(userId, leaves ? LEAVING : null);
    if (!leaves) letGoAt.set(userId, performance.now());
  }
}

/** The mark of a count, for `dropLeftHold` if its tab closes. Null when there is none. */
export const leftHold = (userId: string) => (isLeaving(userId) ? null : readMark(userId));

/** Lets the account's changes go on whose count a closed tab has left behind. */
export function dropLeftHold(userId: string, hold: string) {
  if (readMark(userId) === hold) setMark(userId, null);
}

/** Calls `listener` when a mark may have changed, in this tab or another. */
export function onSignOutMark(listener: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.storageArea === localStorage) listener();
  };
  window.addEventListener('storage', onStorage);
  ownListeners.add(listener);
  return () => {
    window.removeEventListener('storage', onStorage);
    ownListeners.delete(listener);
  };
}

/** Settles once `test`, which reads the marks, is true. */
export function untilSignOutMark(test: () => boolean) {
  return new Promise<void>((resolve) => {
    const stop = onSignOutMark(check);
    function check() {
      if (!test()) return;
      stop();
      resolve();
    }
    check();
  });
}
