import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  deleteLocalDatabase: vi.fn(async (_userId: string, _goesOn?: () => Promise<boolean>) => {}),
  deleteOutbox: vi.fn(async (_userId: string) => {}),
  forgetAccount: vi.fn(),
  lock: vi.fn(async (_userId: string) => {}),
  /** The last to ask for each account's lock. */
  turns: new Map<string, Promise<unknown>>(),
  shown: undefined as string | undefined,
  dropLeftSubscription: vi.fn(async (_goesOn: () => Promise<boolean>) => {}),
  accounts: [] as { user: { id: string } }[],
  native: false,
  clearPhone: vi.fn(async (_userId: string | undefined) => {}),
  // What a development build pinned to a server puts before the id.
  server: '',
}));
vi.mock('./localStore', () => ({
  deleteLocalDatabase: mocks.deleteLocalDatabase,
  deleteOutbox: mocks.deleteOutbox,
  isInUse: (error: unknown) => error instanceof DOMException,
}));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => mocks.native } }));
vi.mock('./nativeReminders', () => ({ nativeReminders: { clear: mocks.clearPhone } }));
vi.mock('./push', () => ({
  dropLeftSubscription: mocks.dropLeftSubscription,
  pushEnabledKey: (userId: string) => `bounce-push:${userId}`,
}));
vi.mock('./auth', () => ({
  forgetAccount: mocks.forgetAccount,
  getAccounts: () => mocks.accounts,
  removedKey: (userId: string) => `bounce-account-removed${mocks.server}:${userId}`,
  getSignedInUser: () => (mocks.shown ? { id: mocks.shown } : null),
  withAccountStorage: (userId: string, operation: () => unknown) => {
    const turn = (mocks.turns.get(userId) ?? Promise.resolve()).then(async () => {
      await mocks.lock(userId);
      return operation();
    });
    mocks.turns.set(
      userId,
      turn.catch(() => {}),
    );
    return turn;
  },
}));

const goesOn = async () => true;
const deleted = () => mocks.deleteLocalDatabase.mock.calls.map(([userId]) => userId);

let localData: typeof import('./localData');
beforeEach(async () => {
  localStorage.clear();
  vi.clearAllMocks();
  mocks.server = '';
  mocks.accounts = [];
  mocks.shown = undefined;
  mocks.turns.clear();
  mocks.lock.mockReset().mockImplementation(async () => {});
  mocks.native = false;
  vi.resetModules();
  localData = await import('./localData');
});

describe('clearing an account’s data', () => {
  it('leaves it to the page that has it open, and only for that account', async () => {
    const clear = vi.fn(async () => {});
    localData.registerLocalData('ada', clear);
    await localData.clearLocalData('bob', goesOn);
    expect(clear).not.toHaveBeenCalled();
    expect(mocks.deleteOutbox.mock.calls).toEqual([['bob']]);
    expect(deleted()).toEqual(['bob']);

    await localData.clearLocalData('ada', goesOn);
    expect(clear).toHaveBeenCalledOnce();
    expect(mocks.deleteOutbox).toHaveBeenCalledTimes(1);
  });

  it('deletes the outbox even when the database cannot go, and says so', async () => {
    mocks.deleteLocalDatabase.mockRejectedValueOnce(new Error('In use'));
    await expect(localData.clearLocalData('bob', goesOn)).rejects.toThrow('In use');
    expect(mocks.deleteOutbox).toHaveBeenCalledWith('bob');
  });

  it('forgets whether the account had notifications on here', async () => {
    localStorage.setItem('bounce-push:bob', 'true');
    localStorage.setItem('bounce-push:ada', 'true');
    await localData.clearLocalData('bob', goesOn);
    expect(localStorage.getItem('bounce-push:bob')).toBeNull();
    expect(localStorage.getItem('bounce-push:ada')).toBe('true');
  });

  it('takes its reminders off the Android app, which keeps ringing on a failure', async () => {
    await localData.clearLocalData('bob', goesOn);
    expect(mocks.clearPhone).not.toHaveBeenCalled();
    mocks.native = true;
    await localData.clearLocalData('bob', goesOn);
    expect(mocks.clearPhone.mock.calls).toEqual([['bob']]);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mocks.clearPhone.mockRejectedValueOnce(new Error('No plugin'));
    await localData.clearLocalData('bob', goesOn);
    expect(mocks.deleteLocalDatabase).toHaveBeenCalledTimes(3);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it('forgets its notes drafts, and only its own', async () => {
    localStorage.setItem('bounce-notes-draft:bob:tracker-1', '{}');
    localStorage.setItem('bounce-notes-draft:ada:tracker-1', '{}');
    await localData.clearLocalData('bob', goesOn);
    expect(localStorage.getItem('bounce-notes-draft:bob:tracker-1')).toBeNull();
    expect(localStorage.getItem('bounce-notes-draft:ada:tracker-1')).toBe('{}');
  });

  it('forgets how it viewed the catalog, which names its tags', async () => {
    localStorage.setItem('bounce-catalog-view:bob', '{}');
    localStorage.setItem('bounce-catalog-view:ada', '{}');
    await localData.clearLocalData('bob', goesOn);
    expect(localStorage.getItem('bounce-catalog-view:bob')).toBeNull();
    expect(localStorage.getItem('bounce-catalog-view:ada')).toBe('{}');
  });
});

describe('an account that signs in again while its data is deleted', () => {
  /** What the new session has by the time the deletion goes on. */
  const keepNew = () => {
    localStorage.setItem('bounce-push:bob', 'new');
    localStorage.setItem('bounce-notes-draft:bob:tracker-1', 'new');
    localStorage.setItem('bounce-catalog-view:bob', 'new');
  };
  const newOnes = () => Object.values({ ...localStorage }).filter((value) => value === 'new');

  it('keeps the rest once the phone has forgotten its reminders', async () => {
    mocks.native = true;
    let leaving = true;
    mocks.clearPhone.mockImplementationOnce(async () => {
      leaving = false;
      keepNew();
    });
    const clear = vi.fn(async () => {});
    localData.registerLocalData('bob', clear);
    await localData.clearLocalData('bob', async () => leaving);
    expect(clear).not.toHaveBeenCalled();
    expect(mocks.deleteOutbox).not.toHaveBeenCalled();
    expect(deleted()).toEqual([]);
    expect(newOnes()).toHaveLength(3);
  });

  it('is asked about before each file, by whoever has the database', async () => {
    const clear = vi.fn(async (_goesOn: () => Promise<boolean>) => {});
    await localData.clearLocalData('bob', goesOn);
    expect(mocks.deleteLocalDatabase).toHaveBeenCalledWith('bob', goesOn);
    localData.registerLocalData('bob', clear);
    await localData.clearLocalData('bob', goesOn);
    expect(clear).toHaveBeenCalledWith(goesOn);
  });

  it('is not forgotten by a page that was finishing its sign-out', async () => {
    localStorage.setItem('bounce-account-removed:bob', 'true');
    mocks.accounts = [{ user: { id: 'bob' } }];
    mocks.deleteLocalDatabase.mockImplementationOnce(async (_, goesOn) => {
      expect(await goesOn?.()).toBe(true);
      localStorage.removeItem('bounce-account-removed:bob');
      expect(await goesOn?.()).toBe(false);
    });
    await localData.finishSignOuts();
    expect(mocks.forgetAccount).not.toHaveBeenCalled();
    expect(mocks.dropLeftSubscription).not.toHaveBeenCalled();
  });
});

describe('sign-outs left half done', () => {
  it('are finished, leaving out accounts that signed in again', async () => {
    localStorage.setItem('bounce-account-removed:ada', 'true');
    localStorage.setItem('bounce-account-removed:bob', 'true');
    // Signing in again holds the account's lock until it is listed.
    mocks.lock.mockImplementation(async (userId) => {
      if (userId === 'bob') localStorage.removeItem('bounce-account-removed:bob');
    });
    mocks.accounts = [{ user: { id: 'ada' } }, { user: { id: 'bob' } }];
    localStorage.setItem('bounce-push:bob', 'true');
    await localData.finishSignOuts();
    expect(localStorage.getItem('bounce-push:bob')).toBe('true');
    expect(mocks.deleteOutbox.mock.calls).toEqual([['ada']]);
    expect(mocks.forgetAccount.mock.calls).toEqual([['ada']]);
    // Nobody may have told the server to stop sending Ada's notifications here.
    expect(mocks.dropLeftSubscription).toHaveBeenCalledOnce();
  });

  it('drop the subscription for as long as one of the accounts has not signed in again', async () => {
    const mark = (userId: string) => `bounce-account-removed:${userId}`;
    mocks.accounts = [{ user: { id: 'ada' } }, { user: { id: 'bob' } }];
    for (const { user } of mocks.accounts) localStorage.setItem(mark(user.id), 'true');
    await localData.finishSignOuts();
    const goesOn = mocks.dropLeftSubscription.mock.calls[0]?.[0];
    expect(await goesOn?.()).toBe(true);
    localStorage.removeItem(mark('ada'));
    expect(await goesOn?.()).toBe(true);
    localStorage.removeItem(mark('bob'));
    expect(await goesOn?.()).toBe(false);
  });

  it('leave the subscription alone for a sign-out that had finished', async () => {
    // The mark stays until the account signs in again.
    localStorage.setItem('bounce-account-removed:ada', 'true');
    await localData.finishSignOuts();
    expect(mocks.forgetAccount.mock.calls).toEqual([['ada']]);
    expect(mocks.dropLeftSubscription).not.toHaveBeenCalled();
  });

  it('leave out one that was still counting what it would delete', async () => {
    localStorage.setItem('bounce-account-removed:ada', 'counting 1');
    mocks.accounts = [{ user: { id: 'ada' } }];
    await localData.finishSignOuts();
    expect(mocks.deleteOutbox).not.toHaveBeenCalled();
    expect(mocks.deleteLocalDatabase).not.toHaveBeenCalled();
    expect(mocks.forgetAccount).not.toHaveBeenCalled();
  });

  it('are only those of this server', async () => {
    mocks.server = ':http://localhost:17903';
    localStorage.setItem('bounce-account-removed:http://devbox:17080:ada', 'true');
    localStorage.setItem('bounce-account-removed:http://localhost:17903:bob', 'true');
    await localData.finishSignOuts();
    expect(deleted()).toEqual(['bob']);
  });

  it('leave out those of a pinned build, in a build that is not pinned', async () => {
    localStorage.setItem('bounce-account-removed:http://devbox:17080:ada', 'true');
    await localData.finishSignOuts();
    expect(mocks.deleteLocalDatabase).not.toHaveBeenCalled();
  });

  it('never keep the page from starting', async () => {
    localStorage.setItem('bounce-account-removed:ada', 'true');
    mocks.deleteOutbox.mockRejectedValueOnce(new Error('Blocked'));
    await expect(localData.finishSignOuts()).resolves.toBeUndefined();
    // Tried again at the next load, and still listed until it works.
    expect(mocks.forgetAccount).not.toHaveBeenCalled();
    expect(mocks.dropLeftSubscription).not.toHaveBeenCalled();
  });
});

describe('a database still in use by a tab that is closing', () => {
  const inUse = () => new DOMException('In use', 'NoModificationAllowedError');
  const mark = (userId: string) => `bounce-account-removed:${userId}`;
  /** Signs an account in as `auth.ts` does: once nothing is deleting its data. */
  const signIn = (userId: string) =>
    import('./auth').then(({ withAccountStorage }) =>
      withAccountStorage(userId, () => {
        localStorage.removeItem(mark(userId));
        mocks.accounts = [{ user: { id: userId } } as (typeof mocks.accounts)[number]];
      }),
    );

  beforeEach(() => {
    localStorage.setItem(mark('ada'), 'true');
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    mocks.deleteLocalDatabase.mockReset().mockImplementation(async () => {});
  });

  it('is deleted a moment later, which the page does not wait for', async () => {
    mocks.deleteLocalDatabase.mockRejectedValueOnce(inUse()).mockRejectedValueOnce(inUse());
    // No timer has run.
    await localData.finishSignOuts();
    expect(deleted()).toEqual(['ada']);
    expect(mocks.forgetAccount).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(99);
    expect(deleted()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(deleted()).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(400);
    expect(deleted()).toHaveLength(3);
    expect(mocks.forgetAccount.mock.calls).toEqual([['ada']]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(deleted()).toHaveLength(3);
  });

  it('is left to the next start if it is never free, and holds up no other', async () => {
    localStorage.setItem(mark('bob'), 'true');
    mocks.deleteLocalDatabase.mockImplementation(async (userId) => {
      if (userId === 'ada') throw inUse();
    });
    await localData.finishSignOuts();
    expect(mocks.forgetAccount.mock.calls).toEqual([['bob']]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(deleted()).toEqual(['ada', 'bob', 'ada', 'ada', 'ada']);
    expect(console.warn).toHaveBeenCalledOnce();
    expect(localStorage.getItem(mark('ada'))).toBe('true');
  });

  it('is tried again although the outbox failed as well', async () => {
    mocks.deleteOutbox.mockRejectedValueOnce(new Error('Blocked'));
    mocks.deleteLocalDatabase.mockRejectedValueOnce(inUse());
    await localData.finishSignOuts();
    await vi.advanceTimersByTimeAsync(100);
    expect(deleted()).toHaveLength(2);
    expect(mocks.forgetAccount.mock.calls).toEqual([['ada']]);
  });

  it('is not tried again for any other failure, such as on Android', async () => {
    mocks.deleteLocalDatabase.mockRejectedValue(new Error('The database did not answer.'));
    await localData.finishSignOuts();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(deleted()).toEqual(['ada']);
  });

  it('is kept once its account has signed in again between two tries', async () => {
    mocks.deleteLocalDatabase.mockRejectedValue(inUse());
    await localData.finishSignOuts();
    await vi.advanceTimersByTimeAsync(100);
    expect(deleted()).toHaveLength(2);
    // Nothing holds it up between tries.
    await signIn('ada');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(deleted()).toHaveLength(2);
    expect(mocks.deleteOutbox).toHaveBeenCalledTimes(2);
    expect(mocks.forgetAccount).not.toHaveBeenCalled();
  });

  it.each([
    ['works', () => {}],
    [
      'fails',
      () => {
        throw inUse();
      },
    ],
  ])('lets a sign-in during a try wait, and then keeps its data, if the try %s', async (_, end) => {
    mocks.deleteLocalDatabase.mockRejectedValueOnce(inUse());
    await localData.finishSignOuts();
    let finish = () => {};
    mocks.deleteLocalDatabase.mockImplementationOnce(() =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }).then(end),
    );
    await vi.advanceTimersByTimeAsync(100);
    const signedIn = vi.fn();
    void signIn('ada').then(signedIn);
    await vi.advanceTimersByTimeAsync(50);
    expect(signedIn).not.toHaveBeenCalled();
    finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(signedIn).toHaveBeenCalled();
    const forgotten = mocks.forgetAccount.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(deleted()).toHaveLength(2);
    expect(mocks.forgetAccount).toHaveBeenCalledTimes(forgotten);
  });

  it('is kept if the account signed in again while this tab slept between two tries', async () => {
    mocks.deleteLocalDatabase.mockRejectedValue(inUse());
    await localData.finishSignOuts();
    vi.setSystemTime(Date.now() + 60_000);
    await vi.advanceTimersByTimeAsync(500);
    // Only now does it hear of that.
    localStorage.removeItem(mark('ada'));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(deleted()).toHaveLength(1);
    expect(mocks.forgetAccount).not.toHaveBeenCalled();
  });

  it('is kept while the account is only being counted', async () => {
    mocks.deleteLocalDatabase.mockRejectedValue(inUse());
    await localData.finishSignOuts();
    await signIn('ada');
    localStorage.setItem(mark('ada'), 'counting 1');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(deleted()).toHaveLength(1);
    expect(localStorage.getItem(mark('ada'))).toBe('counting 1');
  });

  it('is left to the page if that shows the account, whose sign-out was cut short', async () => {
    mocks.accounts = [{ user: { id: 'ada' } }];
    mocks.shown = 'ada';
    mocks.deleteLocalDatabase.mockRejectedValueOnce(inUse());
    await localData.finishSignOuts();
    const clear = vi.fn(async () => {});
    localData.registerLocalData('ada', clear);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(clear).not.toHaveBeenCalled();
    expect(deleted()).toHaveLength(1);
    expect(mocks.forgetAccount).not.toHaveBeenCalled();
  });

  it('takes along another account whose sign-out was cut short, and says so to the page', async () => {
    mocks.accounts = [{ user: { id: 'ada' } }, { user: { id: 'bob' } }];
    mocks.shown = 'bob';
    mocks.deleteLocalDatabase.mockRejectedValueOnce(inUse());
    await localData.finishSignOuts();
    expect(localData.leftLate.get()).toBe(0);
    await vi.advanceTimersByTimeAsync(100);
    expect(mocks.forgetAccount.mock.calls).toEqual([['ada']]);
    expect(localData.leftLate.get()).toBe(1);
    // The page has renewed the subscription for the others as it started.
    expect(mocks.dropLeftSubscription).not.toHaveBeenCalled();
  });
});
