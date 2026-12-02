import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  deleteLocalDatabase: vi.fn(async (_userId: string) => {}),
  deleteOutbox: vi.fn(async (_userId: string) => {}),
  forgetAccount: vi.fn(),
  lock: vi.fn(async (_userId: string) => {}),
  // What a development build pinned to a server puts before the id.
  server: '',
}));
vi.mock('./localStore', () => ({
  deleteLocalDatabase: mocks.deleteLocalDatabase,
  deleteOutbox: mocks.deleteOutbox,
}));
vi.mock('./auth', () => ({
  forgetAccount: mocks.forgetAccount,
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
});

describe('sign-outs left half done', () => {
  it('are finished, leaving out accounts that signed in again', async () => {
    localStorage.setItem('bounce-account-removed:ada', 'true');
    localStorage.setItem('bounce-account-removed:bob', 'true');
    // Signing in again holds the account's lock until it is listed.
    mocks.lock.mockImplementation(async (userId) => {
      if (userId === 'bob') localStorage.removeItem('bounce-account-removed:bob');
    });
    await localData.finishSignOuts();
    expect(mocks.deleteOutbox.mock.calls).toEqual([['ada']]);
    expect(mocks.forgetAccount.mock.calls).toEqual([['ada']]);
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
  });
});
