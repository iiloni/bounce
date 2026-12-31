import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Account } from './auth';

const ada: Account = { user: { id: 'ada', name: 'Ada', email: 'ada@example.com' }, token: 'a' };
const bob: Account = { user: { id: 'bob', name: '', email: 'bob@example.com' }, token: 'b' };
// URL-safe base64 of three bytes, standing in for the server's key.
const KEY = 'AQID';

const mocks = vi.hoisted(() => ({
  native: false,
  accounts: [] as Account[],
  save: vi.fn(),
  remove: vi.fn(),
  test: vi.fn(),
}));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => mocks.native } }));
vi.mock('./auth', () => ({
  removedKey: (userId: string) => `bounce-account-removed:${userId}`,
  getAccounts: () => mocks.accounts,
  getSignedInUser: () => mocks.accounts[0]?.user ?? null,
}));
/** The Android app's own notifications (`nativeReminders.ts`), as the phone keeps them. */
const phone = vi.hoisted(() => ({
  available: true,
  enabled: false,
  chosen: false,
  permission: 'prompt' as 'granted' | 'prompt' | 'denied',
  exact: true,
  enable: vi.fn(),
  disable: vi.fn(),
  test: vi.fn(),
  clear: vi.fn(),
  openSettings: vi.fn(),
}));
vi.mock('./nativeReminders', () => ({
  nativeRemindersAvailable: () => phone.available,
  nativeReminders: {
    status: async () => ({
      state:
        phone.permission === 'denied'
          ? 'blocked'
          : phone.enabled && phone.permission === 'granted'
            ? 'on'
            : 'off',
      chosen: phone.chosen,
      exact: phone.exact,
    }),
    enable: phone.enable,
    disable: phone.disable,
    test: phone.test,
    clear: phone.clear,
    openSettings: phone.openSettings,
  },
}));
vi.mock('./api', () => ({
  api: {
    pushKey: async () => ({ publicKey: KEY }),
    savePushSubscription: mocks.save,
    deletePushSubscription: mocks.remove,
    testPush: mocks.test,
  },
}));

import { renderHook } from '@testing-library/react';
import {
  answerAccountQueries,
  askForPushOnReminder,
  disablePush,
  dropLeftSubscription,
  dropPushSubscription,
  enablePush,
  leavePush,
  openPhoneSettings,
  refreshPushState,
  sendTestPush,
  syncPush,
  useExactAlarms,
  usePushState,
} from './push';
import { stillMarked } from './signOutMark';

/** A browser's push manager, holding at most one subscription as a real one does. */
function browser({ permission = 'granted' as NotificationPermission } = {}) {
  let made = 0;
  const shown: { data: unknown; close: ReturnType<typeof vi.fn> }[] = [];
  let current: ReturnType<typeof subscription> | null = null;
  function subscription() {
    const endpoint = `https://push.example/${++made}`;
    const self = {
      endpoint,
      options: { applicationServerKey: new Uint8Array([1, 2, 3]).buffer },
      toJSON: () => ({ endpoint, keys: { p256dh: 'p', auth: 'a' } }),
      unsubscribe: vi.fn(async () => {
        if (current === self) current = null;
        return true;
      }),
    };
    return self;
  }
  const pushManager = {
    getSubscription: async () => current,
    subscribe: vi.fn(async () => {
      current = subscription();
      return current;
    }),
  };
  const listeners = new Set<(event: MessageEvent) => void>();
  let ready = Promise.resolve();
  vi.stubGlobal('navigator', {
    ...navigator,
    serviceWorker: {
      getRegistration: async () => {
        await ready;
        return { pushManager, getNotifications: async () => shown };
      },
      addEventListener: (_type: string, listener: (event: MessageEvent) => void) =>
        listeners.add(listener),
      removeEventListener: (_type: string, listener: (event: MessageEvent) => void) =>
        listeners.delete(listener),
    },
  });
  vi.stubGlobal('PushManager', class {});
  const notification = {
    permission,
    requestPermission: vi.fn(async () => notification.permission),
  };
  vi.stubGlobal('Notification', notification);
  return {
    pushManager,
    notification,
    endpoint: () => current?.endpoint ?? null,
    current: () => current,
    /** Has the browser keep back its service worker until the function it returns is called. */
    holdWorker: () => {
      let release = () => {};
      ready = new Promise((resolve) => {
        release = resolve;
      });
      return () => release();
    },
    show: (data: unknown) => {
      const close = vi.fn();
      shown.push({ data, close });
      return close;
    },
    post: (event: MessageEvent) => {
      for (const listener of listeners) listener(event);
    },
  };
}

const savedFor = () => mocks.save.mock.calls.map(([, token]) => token);

afterEach(() => vi.unstubAllGlobals());

beforeEach(() => {
  vi.clearAllMocks();
  mocks.native = false;
  localStorage.clear();
  mocks.accounts = [ada, bob];
  mocks.save.mockResolvedValue({ ok: true });
  mocks.remove.mockResolvedValue({ ok: true });
  mocks.test.mockResolvedValue({ sent: 1 });
  Object.assign(phone, {
    available: true,
    enabled: false,
    chosen: false,
    permission: 'prompt',
    exact: true,
  });
  phone.enable.mockImplementation(async () => {
    if (phone.permission === 'prompt') phone.permission = 'granted';
    Object.assign(phone, { enabled: phone.permission === 'granted', chosen: true });
  });
  phone.disable.mockImplementation(async () => {
    Object.assign(phone, { enabled: false, chosen: true });
  });
  phone.test.mockResolvedValue(undefined);
  phone.clear.mockResolvedValue(undefined);
  phone.openSettings.mockResolvedValue(undefined);
});

describe('notifications for every account on the device', () => {
  it('registers the browser for each signed-in account, the one in use last', async () => {
    const { endpoint } = browser();
    localStorage.setItem('bounce-push:ada', 'true');
    await syncPush();
    expect(endpoint()).toBe('https://push.example/1');
    expect(savedFor()).toEqual(['b', 'a']);
    // An account added while notifications are on rings without being turned on itself.
    expect(localStorage.getItem('bounce-push:bob')).toBe('true');
  });

  it('keeps the subscription across launches', async () => {
    const { pushManager, endpoint } = browser();
    localStorage.setItem('bounce-push:ada', 'true');
    await syncPush();
    await syncPush();
    expect(pushManager.subscribe).toHaveBeenCalledTimes(1);
    expect(endpoint()).toBe('https://push.example/1');
  });

  it('replaces a subscription that may still ring for someone no longer signed in', async () => {
    const { endpoint } = browser();
    localStorage.setItem('bounce-push:ada', 'true');
    await syncPush();
    // Bob's session ended without the server being told to stop.
    mocks.accounts = [ada];
    mocks.save.mockClear();
    await syncPush();
    expect(endpoint()).toBe('https://push.example/2');
    expect(savedFor()).toEqual(['a']);
  });

  it('replaces a subscription from before the device recorded whose it was', async () => {
    const { pushManager, endpoint } = browser();
    await pushManager.subscribe();
    localStorage.setItem('bounce-push:ada', 'true');
    await syncPush();
    expect(endpoint()).toBe('https://push.example/2');
  });

  it('carries on when another account cannot be saved', async () => {
    browser();
    localStorage.setItem('bounce-push:ada', 'true');
    mocks.save.mockImplementation(async (_body: unknown, token: string) => {
      if (token === 'b') throw new Error('401');
      return { ok: true };
    });
    await syncPush();
    expect(savedFor()).toEqual(['b', 'a']);
    expect(localStorage.getItem('bounce-push:bob')).toBeNull();
  });

  it('drops a subscription nobody signed in here turned on', async () => {
    const { pushManager, endpoint } = browser();
    await pushManager.subscribe();
    await syncPush();
    expect(endpoint()).toBeNull();
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('takes one account off the subscription and leaves the rest ringing', async () => {
    const { endpoint } = browser();
    localStorage.setItem('bounce-push:ada', 'true');
    await syncPush();
    await leavePush(bob, async () => true);
    expect(mocks.remove).toHaveBeenCalledWith('https://push.example/1', 'b', expect.anything());
    expect(endpoint()).toBe('https://push.example/1');
    expect(localStorage.getItem('bounce-push:bob')).toBeNull();
    // Bob is gone from the device and from the subscription, so it need not be replaced.
    mocks.accounts = [ada];
    await syncPush();
    expect(endpoint()).toBe('https://push.example/1');
  });

  it('stays on for the accounts that remain when the one that turned it on leaves', async () => {
    const { endpoint } = browser();
    localStorage.setItem('bounce-push:ada', 'true');
    // Bob has not been saved yet, so only Ada carries the device's choice.
    await leavePush(ada, async () => true);
    mocks.accounts = [bob];
    await syncPush();
    expect(endpoint()).not.toBeNull();
    expect(savedFor()).toEqual(['b']);
  });

  it('does not save an account that signed out while the others were being saved', async () => {
    browser();
    localStorage.setItem('bounce-push:ada', 'true');
    mocks.accounts = [ada, bob];
    mocks.save.mockImplementation(async () => {
      // Signed out in another tab while this launch was at work.
      mocks.accounts = [];
      return { ok: true };
    });
    await syncPush();
    expect(mocks.save).toHaveBeenCalledTimes(1);
  });

  it('drops the subscription when the server cannot be told an account left', async () => {
    const { endpoint } = browser();
    localStorage.setItem('bounce-push:ada', 'true');
    await syncPush();
    mocks.remove.mockRejectedValue(new Error('offline'));
    await leavePush(bob, async () => true);
    expect(endpoint()).toBeNull();
    // The account that stays subscribes again.
    mocks.accounts = [ada];
    await syncPush();
    expect(endpoint()).toBe('https://push.example/2');
  });
});

describe('an account signing out in another tab', () => {
  it('is not saved again while it leaves', async () => {
    browser();
    localStorage.setItem('bounce-push:ada', 'true');
    // Bob's tab has asked the server to forget him, and has yet to forget his session.
    localStorage.setItem('bounce-account-removed:bob', 'true');
    await syncPush();
    expect(savedFor()).toEqual(['a']);
  });

  it('is not saved when it starts leaving while the others are being saved', async () => {
    browser();
    localStorage.setItem('bounce-push:ada', 'true');
    mocks.save.mockImplementation(async () => {
      localStorage.setItem('bounce-account-removed:ada', 'true');
      return { ok: true };
    });
    await syncPush();
    // Bob is saved first, as the account not in use; Ada has started leaving by her turn.
    expect(savedFor()).toEqual(['b']);
  });
});

describe('turning notifications on and off', () => {
  it('asks, subscribes for every account and shows them on', async () => {
    const { notification, endpoint } = browser({ permission: 'default' });
    notification.requestPermission.mockImplementation(async () => {
      notification.permission = 'granted';
      return 'granted';
    });
    const { result } = renderHook(() => usePushState());
    await enablePush();
    expect(notification.requestPermission).toHaveBeenCalledOnce();
    expect(endpoint()).toBe('https://push.example/1');
    expect(savedFor()).toEqual(['b', 'a']);
    expect(localStorage.getItem('bounce-push:ada')).toBe('true');
    await vi.waitFor(() => expect(result.current).toBe('on'));
  });

  it('stays off when the browser is not allowed to notify', async () => {
    const { notification, endpoint } = browser({ permission: 'default' });
    notification.requestPermission.mockImplementation(async () => {
      notification.permission = 'denied';
      return 'denied';
    });
    const { result } = renderHook(() => usePushState());
    await enablePush();
    expect(endpoint()).toBeNull();
    expect(mocks.save).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(result.current).toBe('blocked'));
  });

  it('turns them off for every account on the device', async () => {
    const { endpoint } = browser();
    localStorage.setItem('bounce-push:ada', 'true');
    await syncPush();
    await disablePush();
    expect(mocks.remove.mock.calls.map(([url, token]) => [url, token])).toEqual([
      ['https://push.example/1', 'a'],
      ['https://push.example/1', 'b'],
    ]);
    expect(endpoint()).toBeNull();
    expect(localStorage.getItem('bounce-push:ada')).toBeNull();
    expect(localStorage.getItem('bounce-push:bob')).toBeNull();
  });

  it('stays on when neither the server nor the browser lets go', async () => {
    const { current } = browser();
    localStorage.setItem('bounce-push:ada', 'true');
    await syncPush();
    mocks.remove.mockRejectedValue(new Error('offline'));
    current()?.unsubscribe.mockResolvedValueOnce(false);
    const { result } = renderHook(() => usePushState());
    await expect(disablePush()).rejects.toThrow('Could not turn notifications off');
    expect(localStorage.getItem('bounce-push:ada')).toBe('true');
    await vi.waitFor(() => expect(result.current).toBe('on'));
  });

  it('sends a test to this browser only', async () => {
    browser();
    await expect(sendTestPush()).rejects.toThrow('not on');
    localStorage.setItem('bounce-push:ada', 'true');
    await syncPush();
    await sendTestPush();
    expect(mocks.test).toHaveBeenCalledWith('https://push.example/1');
    mocks.test.mockResolvedValue({ sent: 0 });
    await expect(sendTestPush()).rejects.toThrow('did not take');
  });

  it('says why it cannot be on here', async () => {
    const { result } = renderHook(() => usePushState());
    // No service worker, as on the development server.
    await refreshPushState();
    expect(result.current).toBe('unsupported');
    browser({ permission: 'denied' });
    await refreshPushState();
    await vi.waitFor(() => expect(result.current).toBe('blocked'));
    vi.stubGlobal('navigator', { ...navigator, userAgent: 'iPhone', standalone: false });
    await refreshPushState();
    await vi.waitFor(() => expect(result.current).toBe('needs-install'));
  });
});

describe('asking when a reminder is first set', () => {
  it('asks a browser that was never asked, and turns notifications on', async () => {
    const { notification, endpoint } = browser({ permission: 'default' });
    notification.requestPermission.mockImplementation(async () => {
      notification.permission = 'granted';
      return 'granted';
    });
    await askForPushOnReminder();
    expect(notification.requestPermission).toHaveBeenCalledOnce();
    expect(endpoint()).toBe('https://push.example/1');
  });

  it('leaves an answer already given alone', async () => {
    for (const permission of ['granted', 'denied'] as const) {
      const { notification, pushManager } = browser({ permission });
      expect(askForPushOnReminder()).toBeNull();
      expect(notification.requestPermission).not.toHaveBeenCalled();
      expect(pushManager.subscribe).not.toHaveBeenCalled();
    }
  });

  it('asks nothing where there are no notifications to give', () => {
    const { notification } = browser({ permission: 'default' });
    vi.stubGlobal('navigator', { ...navigator, userAgent: 'iPhone', standalone: false });
    expect(askForPushOnReminder()).toBeNull();
    expect(notification.requestPermission).not.toHaveBeenCalled();
  });
});

describe('the Android app', () => {
  it('rings its own reminders, on and off for every account, with no Web Push', async () => {
    const { pushManager, show } = browser();
    mocks.native = true;
    const close = show({ trackerId: null, userId: 'bob' });
    const { result } = renderHook(() => usePushState());
    await syncPush();
    await vi.waitFor(() => expect(result.current).toBe('off'));
    await enablePush();
    expect(phone.enable).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(result.current).toBe('on'));
    await sendTestPush();
    expect(phone.test).toHaveBeenCalledOnce();
    await disablePush();
    await vi.waitFor(() => expect(result.current).toBe('off'));
    expect(pushManager.subscribe).not.toHaveBeenCalled();
    expect(mocks.save).not.toHaveBeenCalled();
    expect(mocks.test).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
  });

  it('says when Android blocks notifications or rings late, and opens its settings', async () => {
    mocks.native = true;
    phone.permission = 'denied';
    const { result } = renderHook(() => [usePushState(), useExactAlarms()] as const);
    await refreshPushState();
    await vi.waitFor(() => expect(result.current).toEqual(['blocked', true]));
    Object.assign(phone, { permission: 'granted', enabled: true, exact: false });
    await refreshPushState();
    await vi.waitFor(() => expect(result.current).toEqual(['on', false]));
    await openPhoneSettings('exact');
    expect(phone.openSettings).toHaveBeenCalledWith('exact');
    phone.exact = true;
    await refreshPushState();
    await vi.waitFor(() => expect(result.current).toEqual(['on', true]));
  });

  it('asks once, when the first reminder is set, and keeps a choice made in Settings', async () => {
    mocks.native = true;
    await askForPushOnReminder();
    expect(phone.enable).toHaveBeenCalledOnce();
    expect(phone.enabled).toBe(true);
    await disablePush();
    await askForPushOnReminder();
    expect(phone.enable).toHaveBeenCalledOnce();
    expect(phone.enabled).toBe(false);
  });

  it('takes a leaving account’s alarms, and everything with the last one', async () => {
    const { show } = browser();
    mocks.native = true;
    const close = show({ trackerId: null, userId: 'bob' });
    await leavePush(bob, async () => true);
    expect(phone.clear).toHaveBeenLastCalledWith('bob');
    mocks.accounts = [bob];
    await leavePush(bob, async () => true);
    expect(phone.clear).toHaveBeenLastCalledWith(undefined);
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
  });

  it('says to update an app built before it rang its own reminders', async () => {
    mocks.native = true;
    phone.available = false;
    const { result } = renderHook(() => usePushState());
    await syncPush();
    await vi.waitFor(() => expect(result.current).toBe('unsupported'));
    await expect(enablePush()).rejects.toThrow('cannot show notifications');
    await askForPushOnReminder();
    await leavePush(bob, async () => true);
    expect(phone.enable).not.toHaveBeenCalled();
    expect(phone.clear).not.toHaveBeenCalled();
  });
});

describe('an account leaving the device', () => {
  it('is taken off by dropping the subscription when its sign-out was cut short', async () => {
    const { endpoint } = browser();
    localStorage.setItem('bounce-push:ada', 'true');
    await syncPush();
    // Bob's, which the page that finishes it has forgotten.
    mocks.accounts = [ada];
    await dropLeftSubscription(async () => true);
    expect(endpoint()).toBeNull();
    // The launch that follows makes a new one for those still here.
    await syncPush();
    expect(endpoint()).toBe('https://push.example/2');
  });

  it('says so when neither the server nor the browser let go', async () => {
    const { current, endpoint } = browser();
    localStorage.setItem('bounce-push:ada', 'true');
    await syncPush();
    mocks.remove.mockRejectedValue(new Error('offline'));
    current()?.unsubscribe.mockResolvedValueOnce(false);
    await expect(leavePush(bob, async () => true)).rejects.toThrow(
      'Could not take the account off',
    );
    // The owners still name Bob, so the next launch replaces the subscription.
    mocks.accounts = [ada];
    await syncPush();
    expect(endpoint()).toBe('https://push.example/2');
  });

  it.each([
    ['before anything', 0],
    ['before its turn', 1],
    ['before the server is told', 2],
    ['before the browser drops the subscription', 3],
  ])('keeps the new session’s notifications if it signs in again %s', async (_, steps) => {
    const { endpoint, show } = browser();
    localStorage.setItem('bounce-push:ada', 'true');
    await syncPush();
    mocks.remove.mockRejectedValue(new Error('offline'));
    const close = show({ trackerId: null, userId: 'bob' });
    localStorage.setItem('bounce-push:bob', 'true');
    let left = steps;
    await leavePush(bob, async () => left-- > 0);
    expect(endpoint()).toBe('https://push.example/1');
    expect(localStorage.getItem('bounce-push:bob')).toBe(steps === 0 ? 'true' : null);
    expect(mocks.remove).toHaveBeenCalledTimes(steps === 3 ? 1 : 0);
    expect(close).toHaveBeenCalledTimes(steps > 1 ? 1 : 0);
  });

  describe.each([
    ['its sign-out drops the subscription', dropPushSubscription],
    ['the next page finishes its sign-out', dropLeftSubscription],
  ])('while %s', (_, drop) => {
    const mark = 'bounce-account-removed:bob';
    afterEach(() => vi.useRealTimers());

    /** Begins to drop the subscription for Bob, in a tab that sleeps while it waits for the browser. */
    async function sleepWhileDropping() {
      const { endpoint, holdWorker } = browser();
      localStorage.setItem('bounce-push:ada', 'true');
      await syncPush();
      vi.useFakeTimers();
      localStorage.setItem(mark, 'true');
      const wake = holdWorker();
      const dropped = drop(stillMarked('bob'));
      await vi.advanceTimersByTimeAsync(0);
      vi.setSystemTime(Date.now() + 60_000);
      return { endpoint, dropped, wake };
    }

    it('keeps the subscription if it signs in again', async () => {
      const { endpoint, dropped, wake } = await sleepWhileDropping();
      wake();
      // Only now does the tab hear of that.
      await vi.advanceTimersByTimeAsync(500);
      localStorage.removeItem(mark);
      await vi.advanceTimersByTimeAsync(1000);
      await dropped;
      expect(endpoint()).toBe('https://push.example/1');
      expect(localStorage.getItem('bounce-push-owners')).toContain('https://push.example/1');
    });

    it('loses it if it has really left', async () => {
      const { endpoint, dropped, wake } = await sleepWhileDropping();
      wake();
      await vi.advanceTimersByTimeAsync(1000);
      await dropped;
      expect(endpoint()).toBeNull();
      expect(localStorage.getItem('bounce-push-owners')).toBeNull();
    });
  });

  it('leaves alone a subscription that another tab renews before it is dropped', async () => {
    const { endpoint, pushManager } = browser();
    localStorage.setItem('bounce-push:ada', 'true');
    await syncPush();
    const old = await pushManager.getSubscription();
    localStorage.setItem('bounce-account-removed:bob', 'true');
    // A browser has one subscription, which an old object of it drops as well.
    const drop = old?.unsubscribe;
    await dropPushSubscription(async () => {
      await syncPush();
      drop?.mockClear();
      return true;
    });
    expect(drop).not.toHaveBeenCalled();
    expect(endpoint()).toBe('https://push.example/2');
    expect(localStorage.getItem('bounce-push-owners')).toContain('https://push.example/2');
  });

  it('keeps the record of a subscription made while the old one was dropped', async () => {
    const { current } = browser();
    localStorage.setItem('bounce-push:ada', 'true');
    await syncPush();
    localStorage.setItem('bounce-account-removed:bob', 'true');
    current()?.unsubscribe.mockImplementationOnce(async () => {
      await syncPush();
      return true;
    });
    await dropPushSubscription(async () => true);
    expect(localStorage.getItem('bounce-push-owners')).toContain('https://push.example/2');
  });

  it('keeps one made since for accounts that all stay, as its sign-out is finished', async () => {
    const { endpoint } = browser();
    mocks.accounts = [ada];
    localStorage.setItem('bounce-push:ada', 'true');
    await syncPush();
    await dropLeftSubscription(async () => true);
    expect(endpoint()).toBe('https://push.example/1');
  });

  it('closes the notifications it left showing, and only those', async () => {
    const { show } = browser();
    const bobs = show({ trackerId: null, userId: 'bob' });
    const adas = show({ trackerId: null, userId: 'ada' });
    await leavePush(bob, async () => true);
    expect(bobs).toHaveBeenCalledOnce();
    expect(adas).not.toHaveBeenCalled();
  });
});

describe('answering the service worker', () => {
  it('says which account this page shows', () => {
    const { post } = browser();
    const stop = answerAccountQueries();
    const reply = vi.fn();
    post(
      new MessageEvent('message', {
        data: { type: 'WHICH_ACCOUNT' },
        ports: [{ postMessage: reply } as unknown as MessagePort],
      }),
    );
    expect(reply).toHaveBeenCalledWith('ada');
    stop();
    post(
      new MessageEvent('message', {
        data: { type: 'WHICH_ACCOUNT' },
        ports: [{ postMessage: reply } as unknown as MessagePort],
      }),
    );
    expect(reply).toHaveBeenCalledOnce();
  });
});
