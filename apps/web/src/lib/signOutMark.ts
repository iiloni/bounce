import { removedKey } from './auth';

/**
 * How the tabs of a device know that an account is signing out: a mark in local storage, under
 * `removedKey`. It stays until the account's data is gone, or until it signs in again.
 */
const LEAVING = 'true';

const ownListeners = new Set<() => void>();

const readMark = (userId: string) => localStorage.getItem(removedKey(userId));

/** Whether the account is signing out, as its user confirmed. That is finished, whatever happens. */
export const isLeaving = (userId: string) => readMark(userId) === LEAVING;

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
