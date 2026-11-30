import type { TxidResponse } from '@bounce/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  user: { id: 'user-1', name: 'Ada', email: 'ada@example.com' } as { id: string } | null,
  durable: true,
  // Outlives a page load, as IndexedDB does.
  stored: new Map<string, string>(),
  asked: vi.fn(),
  storing: Promise.resolve(),
  toast: vi.fn(),
  send: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: { error: mocks.toast } }));
vi.mock('./serverUrl', () => ({ getServerUrl: () => 'https://bounce.example' }));
vi.mock('./auth', () => ({
  getAuthToken: () => 'token',
  getSignedInUser: () => mocks.user,
  resolveSignedInUser: async () => mocks.user,
  removedKey: (userId: string) => `bounce-account-removed:${userId}`,
}));
vi.mock('./shapeFetch', () => ({ shapeFetch: () => new Promise(() => {}) }));
vi.mock('./localData', () => ({ registerLocalData: vi.fn() }));
vi.mock('./localStore', async (original) => ({
  ...(await original<typeof import('./localStore')>()),
  openLocalDatabase: async () => null,
  openOutbox: async () => ({
    durable: mocks.durable,
    storage: {
      get: async (key: string) => mocks.stored.get(key) ?? null,
      set: async (key: string, value: string) => {
        mocks.asked(key);
        await mocks.storing;
        mocks.stored.set(key, value);
      },
      delete: async (key: string) => void mocks.stored.delete(key),
      keys: async () => [...mocks.stored.keys()],
      clear: async () => mocks.stored.clear(),
    },
    destroy: async () => {},
  }),
}));
vi.mock('./api', async (original) => ({
  ...(await original<typeof import('./api')>()),
  api: {
    updateHome: (body: object) => mocks.send('update home', body),
    createCategory: (body: { name: string }) => mocks.send(`create ${body.name}`, body),
    updateCategory: (id: string, body: object) => mocks.send(`update ${id}`, body),
    deleteCategory: (id: string) => mocks.send(`delete ${id}`),
  },
}));

/** One tab that keeps its outbox: the lock is granted at once. */
Object.defineProperty(navigator, 'locks', {
  configurable: true,
  value: {
    request: (_name: string, _options: object, callback: (lock: object) => unknown) =>
      Promise.resolve(callback({})),
  },
});

let collections: typeof import('./collections');
let status: typeof import('./syncStatus');
let errors: typeof import('./api');
let compatibility: typeof import('./compatibility');

/** Loads the page: what the outbox stored is all that is left of the last one. */
async function load() {
  // The last page's retries end with it.
  vi.clearAllTimers();
  vi.resetModules();
  status = await import('./syncStatus');
  errors = await import('./api');
  compatibility = await import('./compatibility');
  collections = await import('./collections');
}

const done: TxidResponse = { txid: null };
const category = (id: string, name: string) => ({
  id: `019bd4c0-0000-7000-8000-00000000000${id}`,
  name,
  icon: null,
  color: null,
  position: `a${id}`,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
});
const create = (id: string, name: string) =>
  collections.write(() => collections.categoriesCollection.insert(category(id, name)));
/** Writes settle only once stored, and their failures are the outbox's to handle. */
const ignore = (transaction: { isPersisted: { promise: Promise<unknown> } }) =>
  transaction.isPersisted.promise.catch(() => {});
const sent = () => mocks.send.mock.calls.map(([what]) => what);
const names = () => [...collections.categoriesCollection.values()].map(({ name }) => name);

beforeEach(async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  localStorage.clear();
  mocks.stored.clear();
  mocks.asked.mockReset();
  mocks.storing = Promise.resolve();
  mocks.durable = true;
  mocks.toast.mockReset();
  mocks.send.mockReset().mockResolvedValue(done);
  await load();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('what the outbox keeps', () => {
  const gate = () => new compatibility.CompatibilityError('client-too-old');
  it.each([
    ['a lost connection', () => new TypeError('Failed to fetch'), { offline: true }],
    [
      'a request that timed out',
      () => new DOMException('Timed out', 'TimeoutError'),
      { offline: true },
    ],
    ['a server that is down', () => new errors.ApiError(503, 'Unavailable'), { offline: true }],
    [
      'an error in the server',
      () => new errors.ApiError(500, '{"error":"x"}', false, true),
      { offline: true },
    ],
    [
      'too many requests',
      () => new errors.ApiError(429, '{"error":"x"}', false, true),
      { offline: true },
    ],
    ['a proxy’s 403', () => new errors.ApiError(403, 'Forbidden'), { offline: true }],
    ['a proxy’s 404', () => new errors.ApiError(404, 'Not Found'), { offline: true }],
    ['a proxy’s 400', () => new errors.ApiError(400, 'Bad Request 400 422'), { offline: true }],
    [
      'an answer that is not Bounce’s',
      () => new Error('Unexpected answer to a write'),
      { offline: true },
    ],
    [
      'an ended session',
      () => new errors.ApiError(401, '{"error":"x"}', false, true),
      { signedOut: true },
    ],
    ['a token replaced meanwhile', () => new errors.ApiError(401, '{"error":"x"}', true, true), {}],
    ['another protocol', gate, {}],
  ] as const)(
    'retries after %s, in order and without reporting anything',
    async (_, error, shown) => {
      mocks.send.mockRejectedValueOnce(error());
      ignore(create('1', 'Kitchen'));
      ignore(create('2', 'Garden'));
      await vi.waitFor(() => expect(sent()).toEqual(['create Kitchen']));
      await vi.waitFor(() => expect(mocks.stored.size).toBe(2));
      expect(status.getSyncStatus()).toMatchObject({
        pending: 2,
        offline: false,
        signedOut: false,
        ...shown,
      });
      expect(names()).toEqual(['Kitchen', 'Garden']);

      await vi.advanceTimersByTimeAsync(10_000);
      await vi.waitFor(() =>
        expect(sent()).toEqual(['create Kitchen', 'create Kitchen', 'create Garden']),
      );
      await vi.waitFor(() => expect(mocks.stored.size).toBe(0));
      expect(status.getSyncStatus()).toMatchObject({
        pending: 0,
        offline: false,
        signedOut: false,
      });
      expect(mocks.toast).not.toHaveBeenCalled();
    },
  );

  it('keeps retrying for as long as it takes', async () => {
    mocks.send.mockRejectedValue(new TypeError('Failed to fetch'));
    ignore(create('1', 'Kitchen'));
    await vi.waitFor(() => expect(sent()).toHaveLength(1));
    for (let hour = 0; hour < 5; hour++) await vi.advanceTimersByTimeAsync(3_600_000);
    expect(sent().length).toBeGreaterThan(20);
    expect(mocks.stored.size).toBe(1);
    expect(mocks.toast).not.toHaveBeenCalled();
  });
});

describe('what it drops', () => {
  it.each([
    [400, 'The server turned it down.'],
    [403, 'The server turned it down.'],
    [404, 'It was deleted on another device.'],
    [409, 'The server turned it down.'],
  ])('reports a %s, undoes that change and sends the rest', async (code, reason) => {
    mocks.send.mockImplementation(async (what: string) => {
      if (what === 'create Kitchen') throw new errors.ApiError(code, '{"error":"x"}', false, true);
      return done;
    });
    const refused = create('1', 'Kitchen');
    ignore(create('2', 'Garden'));
    await expect(refused.isPersisted.promise).rejects.toThrow(reason);
    await vi.waitFor(() => expect(sent()).toEqual(['create Kitchen', 'create Garden']));
    await vi.waitFor(() => expect(mocks.stored.size).toBe(0));
    expect(status.getSyncStatus().pending).toBe(0);
    expect(mocks.toast).toHaveBeenCalledExactlyOnceWith('A change could not be saved', {
      description: reason,
    });
    expect(names()).not.toContain('Kitchen');
  });

  it('reports a queued change this version cannot send, and sends the rest', async () => {
    mocks.send.mockRejectedValue(new TypeError('Failed to fetch'));
    ignore(create('1', 'Kitchen'));
    ignore(create('2', 'Garden'));
    await vi.waitFor(() => expect(mocks.stored.size).toBe(2));
    // As an earlier version might have left it.
    const [key, value] = [...mocks.stored][0] ?? [];
    if (!key || !value) throw new Error('Nothing is queued');
    mocks.stored.set(key, value.replaceAll('"Kitchen"', '""'));

    mocks.send.mockReset().mockResolvedValue(done);
    await load();
    await vi.waitFor(() => expect(sent()).toEqual(['create Garden']));
    await vi.waitFor(() => expect(mocks.stored.size).toBe(0));
    expect(mocks.toast).toHaveBeenCalledExactlyOnceWith('A change could not be saved', {
      description: 'Invalid change',
    });
    // Nor does it still count as waiting.
    expect(status.getSyncStatus().pending).toBe(0);
  });
});

describe('the order of the queue', () => {
  it('sends what was made offline in the order it was made, also after a reload', async () => {
    mocks.send.mockRejectedValue(new TypeError('Failed to fetch'));
    const id = category('1', '').id;
    ignore(create('1', 'Kitchen'));
    ignore(
      collections.write(() =>
        collections.categoriesCollection.update(id, (draft) => {
          draft.name = 'Bathroom';
        }),
      ),
    );
    ignore(collections.write(() => collections.categoriesCollection.delete(id)));
    ignore(create('2', 'Garden'));
    await vi.waitFor(() => expect(mocks.stored.size).toBe(4));

    let reconnect = () => {};
    const connected = new Promise<void>((resolve) => {
      reconnect = resolve;
    });
    mocks.send.mockReset().mockImplementation(() => connected.then(() => done));
    await load();
    expect(status.getSyncStatus().pending).toBe(4);
    reconnect();
    await vi.waitFor(() =>
      expect(sent()).toEqual(['create Kitchen', `update ${id}`, `delete ${id}`, 'create Garden']),
    );
    await vi.waitFor(() => expect(status.getSyncStatus().pending).toBe(0));
  });

  it('holds when the clock is set back between two changes', async () => {
    mocks.send.mockRejectedValue(new TypeError('Failed to fetch'));
    ignore(create('1', 'Kitchen'));
    await vi.waitFor(() => expect(mocks.stored.size).toBe(1));
    vi.setSystemTime(Date.now() - 24 * 3_600_000);
    ignore(create('2', 'Garden'));
    await vi.waitFor(() => expect(mocks.stored.size).toBe(2));

    // And when it was set back before this page opened.
    let reconnect = () => {};
    const connected = new Promise<void>((resolve) => {
      reconnect = resolve;
    });
    mocks.send.mockReset().mockImplementation(() => connected.then(() => done));
    await load();
    ignore(create('3', 'Attic'));
    await vi.waitFor(() => expect(mocks.stored.size).toBe(3));
    reconnect();
    await vi.waitFor(() =>
      expect(sent()).toEqual(['create Kitchen', 'create Garden', 'create Attic']),
    );
  });
});

it('sends the changes of one write in the order they were made', async () => {
  ignore(
    collections.write(() => {
      collections.categoriesCollection.insert(category('2', 'Garden'));
      collections.categoriesCollection.insert(category('3', 'Attic'));
    }),
  );
  await vi.waitFor(() => expect(sent()).toEqual(['create Garden', 'create Attic']));
});

it('is done with a write once the server has it, not once it streams back', async () => {
  mocks.send.mockResolvedValue({ txid: 7 });
  ignore(create('1', 'Kitchen'));
  await vi.waitFor(() => expect(status.getSyncStatus().pending).toBe(0));
  await vi.waitFor(() => expect(mocks.stored.size).toBe(0));
  // Still shown until the stream takes over.
  expect(names()).toEqual(['Kitchen']);
  // A page that closes meanwhile must not send it again, over somebody's newer edit.
  await load();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(sent()).toEqual(['create Kitchen']);
});

describe('a write', () => {
  it('is refused while its account is signing out', async () => {
    localStorage.setItem('bounce-account-removed:user-1', 'true');
    expect(() => create('1', 'Kitchen')).toThrow('signing out');
    expect(names()).toEqual([]);
    expect(mocks.stored.size).toBe(0);
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.toast).toHaveBeenCalledOnce();
  });

  const closing = () => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };

  it('holds the page open only until it is stored', async () => {
    mocks.send.mockReturnValue(new Promise(() => {}));
    let store = () => {};
    mocks.storing = new Promise<void>((resolve) => {
      store = resolve;
    });
    ignore(create('1', 'Kitchen'));
    expect(closing()).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(closing()).toBe(true);
    store();
    await collections.waitForPendingWritesStored();
    expect(mocks.stored.size).toBe(1);
    await vi.waitFor(() => expect(closing()).toBe(false));
  });

  it('is on its way to the store before anything can show it', () => {
    ignore(create('1', 'Kitchen'));
    expect(mocks.asked).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/^tx:/));
  });

  it('is not kept for later when it could not be stored, which is reported', async () => {
    mocks.send.mockReturnValue(new Promise(() => {}));
    // The first try stores it, and the one its sending waits for fails.
    mocks.asked.mockReturnValueOnce(undefined).mockImplementation(() => {
      throw new DOMException('Full', 'QuotaExceededError');
    });
    await expect(create('1', 'Kitchen').isPersisted.promise).rejects.toThrow('Full');
    expect(mocks.stored.size).toBe(0);
    expect(names()).toEqual([]);
    expect(closing()).toBe(false);
    await vi.waitFor(() =>
      expect(mocks.toast).toHaveBeenCalledExactlyOnceWith('A change could not be saved', {
        description: 'It could not be stored on this device.',
      }),
    );
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('is waited for while storing it takes long', async () => {
    let store = () => {};
    mocks.storing = new Promise<void>((resolve) => {
      store = resolve;
    });
    mocks.send.mockReturnValue(new Promise(() => {}));
    ignore(create('1', 'Kitchen'));
    const stored = vi.fn();
    void collections.waitForPendingWritesStored().then(stored);
    await vi.advanceTimersByTimeAsync(5000);
    expect(stored).not.toHaveBeenCalled();
    store();
    await vi.waitFor(() => expect(stored).toHaveBeenCalled());
    expect(mocks.stored.size).toBe(1);
  });

  it('holds the page open until it is sent where nothing can store it', async () => {
    mocks.durable = false;
    await load();
    let finish = (_: TxidResponse) => {};
    mocks.send.mockReturnValue(
      new Promise<TxidResponse>((resolve) => {
        finish = resolve;
      }),
    );
    ignore(create('1', 'Kitchen'));
    await vi.waitFor(() => expect(sent()).toHaveLength(1));
    expect(closing()).toBe(true);
    finish(done);
    await vi.waitFor(() => expect(status.getSyncStatus().pending).toBe(0));
    await vi.waitFor(() => expect(closing()).toBe(false));
  });
});
