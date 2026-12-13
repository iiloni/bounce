import type { ReminderAlarm } from '@bounce/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PhoneAlarms } from './reminderAlarms';

const TRACKER = '00000000-0000-7000-8000-0000000000a1';
const ada = { user: { id: 'ada', name: 'Ada', email: 'ada@example.com' }, token: 'a' };
const bob = { user: { id: 'bob', name: '', email: 'bob@example.com' }, token: 'b' };

const mocks = vi.hoisted(() => ({
  platform: 'android',
  available: true,
  accounts: [] as (typeof ada)[],
  pending: [] as string[],
  syncListeners: new Set<() => void>(),
  alarmListener: null as ((alarms: PhoneAlarms) => Promise<boolean>) | null,
  latest: null as PhoneAlarms | null,
  refresh: vi.fn(),
  openListeners: new Set<(event: unknown) => void>(),
  loadPage: vi.fn(),
  plugin: {
    status: vi.fn(),
    sync: vi.fn(async () => {}),
    retain: vi.fn(async () => {}),
    clear: vi.fn(async () => {}),
  },
}));
vi.mock('@capacitor/core', () => ({
  Capacitor: {
    getPlatform: () => mocks.platform,
    isPluginAvailable: () => mocks.available,
  },
  registerPlugin: () => ({
    ...mocks.plugin,
    addListener: async (_event: 'open', listener: (event: unknown) => void) => {
      mocks.openListeners.add(listener);
      return { remove: async () => void mocks.openListeners.delete(listener) };
    },
  }),
}));
vi.mock('./auth', () => ({
  getAccounts: () => mocks.accounts,
  getAuthToken: () => mocks.accounts[0]?.token ?? null,
  getSignedInUser: () => mocks.accounts[0]?.user ?? null,
}));
vi.mock('./serverUrl', () => ({ getServerUrl: () => 'https://bounce.example' }));
vi.mock('./pageLoad', () => ({ loadPage: mocks.loadPage }));
vi.mock('./syncStatus', () => ({
  getPendingWriteIds: () => mocks.pending,
  subscribeToSyncStatus: (listener: () => void) => {
    mocks.syncListeners.add(listener);
    return () => void mocks.syncListeners.delete(listener);
  },
}));
vi.mock('./reminderAlarms', () => ({
  watchReminderAlarms: (listener: (alarms: PhoneAlarms) => Promise<boolean>) => {
    mocks.alarmListener = (alarms) => {
      mocks.latest = alarms;
      return listener(alarms);
    };
    mocks.refresh.mockImplementation(() => {
      if (mocks.latest) void listener(mocks.latest);
    });
    return {
      refresh: mocks.refresh,
      stop: () => {
        mocks.alarmListener = null;
      },
    };
  },
}));

let native: typeof import('./nativeReminders');
beforeEach(async () => {
  vi.clearAllMocks();
  mocks.platform = 'android';
  mocks.available = true;
  mocks.accounts = [ada, bob];
  mocks.pending = [];
  mocks.syncListeners.clear();
  mocks.openListeners.clear();
  mocks.alarmListener = null;
  mocks.latest = null;
  vi.resetModules();
  native = await import('./nativeReminders');
});

const alarm: ReminderAlarm = {
  reminderId: '00000000-0000-7000-8000-0000000000b1',
  trackerId: TRACKER,
  title: 'Water the plants',
  rings: [{ at: Date.parse('2026-12-06T09:00:00.000Z'), body: 'Due tomorrow' }],
};
const caughtUp: PhoneAlarms = { alarms: [alarm], complete: true, changed: [], deleted: [] };

/** The watcher, once it has loaded what works the alarms out. */
async function watching() {
  const stop = native.watchNativeReminders();
  await vi.waitFor(() => expect(mocks.alarmListener).not.toBeNull());
  return stop;
}

describe('handing the phone this account’s alarms', () => {
  it('gives them with what the phone asks the server with', async () => {
    const stop = await watching();
    expect(mocks.plugin.retain).toHaveBeenCalledWith({ accounts: ['ada', 'bob'] });
    expect(mocks.plugin.sync).not.toHaveBeenCalled();
    // Whether the phone took them, so what changed is told again until it does.
    await expect(mocks.alarmListener?.(caughtUp)).resolves.toBe(true);
    expect(mocks.plugin.sync).toHaveBeenCalledWith({
      account: 'ada',
      label: 'Ada',
      server: 'https://bounce.example',
      token: 'a',
      protocol: '3',
      unsent: false,
      alarms: [alarm],
      complete: true,
      changed: [],
      deleted: [],
    });
    mocks.plugin.sync.mockRejectedValueOnce(new Error('The reminders could not be read.'));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(mocks.alarmListener?.(caughtUp)).resolves.toBe(false);
    expect(logged).toHaveBeenCalledOnce();
    logged.mockRestore();
    stop();
    expect(mocks.alarmListener).toBeNull();
    expect(mocks.syncListeners.size).toBe(0);
  });

  it('says when changes made here wait to be sent, and when they went', async () => {
    const stop = await watching();
    mocks.alarmListener?.(caughtUp);
    for (const listener of mocks.syncListeners) listener();
    expect(mocks.plugin.sync).toHaveBeenCalledTimes(1);
    expect(mocks.refresh).not.toHaveBeenCalled();
    mocks.pending = ['write-1'];
    for (const listener of mocks.syncListeners) listener();
    // With the alarms worked out again, which already have the change.
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.plugin.sync).toHaveBeenLastCalledWith(expect.objectContaining({ unsent: true }));
    for (const listener of mocks.syncListeners) listener();
    expect(mocks.plugin.sync).toHaveBeenCalledTimes(2);
    // Another change, among those still to send, is told at once too.
    mocks.pending = ['write-1', 'write-2'];
    for (const listener of mocks.syncListeners) listener();
    expect(mocks.plugin.sync).toHaveBeenCalledTimes(3);
    mocks.pending = ['write-2'];
    for (const listener of mocks.syncListeners) listener();
    expect(mocks.plugin.sync).toHaveBeenCalledTimes(3);
    mocks.pending = [];
    for (const listener of mocks.syncListeners) listener();
    expect(mocks.plugin.sync).toHaveBeenLastCalledWith(expect.objectContaining({ unsent: false }));
    stop();
  });

  it('gives nothing more once the account signs out here', async () => {
    const stop = await watching();
    await native.nativeReminders.clear('ada');
    expect(mocks.plugin.clear).toHaveBeenCalledWith({ account: 'ada' });
    await expect(mocks.alarmListener?.(caughtUp)).resolves.toBe(false);
    expect(mocks.plugin.sync).not.toHaveBeenCalled();
    stop();
  });

  it('keeps giving them when another account signs out, and clears all with the last', async () => {
    const stop = await watching();
    await native.nativeReminders.clear('bob');
    mocks.alarmListener?.(caughtUp);
    expect(mocks.plugin.sync).toHaveBeenCalledOnce();
    await native.nativeReminders.clear(undefined);
    expect(mocks.plugin.clear).toHaveBeenLastCalledWith({});
    stop();
  });

  it('does nothing where the app has no alarms to ring', async () => {
    mocks.available = false;
    native.watchNativeReminders()();
    await native.nativeReminders.clear('ada');
    mocks.platform = 'web';
    mocks.available = true;
    native.watchNativeReminders()();
    expect(mocks.plugin.retain).not.toHaveBeenCalled();
    expect(mocks.plugin.clear).not.toHaveBeenCalled();
  });
});

describe('the phone’s state', () => {
  it.each([
    [{ enabled: true, permission: 'granted' }, 'on'],
    [{ enabled: true, permission: 'prompt' }, 'off'],
    [{ enabled: false, permission: 'granted' }, 'off'],
    [{ enabled: true, permission: 'denied' }, 'blocked'],
  ] as const)('reads %o as %s', async (given, state) => {
    mocks.plugin.status.mockResolvedValue({ ...given, chosen: true, exact: false });
    await expect(native.nativeReminders.status()).resolves.toEqual({
      state,
      chosen: true,
      exact: false,
    });
  });
});

describe('a tapped notification', () => {
  it('opens its tracker here, or as the other account it is for', async () => {
    const open = vi.fn();
    const stop = native.followNativeNotifications(open);
    await vi.waitFor(() => expect(mocks.openListeners.size).toBe(1));
    const tap = (event: unknown) => {
      for (const listener of mocks.openListeners) listener(event);
    };
    tap({ trackerId: TRACKER, userId: 'ada' });
    expect(open).toHaveBeenCalledWith(TRACKER);
    tap({ trackerId: TRACKER, userId: 'bob' });
    expect(mocks.loadPage).toHaveBeenCalledWith(`/?account=bob&tracker=${TRACKER}`);
    // An account no longer here, or a tap the page cannot read.
    tap({ trackerId: TRACKER, userId: 'carol' });
    tap({ trackerId: 'not-an-id', userId: 'ada' });
    expect(open).toHaveBeenCalledOnce();
    expect(mocks.loadPage).toHaveBeenCalledOnce();
    stop();
    await vi.waitFor(() => expect(mocks.openListeners.size).toBe(0));
  });
});
