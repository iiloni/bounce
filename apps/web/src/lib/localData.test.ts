import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  deleteLocalDatabase: vi.fn(async (_userId: string) => {}),
  deleteOutbox: vi.fn(async (_userId: string) => {}),
  forgetAccount: vi.fn(),
  lock: vi.fn(async (_userId: string) => {}),
  dropLeftSubscription: vi.fn(async () => {}),
  accounts: [] as { user: { id: string } }[],
  native: false,
  clearPhone: vi.fn(async (_userId: string | undefined) => {}),
  // What a development build pinned to a server puts before the id.
  server: '',
}));
vi.mock('./localStore', () => ({
  deleteLocalDatabase: mocks.deleteLocalDatabase,
  deleteOutbox: mocks.deleteOutbox,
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
  withAccountStorage: async (userId: string, operation: () => unknown) => {
    await mocks.lock(userId);
    return operation();
  },
}));

let localData: typeof import('./localData');
beforeEach(async () => {
  localStorage.clear();
  vi.clearAllMocks();
  mocks.server = '';
  mocks.accounts = [];
  mocks.native = false;
  vi.resetModules();
  localData = await import('./localData');
});

describe('clearing an account’s data', () => {
  it('leaves it to the page that has it open, and only for that account', async () => {
    const clear = vi.fn(async () => {});
    localData.registerLocalData('ada', clear);
    await localData.clearLocalData('bob');
    expect(clear).not.toHaveBeenCalled();
    expect(mocks.deleteOutbox.mock.calls).toEqual([['bob']]);
    expect(mocks.deleteLocalDatabase.mock.calls).toEqual([['bob']]);

    await localData.clearLocalData('ada');
    expect(clear).toHaveBeenCalledOnce();
    expect(mocks.deleteOutbox).toHaveBeenCalledTimes(1);
  });

  it('deletes the outbox even when the database cannot go, and says so', async () => {
    mocks.deleteLocalDatabase.mockRejectedValueOnce(new Error('In use'));
    await expect(localData.clearLocalData('bob')).rejects.toThrow('In use');
    expect(mocks.deleteOutbox).toHaveBeenCalledWith('bob');
  });

  it('forgets whether the account had notifications on here', async () => {
    localStorage.setItem('bounce-push:bob', 'true');
    localStorage.setItem('bounce-push:ada', 'true');
    await localData.clearLocalData('bob');
    expect(localStorage.getItem('bounce-push:bob')).toBeNull();
    expect(localStorage.getItem('bounce-push:ada')).toBe('true');
  });

  it('takes its reminders off the Android app, which keeps ringing on a failure', async () => {
    await localData.clearLocalData('bob');
    expect(mocks.clearPhone).not.toHaveBeenCalled();
    mocks.native = true;
    await localData.clearLocalData('bob');
    expect(mocks.clearPhone.mock.calls).toEqual([['bob']]);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mocks.clearPhone.mockRejectedValueOnce(new Error('No plugin'));
    await localData.clearLocalData('bob');
    expect(mocks.deleteLocalDatabase).toHaveBeenCalledTimes(3);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it('forgets its notes drafts, and only its own', async () => {
    localStorage.setItem('bounce-notes-draft:bob:tracker-1', '{}');
    localStorage.setItem('bounce-notes-draft:ada:tracker-1', '{}');
    await localData.clearLocalData('bob');
    expect(localStorage.getItem('bounce-notes-draft:bob:tracker-1')).toBeNull();
    expect(localStorage.getItem('bounce-notes-draft:ada:tracker-1')).toBe('{}');
  });

  it('forgets how it viewed the catalog, which names its tags', async () => {
    localStorage.setItem('bounce-catalog-view:bob', '{}');
    localStorage.setItem('bounce-catalog-view:ada', '{}');
    await localData.clearLocalData('bob');
    expect(localStorage.getItem('bounce-catalog-view:bob')).toBeNull();
    expect(localStorage.getItem('bounce-catalog-view:ada')).toBe('{}');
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
    await localData.finishSignOuts();
    expect(mocks.deleteOutbox.mock.calls).toEqual([['ada']]);
    expect(mocks.forgetAccount.mock.calls).toEqual([['ada']]);
    // Nobody may have told the server to stop sending Ada's notifications here.
    expect(mocks.dropLeftSubscription).toHaveBeenCalledOnce();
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
    expect(mocks.deleteLocalDatabase.mock.calls).toEqual([['bob']]);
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
