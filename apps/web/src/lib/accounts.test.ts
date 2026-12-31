import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeTimeoutSignal, lockManager } from '@/test/lockManager';

type SuccessContext = { response: Response; request: { url: string }; data: unknown };
const mocks = vi.hoisted(() => ({
  success: undefined as ((context: SuccessContext) => void) | undefined,
  serverSignOut: vi.fn(async (_options: unknown): Promise<object> => ({})),
  clearLocalData: vi.fn(async (_userId: string, _goesOn?: () => Promise<boolean>) => {}),
  deleteOnceFree: vi.fn(async (_userIds: string[]) => {}),
  countQueuedWrites: vi.fn(async (_userId: string) => 0),
  assign: vi.fn((_url: string | URL) => {}),
  reload: vi.fn(() => {}),
  leavePush: vi.fn(async (_account: unknown, _goesOn?: () => Promise<boolean>) => {}),
  dropPushSubscription: vi.fn(async (_goesOn: () => Promise<boolean>) => {}),
  syncPush: vi.fn(async () => {}),
}));
vi.mock('./serverUrl', () => ({ getServerUrl: () => 'http://server' }));
vi.mock('better-auth/react', () => ({
  createAuthClient: (options: {
    fetchOptions: { onSuccess: (context: SuccessContext) => void };
  }) => {
    mocks.success = options.fetchOptions.onSuccess;
    return { signOut: mocks.serverSignOut };
  },
}));
vi.mock('./localData', () => ({
  clearLocalData: mocks.clearLocalData,
  deleteOnceFree: mocks.deleteOnceFree,
}));
vi.mock('./localStore', () => ({
  countQueuedWrites: mocks.countQueuedWrites,
  isInUse: (error: unknown) => error instanceof DOMException,
}));
vi.mock('./pageLoad', () => ({ loadPage: mocks.assign, reloadPage: mocks.reload }));
vi.mock('./push', () => ({
  leavePush: mocks.leavePush,
  dropPushSubscription: mocks.dropPushSubscription,
  syncPush: mocks.syncPush,
}));

const first = { id: 'first-user', name: 'First', email: 'first@example.com' };
const second = { id: 'second-user', name: '', email: 'second@example.com' };

let auth: typeof import('./auth');
let accounts: typeof import('./accounts');
let reloads: typeof import('./useUpdateReloadBlocked');
const { assign, reload } = mocks;
/** Whose data was deleted. */
const cleared = () => mocks.clearLocalData.mock.calls.map(([userId]) => userId);

/** Loads the page again, at `path`: a page keeps the account it was loaded for until then. */
async function load(path = '/') {
  window.history.replaceState(null, '', path);
  vi.resetModules();
  auth = await import('./auth');
  accounts = await import('./accounts');
  reloads = await import('./useUpdateReloadBlocked');
}

function signIn(token: string, user: typeof first) {
  mocks.success?.({
    response: new Response(null, { headers: { 'set-auth-token': token } }),
    request: { url: 'http://server/api/auth/sign-in/email' },
    data: { user },
  });
}

/** Both accounts signed in, on a page loaded for the second. */
async function signInBoth() {
  await load();
  signIn('first-token', first);
  await load();
  signIn('second-token', second);
  await load();
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.clearAllMocks();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('{}')),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe('signing out', () => {
  it('signs out another account, deleting only its data, and stays on this page', async () => {
    await signInBoth();
    const fetchMock = vi.fn(async () => new Response('{}'));
    vi.stubGlobal('fetch', fetchMock);

    const account = auth.getAccounts().find(({ user }) => user.id === first.id);
    if (!account) throw new Error('First account is not listed');
    // Another tab most recently selected the account being removed.
    auth.activateAccount(first.id);
    await accounts.signOutAccount(account, 0);

    expect(fetchMock).toHaveBeenCalledWith(
      'http://server/api/auth/sign-out',
      expect.objectContaining({
        credentials: 'omit',
        headers: expect.objectContaining({ Authorization: 'Bearer first-token' }),
      }),
    );
    expect(cleared()).toEqual([first.id]);
    expect(auth.getAccounts()).toEqual([{ user: second, token: 'second-token' }]);
    expect(auth.getSignedInUser()).toEqual(second);
    expect(assign).not.toHaveBeenCalled();
    sessionStorage.clear();
    await load();
    expect(auth.getSignedInUser()).toEqual(second);
  });

  it('keeps a new session and its data when it replaces one still signing out', async () => {
    await signInBoth();
    const account = auth.getAccounts()[0];
    if (!account) throw new Error('Missing account');
    let finish = () => {};
    const response = new Promise<void>((resolve) => {
      finish = resolve;
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(() => response),
    );
    const leaving = accounts.signOutAccount(account, 0);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    signIn('fresh-token', first);
    finish();
    await leaving;
    // Stored a moment later, for a tab that is slow to hear of it.
    await vi.waitFor(
      () => expect(auth.getAccounts()).toContainEqual({ user: first, token: 'fresh-token' }),
      { timeout: 3000 },
    );
    expect(mocks.clearLocalData).not.toHaveBeenCalled();
  });

  it.each([
    ['in use', 1],
    ['not in use', 0],
  ])(
    'leaves an account %s as it was when it fails, for its changes to be sent',
    async (_, index) => {
      await signInBoth();
      const account = auth.getAccounts()[index];
      if (!account) throw new Error('Missing account');
      const mark = `bounce-account-removed:${account.user.id}`;
      const seen: (string | null)[] = [];
      const { onSignOutMark } = await import('./signOutMark');
      const stop = onSignOutMark(() => seen.push(localStorage.getItem(mark)));
      const broken = () => {
        throw new Error('Broken');
      };
      if (index === 1) mocks.serverSignOut.mockImplementationOnce(broken);
      else vi.stubGlobal('fetch', vi.fn(broken));
      await expect(accounts.signOutAccount(account, null)).rejects.toThrow('Broken');
      stop();
      // This tab hears of both, which the browser would not tell it.
      expect(seen).toEqual(['true', null]);
      expect(mocks.clearLocalData).not.toHaveBeenCalled();
      expect(auth.getAccounts()).toHaveLength(2);
      expect(assign).not.toHaveBeenCalled();
    },
  );

  it('carries on as the account left after signing out the one in use', async () => {
    await signInBoth();
    await accounts.signOutCurrentAccount();
    expect(mocks.serverSignOut).toHaveBeenCalledOnce();
    expect(cleared()).toEqual([second.id]);
    expect(auth.getAccounts()).toEqual([{ user: first, token: 'first-token' }]);
    expect(localStorage.getItem('bounce-auth-token')).toBe('first-token');
    // One account left: its addresses carry no number.
    expect(assign).toHaveBeenCalledWith('/');
  });

  it('finishes although another tab still has the database open', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await signInBoth();
    mocks.clearLocalData.mockRejectedValueOnce(new Error('In use'));
    await accounts.signOutCurrentAccount();
    expect(auth.getAccounts()).toEqual([{ user: first, token: 'first-token' }]);
    expect(assign).toHaveBeenCalledWith('/');
    // Still to be deleted: by that tab as it leaves, or the next page to load.
    expect(localStorage.getItem(`bounce-account-removed:${second.id}`)).toBe('true');
    warn.mockRestore();
  });

  it.each([
    ['still in use', new DOMException('In use', 'NoModificationAllowedError'), [[[first.id]]]],
    ['not deleted for another reason', new Error('No answer'), []],
  ])('has another account’s database, if %s, tried again only then', async (_, error, tried) => {
    await signInBoth();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mocks.clearLocalData.mockRejectedValueOnce(error);
    // Not before it is gone from this device, or the last try could come too early.
    mocks.deleteOnceFree.mockImplementationOnce(async () => {
      expect(auth.getAccounts().map(({ user }) => user.id)).toEqual([second.id]);
    });
    await accounts.signOutAccount({ user: first, token: 'first-token' }, 0);
    expect(mocks.deleteOnceFree.mock.calls).toEqual(tried);
    expect(localStorage.getItem(`bounce-account-removed:${first.id}`)).toBe('true');
    expect(assign).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('goes to sign in once no account is left', async () => {
    await load();
    signIn('first-token', first);
    await load();
    await accounts.signOutCurrentAccount();
    expect(auth.getAccounts()).toEqual([]);
    expect(assign).toHaveBeenCalledWith('/login');
  });
});

describe('notifications when signing out', () => {
  it('takes another account off this browser while its session still stands', async () => {
    await signInBoth();
    const fetchMock = vi.fn(async (_url: string) => new Response('{}'));
    vi.stubGlobal('fetch', fetchMock);
    let left = () => {};
    mocks.leavePush.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          left = resolve;
        }),
    );
    const account = auth.getAccounts().find(({ user }) => user.id === first.id);
    if (!account) throw new Error('First account is not listed');
    const leaving = accounts.signOutAccount(account, 0);
    await vi.waitFor(() => expect(mocks.leavePush).toHaveBeenCalled());
    // The session it tells the server with ends only once the server has been told.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fetchMock).not.toHaveBeenCalled();
    left();
    await leaving;
    expect(mocks.leavePush.mock.calls.map(([account]) => account)).toEqual([
      { user: first, token: 'first-token' },
    ]);
    expect(fetchMock).toHaveBeenCalled();
    expect(mocks.dropPushSubscription).not.toHaveBeenCalled();
    // The account that stays subscribes again if the browser had to drop the subscription.
    expect(mocks.syncPush).toHaveBeenCalledOnce();
  });

  it('takes the account in use off this browser before ending its session', async () => {
    await signInBoth();
    let left = () => {};
    mocks.leavePush.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          left = resolve;
        }),
    );
    const leaving = accounts.signOutCurrentAccount();
    await vi.waitFor(() => expect(mocks.leavePush).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mocks.serverSignOut).not.toHaveBeenCalled();
    left();
    await leaving;
    expect(mocks.leavePush.mock.calls.map(([account]) => account)).toEqual([
      { user: second, token: 'second-token' },
    ]);
    expect(mocks.serverSignOut).toHaveBeenCalledOnce();
  });

  it('drops the browser subscription when the server cannot be told in time', async () => {
    vi.useFakeTimers();
    try {
      await signInBoth();
      mocks.leavePush.mockImplementationOnce(() => new Promise(() => {}));
      const dropped = vi.fn();
      mocks.dropPushSubscription.mockImplementationOnce(async (goesOn) => {
        if (await goesOn()) dropped();
      });
      // The load ends the page, and with it whatever has not been dropped yet.
      assign.mockImplementationOnce(() => expect(dropped).toHaveBeenCalledOnce());
      const leaving = accounts.signOutCurrentAccount();
      await vi.advanceTimersByTimeAsync(6000);
      await leaving;
      expect(assign).toHaveBeenCalledOnce();
      expect(auth.getAccounts()).toEqual([{ user: first, token: 'first-token' }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('waits 6 seconds in all for a server that does not answer, and still asks it to end the session', async () => {
    vi.useFakeTimers();
    try {
      await signInBoth();
      const silent = () => new Promise<never>(() => {});
      const [other, current] = auth.getAccounts();
      if (!other || !current) throw new Error('Missing accounts');
      const fetchMock = vi.fn(silent);
      vi.stubGlobal('fetch', fetchMock);
      mocks.leavePush.mockImplementation(silent);
      mocks.serverSignOut.mockImplementationOnce(silent);
      for (const [account, asked] of [
        [other, fetchMock],
        [current, mocks.serverSignOut],
      ] as const) {
        const left = vi.fn();
        void accounts.signOutAccount(account, 0).then(left);
        // Five for the server, and one as this tab may have slept meanwhile (`stillMarked`).
        await vi.advanceTimersByTimeAsync(4900);
        expect(cleared()).not.toContain(account.user.id);
        await vi.advanceTimersByTimeAsync(1200);
        expect(left).toHaveBeenCalledOnce();
        expect(asked).toHaveBeenCalledOnce();
      }
      expect(auth.getAccounts()).toEqual([]);
    } finally {
      mocks.leavePush.mockImplementation(async () => {});
      vi.useRealTimers();
    }
  });

  it('does not wait long for a browser that does not drop its subscription', async () => {
    vi.useFakeTimers();
    try {
      await signInBoth();
      mocks.leavePush.mockRejectedValueOnce(new Error('Offline'));
      mocks.dropPushSubscription.mockImplementationOnce(() => new Promise(() => {}));
      const left = vi.fn();
      void accounts.signOutCurrentAccount().then(left);
      await vi.advanceTimersByTimeAsync(1000);
      expect(mocks.serverSignOut).toHaveBeenCalledOnce();
      expect(left).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops the browser subscription for a session that names no account', async () => {
    await accounts.signOutCurrentAccount();
    expect(mocks.leavePush).not.toHaveBeenCalled();
    expect(mocks.dropPushSubscription).toHaveBeenCalledOnce();
    expect(await mocks.dropPushSubscription.mock.calls[0]?.[0]()).toBe(true);
  });
});

describe('changes a sign-out would delete', () => {
  it('are counted in the store of an account this page has not opened', async () => {
    await signInBoth();
    const { updateSyncStatus } = await import('./syncStatus');
    updateSyncStatus({ pending: 5 });
    mocks.countQueuedWrites.mockResolvedValueOnce(2);
    const [other, current] = auth.getAccounts();
    if (!other || !current) throw new Error('Missing accounts');
    expect(await accounts.unsyncedChanges(other)).toBe(2);
    // Those of the account showing may not be stored, as without IndexedDB.
    mocks.countQueuedWrites.mockResolvedValueOnce(2);
    expect(await accounts.unsyncedChanges(current)).toBe(5);
    mocks.countQueuedWrites.mockResolvedValueOnce(7);
    expect(await accounts.unsyncedChanges(current)).toBe(7);
    // Or another tab keeps its outbox, and this one's are besides those in it.
    updateSyncStatus({ sharedTab: true });
    mocks.countQueuedWrites.mockResolvedValueOnce(7);
    expect(await accounts.unsyncedChanges(current)).toBe(12);
    mocks.countQueuedWrites.mockRejectedValueOnce(new Error('Locked'));
    await expect(accounts.unsyncedChanges(current)).rejects.toThrow('Locked');
  });
});

describe.each([
  ['in use', 1],
  ['not in use', 0],
])('the changes of an account %s, counted again as its sign-out is confirmed', (_, index) => {
  async function open() {
    await signInBoth();
    const account = auth.getAccounts()[index];
    if (!account) throw new Error('Missing account');
    const mark = `bounce-account-removed:${account.user.id}`;
    return { account, marked: () => localStorage.getItem(mark) };
  }
  function expectNothingDone() {
    expect(mocks.leavePush).not.toHaveBeenCalled();
    expect(mocks.serverSignOut).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(mocks.clearLocalData).not.toHaveBeenCalled();
    expect(auth.getAccounts()).toHaveLength(2);
    expect(assign).not.toHaveBeenCalled();
  }

  it('stop it when there are more, and the account stays as it was', async () => {
    const { account, marked } = await open();
    const { isHeld, isLeaving } = await import('./signOutMark');
    mocks.countQueuedWrites.mockImplementationOnce(async (userId) => {
      // No tab saves any now, and none takes it for a sign-out if this one closes.
      expect([isHeld(userId), isLeaving(userId)]).toEqual([true, false]);
      return 3;
    });
    expect(await accounts.signOutAccount(account, 2)).toEqual({ pending: 3 });
    expect(marked()).toBeNull();
    expectNothingDone();
  });

  it('stop it when they cannot be counted', async () => {
    const { account, marked } = await open();
    mocks.countQueuedWrites.mockRejectedValueOnce(new Error('Locked'));
    expect(await accounts.signOutAccount(account, 2)).toEqual({ pending: null });
    expect(marked()).toBeNull();
    expectNothingDone();
  });

  it.each([
    ['as many', 2],
    ['fewer', 1],
  ])('do not stop it when there are %s', async (_, count) => {
    const { account, marked } = await open();
    mocks.countQueuedWrites.mockResolvedValueOnce(count);
    expect(await accounts.signOutAccount(account, 2)).toBeNull();
    expect(marked()).toBe('true');
    expect(cleared()).toEqual([account.user.id]);
    expect(auth.getAccounts()).toHaveLength(1);
  });

  it('are not let go by one tab when another has confirmed, whatever it counts', async () => {
    const { account, marked } = await open();
    // As the browser grants them: one after the other.
    const lines = new Map<string, Promise<unknown>>();
    const request = (name: string, ...args: unknown[]) => {
      const act = args.at(-1) as () => unknown;
      if (!name.endsWith(account.user.id)) return Promise.resolve(act());
      const turn = (lines.get(name) ?? Promise.resolve()).then(act);
      lines.set(name, turn);
      return turn;
    };
    vi.stubGlobal('navigator', { locks: { request } });
    let counted = (_: number) => {};
    mocks.countQueuedWrites.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          counted = resolve;
        }),
    );
    const { countHeld } = await import('./signOutMark');
    const other = auth.withAccountStorage(account.user.id, () =>
      countHeld(account.user.id, 1, () => mocks.countQueuedWrites(account.user.id)),
    );
    await vi.waitFor(() => expect(mocks.countQueuedWrites).toHaveBeenCalled());
    const leaving = accounts.signOutAccount(account, null);
    await new Promise((resolve) => setTimeout(resolve, 20));
    counted(2);
    expect(await other).toEqual({ pending: 2 });
    expect(await leaving).toBeNull();
    expect(marked()).toBe('true');
    expect(cleared()).toEqual([account.user.id]);
  });

  it('are not counted when any number may be lost', async () => {
    const { account } = await open();
    expect(await accounts.signOutAccount(account, null)).toBeNull();
    expect(mocks.countQueuedWrites).not.toHaveBeenCalled();
    expect(cleared()).toEqual([account.user.id]);
  });

  it('do not stop it when another tab is signing it out', async () => {
    const { account, marked } = await open();
    localStorage.setItem(`bounce-account-removed:${account.user.id}`, 'true');
    expect(await accounts.signOutAccount(account, 0)).toBeNull();
    expect(mocks.countQueuedWrites).not.toHaveBeenCalled();
    expect(marked()).toBe('true');
    expect(cleared()).toEqual([account.user.id]);
  });
});

it('ends the session of the account it signs out, also after the page has gone', async () => {
  await signInBoth();
  await accounts.signOutCurrentAccount();
  expect(mocks.serverSignOut).toHaveBeenCalledWith({
    fetchOptions: { auth: { type: 'Bearer', token: 'second-token' }, keepalive: true },
  });
});

/** A sign-in does not wait for good for a tab that is stuck (`storeSession`). */
describe('an account that signs in again while a tab signs it out', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(fakeTimeoutSignal);
    vi.stubGlobal('navigator', { locks: lockManager() });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.mocked(AbortSignal.timeout).mockRestore();
    mocks.leavePush.mockImplementation(async () => {});
  });
  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  /** What a sign-out hears that looks whether it may go on, though this tab may have slept. */
  async function ask(goesOn: (() => Promise<boolean>) | undefined) {
    const asked = goesOn?.();
    await pass(1000);
    return asked;
  }
  const stored = (user: typeof first) =>
    auth.getAccounts().find((account) => account.user.id === user.id)?.token;
  /** Has a step hang until the result is called. */
  function hang(step: { mockImplementationOnce: (run: () => Promise<never>) => unknown }) {
    let goOn = () => {};
    step.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          goOn = () => resolve(undefined as never);
        }),
    );
    return () => goOn();
  }

  describe.each([
    ['in use', second],
    ['not in use', first],
  ])('and was %s', (_, user) => {
    async function signOut(agreed: number | null = 0) {
      await signInBoth();
      const account = auth.getAccounts().find((other) => other.user.id === user.id);
      if (!account) throw new Error('Missing account');
      return () => accounts.signOutAccount(account, agreed);
    }

    it('keeps its new session when the tab was stuck at its data', async () => {
      const leave = await signOut();
      const goOn = hang(mocks.clearLocalData);
      const left = leave();
      await pass(100);
      expect(cleared()).toEqual([user.id]);
      signIn('new-token', user);
      await pass(19_000);
      expect(stored(user)).not.toBe('new-token');
      await pass(3000);
      expect(stored(user)).toBe('new-token');
      const goesOn = mocks.clearLocalData.mock.calls[0]?.[1];
      goOn();
      await pass(5000);
      await left;
      expect(await ask(goesOn)).toBe(false);
      expect(stored(user)).toBe('new-token');
      expect(localStorage.getItem(auth.removedKey(user.id))).toBeNull();
      // And it can be signed out again, without another wait for that tab.
      await load(user === first ? '/u/1/' : '/u/2/');
      const again = auth.getAccounts().find((account) => account.user.id === user.id);
      if (!again) throw new Error('Missing account');
      void accounts.signOutAccount(again, 0);
      await pass(100);
      expect(stored(user)).toBeUndefined();
    });

    it('keeps its notifications when the tab was stuck at those', async () => {
      const leave = await signOut();
      hang(mocks.leavePush);
      void leave();
      await pass(100);
      signIn('new-token', user);
      await pass(10_000);
      expect(stored(user)).toBe('new-token');
      expect(await ask(mocks.leavePush.mock.calls[0]?.[1])).toBe(false);
      expect(mocks.dropPushSubscription).not.toHaveBeenCalled();
      expect(cleared()).toEqual([]);
    });

    it('keeps its notifications when the tab was stuck as the browser dropped them', async () => {
      const leave = await signOut();
      mocks.leavePush.mockRejectedValueOnce(new Error('Offline'));
      hang(mocks.dropPushSubscription);
      void leave();
      await pass(100);
      const goesOn = mocks.dropPushSubscription.mock.calls[0]?.[0];
      expect(cleared()).toEqual([]);
      // In another tab, before this one has waited long enough for the browser.
      localStorage.removeItem(auth.removedKey(user.id));
      storeElsewhere(user);
      expect(await ask(goesOn)).toBe(false);
      await pass(5000);
      expect(stored(user)).toBe('new-token');
      expect(cleared()).toEqual([]);
    });

    it.each([
      ['a number of changes', 5],
      ['any change', null],
    ])('is not signed out by a tab that waited meanwhile, which may lose %s', async (_, agreed) => {
      const leave = await signOut(agreed);
      let release = () => {};
      void auth.withAccountStorage(user.id, () => new Promise<void>((free) => (release = free)));
      const left = leave();
      await pass(100);
      // The sign-in was first in line.
      const accountsNow = auth
        .getAccounts()
        .map((account) =>
          account.user.id === user.id ? { ...account, token: 'new-token' } : account,
        );
      localStorage.setItem('bounce-accounts', JSON.stringify(accountsNow));
      if (user === second) localStorage.setItem('bounce-auth-token', 'new-token');
      release();
      await pass(100);
      expect(await left).toEqual({ pending: null });
      expect(mocks.countQueuedWrites).not.toHaveBeenCalled();
      expect(localStorage.getItem(auth.removedKey(user.id))).toBeNull();
      expect(stored(user)).toBe('new-token');
    });
  });

  /** The account's new session, as another tab stores it. */
  function storeElsewhere(user: typeof first) {
    const listed = auth
      .getAccounts()
      .map((account) => (account.user.id === user.id ? { user, token: 'new-token' } : account));
    localStorage.setItem('bounce-accounts', JSON.stringify(listed));
    if (user === second) localStorage.setItem('bounce-auth-token', 'new-token');
  }

  it('ends the new session on the server when its user is asked again and agrees', async () => {
    await signInBoth();
    const account = auth.getAccounts()[0];
    if (!account) throw new Error('Missing account');
    storeElsewhere(first);
    void accounts.signOutAccount(account, null);
    await pass(100);
    expect(fetch).toHaveBeenCalledWith(
      'http://server/api/auth/sign-out',
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer new-token' }),
      }),
    );
    expect(mocks.leavePush.mock.calls[0]?.[0]).toEqual({ user: first, token: 'new-token' });
    expect(stored(first)).toBeUndefined();
  });

  it('is noticed by a tab that fell asleep right after it marked the account', async () => {
    await signInBoth();
    const account = auth.getAccounts()[0];
    if (!account) throw new Error('Missing account');
    const key = auth.removedKey(first.id);
    const { locks } = navigator;
    const request = locks.request.bind(locks) as (...args: unknown[]) => Promise<unknown>;
    vi.spyOn(locks, 'request').mockImplementation((async (...args: unknown[]) => {
      const result = await request(...args);
      if (args[0] === key) vi.setSystemTime(Date.now() + 60_000);
      return result;
    }) as typeof locks.request);
    hang(mocks.leavePush);
    void accounts.signOutAccount(account, null);
    await pass(0);
    const asked = mocks.leavePush.mock.calls[0]?.[1]?.();
    // Only now does it hear that the account signed in again.
    localStorage.removeItem(key);
    await pass(1000);
    expect(await asked).toBe(false);
  });

  describe('has a tab that is open on it', () => {
    const changed = (init: StorageEventInit = {}) =>
      window.dispatchEvent(new StorageEvent('storage', { storageArea: localStorage, ...init }));

    it.each([
      ['heard of the sign-out in time', false],
      ['slept through it', true],
    ])('load again, as its outbox may be gone, if it %s', async (_, slept) => {
      await signInBoth();
      const stop = accounts.followAccountChanges();
      const release = reloads.holdUpdateReload();
      const key = auth.removedKey(second.id);
      if (!slept) {
        localStorage.setItem(key, 'true');
        changed();
        localStorage.removeItem(key);
      }
      storeElsewhere(second);
      if (slept) changed({ key, newValue: 'true' });
      changed();
      expect(reload).not.toHaveBeenCalled();
      release();
      expect(reload).toHaveBeenCalledOnce();
      expect(cleared()).toEqual([]);
      stop();
    });

    it('leave it once it is forgotten, not halfway through that', async () => {
      await signInBoth();
      const stop = accounts.followAccountChanges();
      localStorage.setItem(auth.removedKey(second.id), 'true');
      changed();
      // This tab hears of each of the writes by itself.
      localStorage.setItem(
        'bounce-accounts',
        JSON.stringify([{ user: first, token: 'first-token' }]),
      );
      changed();
      localStorage.setItem('bounce-auth-token', 'first-token');
      changed();
      expect(auth.getAccounts()).toContainEqual({ user: second, token: 'first-token' });
      expect(reload).not.toHaveBeenCalled();
      localStorage.setItem('bounce-user', JSON.stringify(first));
      localStorage.setItem('bounce-active-account', first.id);
      changed();
      await pass(100);
      expect(assign.mock.calls).toEqual([['/']]);
      expect(cleared()).toEqual([second.id]);
      expect(reload).not.toHaveBeenCalled();
      stop();
    });

    it('stay when it was never signed out', async () => {
      await signInBoth();
      const stop = accounts.followAccountChanges();
      storeElsewhere(second);
      changed();
      expect(reload).not.toHaveBeenCalled();
      stop();
    });

    it('load again when it was about to finish the sign-out', async () => {
      await signInBoth();
      const key = auth.removedKey(second.id);
      const stop = accounts.followAccountChanges();
      localStorage.setItem(key, 'true');
      changed();
      let release = () => {};
      void auth.withAccountStorage(
        second.id,
        () =>
          new Promise<void>((free) => {
            release = free;
          }),
      );
      // The sign-in takes the mark away just before this page has its turn.
      const { locks } = navigator;
      const request = locks.request.bind(locks) as (...args: unknown[]) => Promise<unknown>;
      vi.spyOn(locks, 'request').mockImplementation(((...args: unknown[]) => {
        const options = args[1] as LockOptions;
        if (args[0] === `${key}:running` && options.mode === 'shared') localStorage.removeItem(key);
        return request(...args);
      }) as typeof locks.request);
      await pass(5000);
      expect(localStorage.getItem(key)).toBeNull();
      storeElsewhere(second);
      release();
      await pass(100);
      expect(reload).toHaveBeenCalledOnce();
      expect(cleared()).toEqual([]);
      expect(stored(second)).toBe('new-token');
      stop();
    });
  });

  it('has a tab that was leaving it delete no more', async () => {
    await signInBoth();
    localStorage.setItem(auth.removedKey(second.id), 'true');
    auth.forgetAccount(second.id);
    const goOn = hang(mocks.clearLocalData);
    const stop = accounts.followAccountChanges();
    window.dispatchEvent(new StorageEvent('storage', { storageArea: localStorage }));
    await pass(100);
    const goesOn = mocks.clearLocalData.mock.calls[0]?.[1];
    expect(await ask(goesOn)).toBe(true);
    signIn('new-token', second);
    await pass(22_000);
    expect(stored(second)).toBe('new-token');
    expect(await ask(goesOn)).toBe(false);
    goOn();
    await pass(100);
    expect(assign).toHaveBeenCalledWith('/');
    stop();
  });
});

describe('switching', () => {
  it('loads the other account’s address and says so once', async () => {
    await signInBoth();
    accounts.switchAccount(first.id, '/settings');
    expect(String(assign.mock.calls[0]?.[0])).toBe(`${window.location.origin}/u/1/settings`);
    expect(localStorage.getItem('bounce-auth-token')).toBe('first-token');
    // The page keeps its own account until it loads again.
    expect(auth.getAuthToken()).toBe('second-token');
    await load('/u/1/settings');
    expect(auth.getSignedInUser()).toEqual(first);
    expect(accounts.arrivedBySwitching()).toBe(true);
    expect(accounts.arrivedBySwitching()).toBe(false);
  });

  it('does nothing for the account showing or one not signed in', async () => {
    await signInBoth();
    accounts.switchAccount(second.id);
    accounts.switchAccount('nobody');
    expect(assign).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('following other tabs', () => {
  it('leaves an account signed out elsewhere once no draft is open, deleting its data', async () => {
    await signInBoth();
    const stop = accounts.followAccountChanges();
    const release = reloads.holdUpdateReload();
    // Another tab signs the second account out; it could not delete this page's database.
    localStorage.setItem(`bounce-account-removed:${second.id}`, 'true');
    localStorage.setItem(
      'bounce-accounts',
      JSON.stringify([{ user: first, token: 'first-token' }]),
    );
    localStorage.setItem('bounce-auth-token', 'first-token');
    localStorage.setItem('bounce-user', JSON.stringify(first));
    localStorage.setItem('bounce-active-account', first.id);
    window.dispatchEvent(new StorageEvent('storage', { storageArea: localStorage }));
    await vi.dynamicImportSettled();
    expect(assign).not.toHaveBeenCalled();

    expect(mocks.clearLocalData).not.toHaveBeenCalled();
    release();
    await vi.waitFor(() => expect(assign).toHaveBeenCalledWith('/'));
    expect(cleared()).toEqual([second.id]);
    stop();
  });

  describe('one whose tab closed midway', () => {
    const mark = `bounce-account-removed:${second.id}`;
    const storageChanged = () =>
      window.dispatchEvent(new StorageEvent('storage', { storageArea: localStorage }));
    let stop = () => {};
    /** Closes the tab that is signing the account out. */
    let close = () => {};

    /** This page is open on the second account, which another tab begins to sign out. */
    async function begin(withLocks = true) {
      await signInBoth();
      stop = accounts.followAccountChanges();
      const running = new Promise<void>((resolve) => {
        close = resolve;
      });
      let isRunning = true;
      void running.then(() => {
        isRunning = false;
      });
      /** Granted in the order they were asked for, as the browser does. */
      let exclusive: Promise<unknown> = Promise.resolve();
      const locks = {
        request: async (name: string, ...args: unknown[]) => {
          const act = args.at(-1) as (lock: object | null) => unknown;
          const options = (args.length > 1 ? args[0] : {}) as LockOptions;
          if (name !== `${mark}:running`) return act({});
          if (options.ifAvailable) return act(isRunning ? null : {});
          if (options.mode === 'shared') return exclusive.then(() => act({}));
          exclusive = running;
          return running.then(() => act({}));
        },
      };
      vi.stubGlobal('navigator', withLocks ? { locks } : {});
      localStorage.setItem(mark, 'true');
      storageChanged();
    }
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => {
      stop();
      vi.useRealTimers();
    });

    it('is finished here, and not before that tab has closed', async () => {
      await begin();
      await vi.advanceTimersByTimeAsync(15_000);
      expect(mocks.serverSignOut).not.toHaveBeenCalled();
      expect(mocks.clearLocalData).not.toHaveBeenCalled();
      close();
      await vi.advanceTimersByTimeAsync(2000);
      expect(mocks.serverSignOut).toHaveBeenCalledOnce();
      expect(cleared()).toEqual([second.id]);
      expect(auth.getAccounts()).toEqual([{ user: first, token: 'first-token' }]);
      expect(assign).toHaveBeenCalledWith('/');
    });

    it('is finished here too when that tab is stuck', async () => {
      await begin();
      await vi.advanceTimersByTimeAsync(23_000);
      expect(cleared()).toEqual([second.id]);
      expect(assign).toHaveBeenCalledWith('/');
    });

    it('is dropped, not finished, when that tab is stuck counting', async () => {
      await begin();
      localStorage.setItem(mark, 'counting 1');
      storageChanged();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(localStorage.getItem(mark)).toBeNull();
      expect(mocks.clearLocalData).not.toHaveBeenCalled();
      expect(assign).not.toHaveBeenCalled();
    });

    it('waits for an open draft', async () => {
      await begin();
      const release = reloads.holdUpdateReload();
      close();
      await vi.advanceTimersByTimeAsync(5000);
      expect(mocks.clearLocalData).not.toHaveBeenCalled();
      release();
      await vi.advanceTimersByTimeAsync(0);
      expect(cleared()).toEqual([second.id]);
    });

    it.each([
      ['with Web Locks, for as long as it is not stuck', true, 19_000],
      ['without them, for longer than one takes', false, 9000],
    ])('is not taken from a tab that is still slow at it, %s', async (_, withLocks, ms) => {
      await begin(withLocks);
      await vi.advanceTimersByTimeAsync(ms);
      expect(mocks.clearLocalData).not.toHaveBeenCalled();
      expect(assign).not.toHaveBeenCalled();
      // It finishes, and this page only leaves the account.
      auth.forgetAccount(second.id);
      close();
      storageChanged();
      await vi.advanceTimersByTimeAsync(20_000);
      expect(mocks.serverSignOut).not.toHaveBeenCalled();
      expect(cleared()).toEqual([second.id]);
      expect(assign.mock.calls).toEqual([['/']]);
    });

    it.each([
      ['with Web Locks', true],
      ['without them', false],
    ])('is called off by signing in again before it is finished, %s', async (_, withLocks) => {
      await begin(withLocks);
      await vi.advanceTimersByTimeAsync(1500);
      localStorage.removeItem(mark);
      storageChanged();
      close();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(mocks.serverSignOut).not.toHaveBeenCalled();
      expect(mocks.clearLocalData).not.toHaveBeenCalled();
      expect(auth.getSignedInUser()).toEqual(second);
      expect(assign).not.toHaveBeenCalled();
    });

    it.each([
      ['with Web Locks', true],
      ['without them', false],
    ])('is dropped, not finished, if it was still counting, %s', async (_, withLocks) => {
      await begin(withLocks);
      localStorage.setItem(mark, 'counting 1');
      storageChanged();
      const { isHeld } = await import('./signOutMark');
      close();
      await vi.advanceTimersByTimeAsync(30_000);
      expect(isHeld(second.id)).toBe(false);
      expect(mocks.serverSignOut).not.toHaveBeenCalled();
      expect(mocks.clearLocalData).not.toHaveBeenCalled();
      expect(assign).not.toHaveBeenCalled();
    });

    it('is left alone while it counts, and while it counts again', async () => {
      await begin();
      localStorage.setItem(mark, 'counting 1');
      storageChanged();
      await vi.advanceTimersByTimeAsync(5000);
      expect(localStorage.getItem(mark)).toBe('counting 1');
      close();
      await vi.advanceTimersByTimeAsync(1200);
      localStorage.setItem(mark, 'counting 2');
      storageChanged();
      await vi.advanceTimersByTimeAsync(900);
      expect(localStorage.getItem(mark)).toBe('counting 2');
      expect(mocks.clearLocalData).not.toHaveBeenCalled();
    });

    it('does not hold up a sign-out that is asked for here', async () => {
      await begin();
      await vi.advanceTimersByTimeAsync(3000);
      void accounts.signOutCurrentAccount();
      await vi.advanceTimersByTimeAsync(0);
      expect(assign).toHaveBeenCalledWith('/');
    });

    it('stays on the account that signs in again while this page finishes it', async () => {
      await begin();
      let answer = () => {};
      mocks.serverSignOut.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            answer = () => resolve({});
          }),
      );
      close();
      await vi.advanceTimersByTimeAsync(3000);
      expect(mocks.serverSignOut).toHaveBeenCalledOnce();
      signIn('fresh-token', second);
      answer();
      await vi.advanceTimersByTimeAsync(1100);
      expect(mocks.clearLocalData).not.toHaveBeenCalled();
      // With its new session, and not as the other account.
      expect(assign.mock.calls).toEqual([['/u/2/']]);
      expect(localStorage.getItem('bounce-auth-token')).toBe('fresh-token');
    });

    it('is called off by signing in again while a draft holds it up', async () => {
      await begin();
      const release = reloads.holdUpdateReload();
      close();
      await vi.advanceTimersByTimeAsync(5000);
      localStorage.removeItem(mark);
      release();
      await vi.advanceTimersByTimeAsync(5000);
      expect(mocks.clearLocalData).not.toHaveBeenCalled();
      expect(auth.getSignedInUser()).toEqual(second);
      expect(assign).not.toHaveBeenCalled();
    });

    it('is finished after a while where nothing says that the tab has closed', async () => {
      await begin(false);
      await vi.advanceTimersByTimeAsync(9000);
      expect(mocks.clearLocalData).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(3000);
      expect(cleared()).toEqual([second.id]);
    });

    it('is tried again when it could not be finished', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      await begin();
      mocks.serverSignOut.mockImplementationOnce(() => {
        throw new Error('Broken');
      });
      close();
      await vi.advanceTimersByTimeAsync(2000);
      expect(mocks.clearLocalData).not.toHaveBeenCalled();
      storageChanged();
      await vi.advanceTimersByTimeAsync(2000);
      expect(cleared()).toEqual([second.id]);
    });
  });

  it('loads again once no draft is open when the account has left and is back', async () => {
    await signInBoth();
    const stop = accounts.followAccountChanges();
    const release = reloads.holdUpdateReload();
    const listed = localStorage.getItem('bounce-accounts');
    const storageChanged = () =>
      window.dispatchEvent(new StorageEvent('storage', { storageArea: localStorage }));
    localStorage.setItem(`bounce-account-removed:${second.id}`, 'true');
    auth.forgetAccount(second.id);
    storageChanged();
    // It signs in again there. What this page has open was deleted all the same.
    localStorage.removeItem(`bounce-account-removed:${second.id}`);
    localStorage.setItem('bounce-accounts', listed ?? '');
    storageChanged();
    await vi.dynamicImportSettled();
    expect(reload).not.toHaveBeenCalled();
    release();
    expect(reload).toHaveBeenCalledOnce();
    expect(mocks.clearLocalData).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
    stop();
  });

  it('stays when another tab only switches account', async () => {
    await signInBoth();
    const stop = accounts.followAccountChanges();
    auth.activateAccount(first.id);
    window.dispatchEvent(new StorageEvent('storage', { storageArea: localStorage }));
    await vi.dynamicImportSettled();
    expect(assign).not.toHaveBeenCalled();
    expect(auth.getSignedInUser()).toEqual(second);
    stop();
  });
});
