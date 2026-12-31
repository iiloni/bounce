import { Capacitor } from '@capacitor/core';
import { z } from 'zod';
import { api } from './api';
import { type Account, getAccounts, getSignedInUser, removedKey } from './auth';
import type { GoesOn } from './signOutMark';
import { createStore } from './store';

/**
 * Notifications in a browser or an installed web app come by Web Push (ADR 0007): this
 * device subscribes with its push service and gives the server the subscription, for every
 * account signed in on it.
 *
 * The Android app has no Web Push: it rings its own exact alarms (`nativeReminders.ts`), on or
 * off for every account signed in on the phone in the same way.
 *
 * - `needs-install`: iOS only allows push to a web app added to the Home Screen.
 * - `unsupported`: no push in this browser, or no service worker (the dev server has none), or
 *   an Android app built before it rang its own.
 * - `blocked`: the user turned notifications down in the browser or for the app.
 */
export type PushState = 'needs-install' | 'unsupported' | 'blocked' | 'off' | 'on';

const state = createStore<PushState | null>(null);
export const usePushState = state.use;

const exactAlarms = createStore(true);
/** False where Android rings reminders some minutes late, until the app may ring exactly. */
export const useExactAlarms = exactAlarms.use;

/** The Android app's own reminders, where its build has them. Loaded only there. */
async function native() {
  if (!Capacitor.isNativePlatform()) return null;
  const { nativeReminders, nativeRemindersAvailable } = await import('./nativeReminders');
  return nativeRemindersAvailable() ? nativeReminders : null;
}

/** Whether an account turned notifications on here. Deleted with its data (`localData.ts`). */
export const pushEnabledKey = (userId: string) => `bounce-push:${userId}`;
const isEnabled = (userId: string) => localStorage.getItem(pushEnabledKey(userId)) === 'true';

/**
 * Notifications are turned on for the device, and it then rings for every account signed in
 * on it: on for one of them is on for all, including one added later.
 */
const deviceWantsPush = () => getAccounts().some(({ user }) => isEnabled(user.id));

// Whose reminders the server may be sending to this browser's subscription: every account
// this device has registered on it and has not taken off again. One that is no longer signed
// in here left without saying so, and the subscription is replaced to be rid of it.
const OWNERS_KEY = 'bounce-push-owners';
const ownersSchema = z.object({ endpoint: z.string(), users: z.array(z.string()) });

function ownersRecord() {
  try {
    return ownersSchema.safeParse(JSON.parse(localStorage.getItem(OWNERS_KEY) ?? '')).data ?? null;
  } catch {
    return null;
  }
}

function owners(endpoint: string): string[] | null {
  const record = ownersRecord();
  return record?.endpoint === endpoint ? record.users : null;
}

function setOwners(endpoint: string, users: string[]) {
  localStorage.setItem(OWNERS_KEY, JSON.stringify({ endpoint, users: [...new Set(users)] }));
}

function isIos() {
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

function isInstalled() {
  return (
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    ('standalone' in navigator && navigator.standalone === true)
  );
}

async function registration() {
  if (!('serviceWorker' in navigator)) return null;
  return (await navigator.serviceWorker.getRegistration().catch(() => undefined)) ?? null;
}

const supported = () =>
  !Capacitor.isNativePlatform() && 'PushManager' in window && 'Notification' in window;

/** On the phone, runs `act` with its reminders, or throws for an app built before it had them. */
async function onPhone<T>(
  act: (reminders: NonNullable<Awaited<ReturnType<typeof native>>>) => Promise<T>,
) {
  const reminders = await native();
  if (!reminders) throw new Error('This app cannot show notifications. Update it to have them.');
  return act(reminders);
}

async function detect(): Promise<PushState> {
  if (Capacitor.isNativePlatform()) {
    const reminders = await native();
    if (!reminders) return 'unsupported';
    const status = await reminders.status();
    exactAlarms.set(status.exact);
    return status.state;
  }
  if (isIos() && !isInstalled()) return 'needs-install';
  if (!supported()) return 'unsupported';
  const worker = await registration();
  if (!worker) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  const subscription = await worker.pushManager.getSubscription().catch(() => null);
  return subscription && deviceWantsPush() ? 'on' : 'off';
}

export async function refreshPushState() {
  state.set(await detect());
}

/**
 * The accounts signed in here that are not on their way out. One signing out in another tab
 * is still listed, with a session that still works, until that tab forgets it; saving it
 * then would undo its leaving.
 */
const staying = () =>
  getAccounts().filter(({ user }) => localStorage.getItem(removedKey(user.id)) !== 'true');

const sameKey = (a: ArrayBuffer | null, b: Uint8Array) => {
  if (!a) return false;
  const bytes = new Uint8Array(a);
  return bytes.length === b.length && bytes.every((byte, index) => byte === b[index]);
};

function decodeKey(key: string) {
  const base64 = key.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
}

/**
 * This device's subscription under the server's key, made if it has none, and saved there
 * for every account signed in here. Throws if the account in use could not be saved.
 */
async function subscribe(worker: ServiceWorkerRegistration) {
  const accounts = staying();
  const ids = accounts.map(({ user }) => user.id);
  const key = decodeKey((await api.pushKey()).publicKey);
  let subscription = await worker.pushManager.getSubscription();
  const known = subscription && owners(subscription.endpoint);
  // A subscription made for another key (the server's was replaced) cannot be reused. Nor
  // can one that may still ring for someone who is not signed in here any more, or whose
  // owners this device has no record of.
  if (
    subscription &&
    (!sameKey(subscription.options.applicationServerKey, key) ||
      !known ||
      known.some((id) => !ids.includes(id)))
  ) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await worker.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: key,
  });
  const { endpoint, keys } = subscription.toJSON();
  if (!endpoint || !keys?.p256dh || !keys.auth) throw new Error('The browser gave no push keys.');
  // Recorded before asking: a request can reach the server and still fail here.
  setOwners(endpoint, ids);
  const current = getSignedInUser()?.id;
  // The account in use goes last: a server from before accounts shared a browser gives the
  // subscription to whoever saved it last.
  const ordered = [...accounts].sort(
    (a, b) => Number(a.user.id === current) - Number(b.user.id === current),
  );
  for (const account of ordered) {
    // Signed out, perhaps in another tab, since the loop began: saving it now would leave
    // its reminders arriving here with nobody left to take them off.
    if (!staying().some(({ user }) => user.id === account.user.id)) continue;
    try {
      await api.savePushSubscription(
        { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } },
        account.token,
      );
      localStorage.setItem(pushEnabledKey(account.user.id), 'true');
    } catch (error) {
      // Another account's session may have ended; the next launch tries it again.
      if (account.user.id === current) throw error;
    }
  }
  return subscription;
}

/**
 * One at a time: a launch's `syncPush` still giving the server the subscription must not
 * land after the `disablePush` that takes it away. Across tabs too, where Web Locks allow:
 * one tab signing an account out must not cross another tab's launch saving it.
 */
let queue: Promise<unknown> = Promise.resolve();
function inTurn<T>(task: () => Promise<T>): Promise<T> {
  const locked = (): Promise<T> =>
    navigator.locks ? navigator.locks.request('bounce-push', task) : task();
  const run = queue.then(locked, locked);
  queue = run.catch(() => {});
  return run;
}

/** Asks for permission and subscribes. Call from a tap: browsers only ask then. */
export async function enablePush() {
  if (Capacitor.isNativePlatform()) {
    return onPhone(async (reminders) => {
      await reminders.enable();
      await refreshPushState();
    });
  }
  if (!supported()) throw new Error('This browser cannot receive notifications.');
  // Asked before anything is awaited: Safari only shows the prompt while the tap is live.
  const asked = Notification.requestPermission();
  return inTurn(async () => {
    const permission = await asked;
    const worker = await registration();
    if (!worker) throw new Error('This browser cannot receive notifications.');
    if (permission !== 'granted') {
      state.set(Notification.permission === 'denied' ? 'blocked' : 'off');
      return;
    }
    await subscribe(worker);
    state.set('on');
  });
}

/**
 * Called from the tap that sets a reminder (docs/spec.md, Reminders): permission is asked for
 * then, the first time, and never at launch. A browser that was already asked keeps its answer:
 * granted with notifications turned off here was the user's choice, and denied is theirs too.
 * Returns null when nothing was asked.
 */
export function askForPushOnReminder(): Promise<void> | null {
  if (Capacitor.isNativePlatform()) return askOnPhone();
  if (!supported() || (isIos() && !isInstalled())) return null;
  if (Notification.permission !== 'default') return null;
  // Synchronously within the tap, which `enablePush` keeps by asking before anything awaits.
  return enablePush();
}

/** The Android app asks once too: a choice made in Settings, either way, stands. */
async function askOnPhone() {
  const reminders = await native();
  if (!reminders) return;
  const { chosen, state: current } = await reminders.status();
  if (chosen || current !== 'off') return;
  await reminders.enable();
  await refreshPushState();
}

const forgetEnabled = () => {
  for (const { user } of getAccounts()) localStorage.removeItem(pushEnabledKey(user.id));
};

/** Turns notifications off for the device: every account signed in on it stops ringing here. */
export function disablePush() {
  if (Capacitor.isNativePlatform()) {
    return onPhone(async (reminders) => {
      await reminders.disable();
      await refreshPushState();
    });
  }
  const accounts = getAccounts();
  const enabled = accounts.filter(({ user }) => isEnabled(user.id));
  forgetEnabled();
  return inTurn(async () => {
    const subscription = await (await registration())?.pushManager.getSubscription();
    if (subscription) {
      // The server forgets it first, while the endpoint still names it. Offline it cannot,
      // and learns from the push service instead: an unsubscribed endpoint answers "gone".
      const { endpoint } = subscription;
      const told = await Promise.allSettled(
        accounts.map(({ token }) => api.deletePushSubscription(endpoint, token)),
      );
      const dropped = await subscription.unsubscribe().catch(() => false);
      if (!dropped && told.some((result) => result.status === 'rejected')) {
        // Neither end let go, so this browser would still be sent someone's reminders: it
        // still says so, rather than showing off.
        for (const { user } of enabled) localStorage.setItem(pushEnabledKey(user.id), 'true');
        await refreshPushState();
        throw new Error('Could not turn notifications off.');
      }
      localStorage.removeItem(OWNERS_KEY);
    }
    await refreshPushState();
  });
}

/**
 * An account is signing out of this device: the server must stop sending this browser its
 * reminders, while the session still stands. Not for long, though: a connection that never
 * answers must not hold up leaving. The accounts that stay keep ringing. Once the sign-out no longer
 * `goesOn`, the account has signed in again, and what is here is the new session's.
 */
export async function leavePush(account: Account, goesOn: GoesOn) {
  if (Capacitor.isNativePlatform()) return leavePhone(account);
  if (!supported() || !(await goesOn())) return;
  const { id } = account.user;
  const wanted = deviceWantsPush();
  localStorage.removeItem(pushEnabledKey(id));
  // Notifications are on for the device: the accounts that stay keep them on, even one the
  // server has not yet been able to save.
  if (wanted) {
    for (const { user } of getAccounts()) {
      if (user.id !== id) localStorage.setItem(pushEnabledKey(user.id), 'true');
    }
  }
  return inTurn(async () => {
    const worker = await registration();
    if (!(await goesOn())) return;
    // Its reminders already showing would open an account that is no longer here.
    const shown = (await worker?.getNotifications?.().catch(() => [])) ?? [];
    for (const notification of shown) {
      const data: unknown = notification.data;
      if (data && typeof data === 'object' && 'userId' in data && data.userId === id) {
        notification.close();
      }
    }
    const subscription = await worker?.pushManager.getSubscription();
    if (!subscription || !(await goesOn())) return;
    const told = await api
      .deletePushSubscription(subscription.endpoint, account.token, AbortSignal.timeout(5000))
      .then(
        () => true,
        () => false,
      );
    if (told) {
      const users = owners(subscription.endpoint);
      if (users) {
        setOwners(
          subscription.endpoint,
          users.filter((user) => user !== id),
        );
      }
      return;
    }
    // The server could not be told, so the browser drops the subscription itself and the
    // push service refuses whatever is still sent. The accounts that stay subscribe again
    // at the next launch.
    if (!(await goesOn())) return;
    const dropped = await subscription.unsubscribe().catch(() => false);
    // Neither end let go. The owners still name this account, so the next launch replaces
    // the subscription; the caller may try dropping it again now.
    if (!dropped) throw new Error('Could not take the account off notifications.');
    localStorage.removeItem(OWNERS_KEY);
  });
}

/**
 * The phone keeps alarms and a token of its own for the account. The last account to leave
 * takes everything with it, and notifications are off for whoever signs in next.
 */
async function leavePhone(account: Account) {
  const reminders = await native();
  const staying = getAccounts().some(({ user }) => user.id !== account.user.id);
  await reminders?.clear(staying ? account.user.id : undefined);
}

/**
 * The browser stops taking anyone's pushes: for a sign-out that knows no account to leave, or whose
 * account could not be taken off in time. Not once the sign-out no longer `goesOn`: the subscription
 * can be the new session's by then. A sign-out does not wait for its turn here, so another tab can
 * renew the subscription during each wait: that one, and the record of its owners, stay.
 */
export async function dropPushSubscription(goesOn: GoesOn) {
  if (!supported()) return;
  const subscription = await (await registration())?.pushManager.getSubscription();
  if (!subscription || !(await goesOn())) return;
  // From the record, as asking the browser again would be one more wait.
  const isRenewed = () =>
    (ownersRecord()?.endpoint ?? subscription.endpoint) !== subscription.endpoint;
  if (isRenewed()) return;
  await subscription.unsubscribe().catch(() => {});
  if (!isRenewed()) localStorage.removeItem(OWNERS_KEY);
}

/**
 * For sign-outs a closed page left half done, whose accounts the server may still send this
 * browser's notifications: the subscription is dropped, after whatever push work is under way,
 * and the launch's `syncPush` makes it again for the accounts that stay. A page at sign-in runs no
 * `syncPush`, so it must not drop one that another tab has made since for accounts that all stay.
 */
export function dropLeftSubscription(goesOn: GoesOn) {
  const ringsForLeft = () => {
    const ids = staying().map(({ user }) => user.id);
    return ownersRecord()?.users.every((id) => ids.includes(id)) !== true;
  };
  return inTurn(() => dropPushSubscription(async () => (await goesOn()) && ringsForLeft()));
}

/**
 * Run at launch: a device with notifications on gives the server its subscription again,
 * for every account signed in on it. Browsers replace subscriptions (iOS drops them now and
 * then), a restored server backup may not hold this one, and an account may have been added.
 */
export function syncPush() {
  if (Capacitor.isNativePlatform()) return refreshPushState();
  return inTurn(async () => {
    try {
      const worker = await registration();
      if (worker && supported() && Notification.permission === 'granted' && deviceWantsPush()) {
        await subscribe(worker);
      } else if (worker && supported()) {
        // A subscription nobody here turned on was left by whoever used the browser
        // before, whose session ended without a sign-out. Dropped, so their reminders stop
        // arriving here.
        await (await worker.pushManager.getSubscription())?.unsubscribe();
        localStorage.removeItem(OWNERS_KEY);
      }
    } catch {
      // Offline; the next launch tries again.
    }
    await refreshPushState();
  });
}

export async function sendTestPush() {
  if (Capacitor.isNativePlatform()) return onPhone((reminders) => reminders.test());
  const subscription = await (await registration())?.pushManager.getSubscription();
  if (!subscription) throw new Error('Notifications are not on for this device.');
  const { sent } = await api.testPush(subscription.endpoint);
  if (sent === 0) throw new Error('The push service did not take the notification.');
}

/**
 * Answers the service worker, which looks for the tab showing a notification's account to
 * open it there: tabs can show different accounts.
 */
export function answerAccountQueries() {
  if (!('serviceWorker' in navigator)) return () => {};
  const listener = (event: MessageEvent) => {
    const data: unknown = event.data;
    if (data && typeof data === 'object' && 'type' in data && data.type === 'WHICH_ACCOUNT') {
      event.ports[0]?.postMessage(getSignedInUser()?.id ?? null);
    }
  };
  navigator.serviceWorker.addEventListener('message', listener);
  return () => navigator.serviceWorker.removeEventListener('message', listener);
}

/** Android's settings for the app's notifications, or for ringing at the minute. */
export async function openPhoneSettings(page: 'notifications' | 'exact') {
  await (await native())?.openSettings(page);
}
