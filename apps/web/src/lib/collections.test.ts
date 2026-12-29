import { API_PROTOCOL_VERSION, TAG_COLOR_CONFLICT, type TxidResponse } from '@bounce/shared';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { RELOAD_MS } from './outboxLeader';
import { migrateTagWrites } from './tagMigration';

const mocks = vi.hoisted(() => ({
  user: { id: 'user-1', name: 'Ada', email: 'ada@example.com' } as { id: string } | null,
  durable: true,
  /** Whether another tab has deleted the outbox, as it signed the account out. */
  deleted: false,
  /** Whether the open page says that it may still save changes. */
  saving: false,
  /** The locks by which the open page tells of the finished writes that are still stored. */
  finished: new Set<string>(),
  // Outlives a page load, as IndexedDB does.
  stored: new Map<string, string>(),
  taken: new Map<string, string>(),
  /** The device's saved rows by collection, or null where it has no database. */
  rows: null as Record<string, ({ id: string } | { userId: string })[]> | null,
  /**
   * How far along the log they are, which other tabs move too, or null before the first sync, and
   * what the database waits for.
   */
  offset: '10_0' as string | null,
  looking: Promise.resolve(),
  /** What the device takes over its rows. */
  loading: Promise.resolve(),
  /** Settles once the database has answered nothing for too long. */
  silence: new Promise<void>(() => {}),
  /** By shape, how to answer the request its stream is waiting on. */
  streams: new Map<string, (response: Response) => void>(),
  asked: vi.fn(),
  storing: Promise.resolve(),
  reading: Promise.resolve(),
  /** The reading of what the server has taken. */
  readingTaken: Promise.resolve(),
  read: vi.fn(),
  /** Whether another tab keeps the outbox, and how it hands it over. */
  follows: false,
  handOver: () => {},
  /** The open page's own: the mocked module outlives a page load, and so would what it imports. */
  createOnlineDetector: null as typeof import('./localStore').createOnlineDetector | null,
  /** Ends what the open page hears of its connection. */
  leave: () => {},
  /** Deletes what the open page has open, and what of it was deleted. */
  clear: async (_goesOn: () => Promise<boolean>) => {},
  destroyed: [] as string[],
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
  getAccounts: () => [],
}));
vi.mock('./shapeFetch', () => ({
  shapeFetch: (input: string) =>
    new Promise((resolve) => {
      mocks.streams.set(new URL(input).pathname.split('/').at(-1) ?? '', resolve);
    }),
}));
vi.mock('./localData', () => ({
  registerLocalData: (_userId: string, clear: typeof mocks.clear) => {
    mocks.clear = clear;
  },
}));
vi.mock('./localStore', async (importOriginal) => {
  const original = await importOriginal<typeof import('./localStore')>();
  return {
    ...original,
    createOnlineDetector: () => {
      const create = mocks.createOnlineDetector ?? original.createOnlineDetector;
      const detector = create();
      mocks.leave = detector.dispose;
      return detector;
    },
    openLocalDatabase: async () => {
      const { rows } = mocks;
      if (!rows) return null;
      const { offset } = mocks;
      const position = { handle: 'log', offset };
      return {
        persistence: {
          adapter: {
            loadSubset: async (collection: string) => {
              await mocks.loading;
              return (rows[collection] ?? []).map((value) => ({
                key: 'id' in value ? value.id : value.userId,
                value,
              }));
            },
            loadCollectionMetadata: async (collection: string) =>
              offset === null
                ? []
                : [
                    {
                      key: 'electric:resume',
                      value: {
                        kind: 'resume',
                        ...position,
                        // Without these Electric's collection starts over from a snapshot.
                        shapeId: `{"params":null,"url":"https://bounce.example/api/shapes/${collection}"}`,
                        updatedAt: 1,
                        requiresTagState: false,
                      },
                    },
                  ],
            applyCommittedTx: async () => {},
            ensureIndex: async () => {},
          },
        },
        rows: {
          savedPosition: async () => {
            await mocks.looking;
            return mocks.offset === null ? null : { handle: 'log', offset: mocks.offset };
          },
          isBehind: () => false,
        },
        whileAnswering: (work: Promise<void>) => Promise.race([work, mocks.silence]),
        destroy: async (goesOn: () => Promise<boolean>) => {
          if (await goesOn()) mocks.destroyed.push('database');
        },
      };
    },
    openOutbox: async () => ({
      durable: mocks.durable,
      isDeleted: () => mocks.deleted,
      taken: {
        take: async (id: string, value: string) => {
          mocks.taken.set(id, value);
          mocks.stored.delete(`tx:${id}`);
        },
        all: async () => {
          await mocks.readingTaken;
          return [...mocks.taken].map(([id, value]) => ({ id, value }));
        },
        revise: async (id: string, revise: (value: string) => string | null) => {
          const value = mocks.taken.get(id);
          const next = value === undefined ? null : revise(value);
          if (next === null) mocks.taken.delete(id);
          else mocks.taken.set(id, next);
        },
        forget: async (id: string, value?: string) => {
          if (value === undefined || mocks.taken.get(id) === value) mocks.taken.delete(id);
        },
      },
      rewrite: async (gone: string[], kept: { id: string; value: string }[]) => {
        await mocks.storing;
        const before = new Map(mocks.stored);
        try {
          for (const id of gone) mocks.stored.delete(`tx:${id}`);
          for (const { id, value } of kept) mocks.stored.set(`tx:${id}`, value);
        } catch (error) {
          for (const [key, value] of before) mocks.stored.set(key, value);
          throw error;
        }
      },
      storage: {
        get: async (key: string) => mocks.stored.get(key) ?? null,
        set: async (key: string, value: string) => {
          mocks.asked(key);
          await mocks.storing;
          mocks.stored.set(key, value);
        },
        delete: async (key: string) => void mocks.stored.delete(key),
        keys: async () => {
          mocks.read();
          await mocks.reading;
          return [...mocks.stored.keys()];
        },
        clear: async () => mocks.stored.clear(),
      },
      destroy: async () => void mocks.destroyed.push('outbox'),
    }),
  };
});
vi.mock('./api', async (original) => ({
  ...(await original<typeof import('./api')>()),
  api: {
    updateHome: (body: object) => mocks.send('update home', body),
    createTag: (body: { name: string }) => mocks.send(`create ${body.name}`, body),
    updateTag: (id: string, body: object) => mocks.send(`update ${id}`, body),
    deleteTag: (id: string) => mocks.send(`delete ${id}`),
    createTracker: (body: { name: string }) => mocks.send(`create ${body.name}`, body),
    updateTracker: (...args: string[]) => mocks.send('update tracker', ...args),
    removeTracker: (...args: string[]) => mocks.send('remove tracker', ...args),
    addTrackerTag: (...args: string[]) => mocks.send('add tag', ...args),
    removeTrackerTag: (...args: string[]) => mocks.send('remove tag', ...args),
    createCompletion: (...args: string[]) => mocks.send('create completion', ...args),
    updateCompletion: (...args: string[]) => mocks.send('update completion', ...args),
    removeCompletion: (...args: string[]) => mocks.send('remove completion', ...args),
    createReminder: (body: object) => mocks.send('create reminder', body),
    updateReminder: (...args: unknown[]) => mocks.send('update reminder', ...args),
    snoozeFromNotification: (...args: unknown[]) => mocks.send('notification snooze', ...args),
    removeReminder: (...args: string[]) => mocks.send('remove reminder', ...args),
    updateUserSettings: (body: object) => mocks.send('update settings', body),
  },
}));

const SAVING_LOCK = 'bounce-account-removed:user-1:saving';
const FINISHED_LOCK = 'bounce-outbox-user-1:finished:';
/**
 * The lock of the tab that keeps the outbox: granted at once, unless another tab has it. And the one
 * by which a page says that it may save changes.
 */
Object.defineProperty(navigator, 'locks', {
  configurable: true,
  value: {
    request: async (
      name: string,
      options: LockOptions | (() => Promise<void>),
      callback: (lock: object | null) => unknown,
    ) => {
      if (typeof options === 'function') {
        const { finished } = mocks;
        finished.add(name);
        return options().finally(() => finished.delete(name));
      }
      if (name === SAVING_LOCK) {
        const held = callback({});
        mocks.saving = true;
        return Promise.resolve(held).finally(() => {
          mocks.saving = false;
        });
      }
      if (!mocks.follows) return callback({});
      if (options.ifAvailable) return callback(null);
      await new Promise<void>((resolve) => {
        mocks.handOver = () => {
          mocks.follows = false;
          resolve();
        };
      });
      return callback({});
    },
    query: async () => ({
      held: [...mocks.finished, ...(mocks.follows ? ['bounce-outbox-user-1'] : [])].map((name) => ({
        name,
      })),
    }),
  },
});

let collections: typeof import('./collections');
let status: typeof import('./syncStatus');
let errors: typeof import('./api');
let compatibility: typeof import('./compatibility');

/** What the open page hears other tabs with, and what may ask before it closes. */
const pageListeners: [type: string, listener: EventListenerOrEventListenerObject][] = [];
const listen = window.addEventListener.bind(window);
window.addEventListener = (
  type: string,
  listener: EventListenerOrEventListenerObject,
  options?: boolean | AddEventListenerOptions,
) => {
  if (type === 'storage' || type === 'beforeunload') pageListeners.push([type, listener]);
  listen(type, listener, options);
};

/** Loads the page: what the outbox stored is all that is left of the last one. */
async function load() {
  // The last page's retries end with it.
  vi.clearAllTimers();
  mocks.leave();
  for (const [type, listener] of pageListeners.splice(0))
    window.removeEventListener(type, listener);
  mocks.streams.clear();
  // The browser lets go of its locks.
  mocks.finished = new Set();
  vi.resetModules();
  status = await import('./syncStatus');
  errors = await import('./api');
  compatibility = await import('./compatibility');
  const store = await vi.importActual<typeof import('./localStore')>('./localStore');
  mocks.createOnlineDetector = store.createOnlineDetector;
  collections = await import('./collections');
}

const done: TxidResponse = { txid: null };
/** The server answers the check, though something in front of it refuses changes. */
const serverIsThere = () =>
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ min: 1, max: 99 })));
const sampleTag = (id: string, name: string) => ({
  id: `019bd4c0-0000-7000-8000-00000000000${id}`,
  name,
  parentId: null,
  icon: null,
  color: null,
  position: `a${id}`,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
});
const create = (id: string, name: string) =>
  collections.write(() => collections.tagsCollection.insert(sampleTag(id, name)));
/** Writes settle only once stored, and their failures are the outbox's to handle. */
const ignore = (transaction: { isPersisted: { promise: Promise<unknown> } }) =>
  transaction.isPersisted.promise.catch(() => {});
const sent = () => mocks.send.mock.calls.map(([what]) => what);
const names = () => [...collections.tagsCollection.values()].map(({ name }) => name);
type Streamed = {
  table: string;
  id: string;
  value: object;
  txids: number[];
  operation?: 'insert' | 'delete';
};
let cursor = 0;
/** Has the server's log of a shape go on with these updates. */
async function streams(shape: string, offset: string, ...updates: Streamed[]) {
  await vi.waitFor(() => expect(mocks.streams.has(shape)).toBe(true));
  const answer = mocks.streams.get(shape);
  mocks.streams.delete(shape);
  const messages = updates.map(({ table, id, value, txids, operation = 'update' }) => ({
    key: `"public"."${table}"/"${id}"`,
    value,
    headers: { operation, txids },
  }));
  answer?.(
    new Response(JSON.stringify([...messages, { headers: { control: 'up-to-date' } }]), {
      headers: {
        'content-type': 'application/json',
        'electric-handle': 'log',
        'electric-offset': offset,
        'electric-schema': '{"id":{"type":"text"},"name":{"type":"text"}}',
        // Never the same twice: Electric's client takes one it has seen for a cached answer.
        'electric-cursor': String(cursor++),
        'electric-up-to-date': '',
      },
    }),
  );
  await vi.advanceTimersByTimeAsync(100);
}
const renamed = (id: string, name: string, ...txids: number[]): Streamed => ({
  table: 'tags',
  id,
  value: { id, name },
  txids,
});
const SIGN_OUT_MARK = 'bounce-account-removed:user-1';
const markChanged = () =>
  window.dispatchEvent(
    new StorageEvent('storage', { key: SIGN_OUT_MARK, storageArea: localStorage }),
  );
/** Another tab begins to sign the account out. */
function signOut() {
  localStorage.setItem(SIGN_OUT_MARK, 'true');
  markChanged();
}
/** The account signs in again in another tab, which calls its sign-out off. */
function signInAgain() {
  localStorage.removeItem(SIGN_OUT_MARK);
  markChanged();
}
/** The device fails to store the next write that it is asked to, and only that. */
function failToStoreOnce() {
  mocks.storing = Promise.reject(new DOMException('Full', 'QuotaExceededError'));
  mocks.storing.catch(() => {});
  mocks.asked.mockClear();
  mocks.asked.mockImplementationOnce(() => {
    queueMicrotask(() => {
      mocks.storing = Promise.resolve();
    });
  });
}
/** Every reading of what the outbox holds fails from now on. */
function unreadable() {
  mocks.reading = Promise.reject(new DOMException('Unreadable', 'UnknownError'));
  mocks.reading.catch(() => {});
}

beforeEach(async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  localStorage.clear();
  mocks.stored.clear();
  mocks.taken.clear();
  mocks.rows = null;
  mocks.destroyed = [];
  mocks.offset = '10_0';
  mocks.looking = Promise.resolve();
  mocks.loading = Promise.resolve();
  mocks.silence = new Promise(() => {});
  mocks.asked.mockReset();
  mocks.storing = Promise.resolve();
  mocks.reading = Promise.resolve();
  mocks.readingTaken = Promise.resolve();
  mocks.read.mockReset();
  mocks.follows = false;
  mocks.durable = true;
  mocks.deleted = false;
  mocks.toast.mockReset();
  mocks.send.mockReset().mockResolvedValue(done);
  await load();
});
afterEach(() => {
  vi.restoreAllMocks();
});
// Not after each: what a page still does as its test ends would set a timer that no load clears.
afterAll(() => {
  vi.useRealTimers();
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
      () => new errors.ApiError(500, '{"error":"x"}', true),
      { offline: true },
    ],
    ['too many requests', () => new errors.ApiError(429, '{"error":"x"}', true), { offline: true }],
    [
      'an answer cut off halfway',
      () => new SyntaxError('Unexpected end of JSON input'),
      { offline: true },
    ],
    // `compatibleFetch` says so.
    ['an ended session', () => new errors.ApiError(401, '{"error":"x"}', true), {}],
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

describe('a change that something in front of the server refuses', () => {
  const label = 'Tag “Kitchen”';
  const answer = (code: number) => new errors.ApiError(code, 'Bad Request 400 422');
  const blocked = () => status.getSyncStatus().blocked;
  /** Whether the server answers the check, as opposed to a proxy in its place. */
  let isThere = () => true;
  beforeEach(() => {
    isThere = () => true;
    vi.stubGlobal('fetch', async () =>
      isThere()
        ? new Response(JSON.stringify({ min: 1, max: 99 }))
        : new Response('<h1>404</h1>', { status: 404 }),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    400, 403, 404, 413, 422,
    // What a gateway says went well, in words of its own.
    200,
  ])('is kept, and sent before the next (%i)', async (code) => {
    mocks.send.mockRejectedValue(answer(code));
    const kitchen = create('1', 'Kitchen');
    const { id } = kitchen;
    ignore(kitchen);
    ignore(create('2', 'Garden'));
    await vi.waitFor(() => expect(blocked()).toEqual({ id, label }));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(names()).toEqual(['Kitchen', 'Garden']);
    expect(new Set(sent())).toEqual(new Set(['create Kitchen']));
    expect(status.getSyncStatus()).toMatchObject({ pending: 2, offline: false });
    expect(mocks.stored.size).toBe(2);

    await load();
    expect(names()).toEqual(['Kitchen', 'Garden']);
    await vi.waitFor(() => expect(blocked()).toEqual({ id, label }));
    mocks.send.mockReset().mockResolvedValue(done);
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(sent()).toEqual(['create Kitchen', 'create Garden']));
    await vi.waitFor(() => expect(mocks.stored.size).toBe(0));
    expect(status.getSyncStatus()).toMatchObject({ pending: 0, blocked: null, offline: false });
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  describe('is not blocked while the server is away', () => {
    /** All that has been said to be blocked since. */
    function watchBlocked() {
      const said: string[] = [];
      status.subscribeToSyncStatus(() => {
        const now = blocked();
        if (now) said.push(now.label);
      });
      return said;
    }

    it.each([404, 200])('but offline, and goes once it is back (%i)', async (code) => {
      isThere = () => false;
      const said = watchBlocked();
      mocks.send.mockRejectedValue(answer(code));
      ignore(create('1', 'Kitchen'));
      ignore(create('2', 'Garden'));
      await vi.waitFor(() =>
        expect(status.getSyncStatus()).toMatchObject({ pending: 2, offline: true }),
      );
      await vi.advanceTimersByTimeAsync(60_000);
      expect(said).toEqual([]);
      expect(names()).toEqual(['Kitchen', 'Garden']);
      expect(mocks.stored.size).toBe(2);
      expect(mocks.toast).not.toHaveBeenCalled();

      isThere = () => true;
      mocks.send.mockReset().mockResolvedValue(done);
      // As a table does that tries again.
      await compatibility.checkCompatibility(true);
      await vi.waitFor(() => expect(mocks.stored.size).toBe(0));
      expect(sent()).toEqual(['create Kitchen', 'create Garden']);
      expect(status.getSyncStatus()).toMatchObject({ pending: 0, offline: false, blocked: null });
      expect(said).toEqual([]);
    });

    it('and says nothing before it knows', async () => {
      let answerCheck = (_: Response) => {};
      vi.stubGlobal(
        'fetch',
        () =>
          new Promise((resolve) => {
            answerCheck = resolve;
          }),
      );
      mocks.send.mockRejectedValue(answer(403));
      const { id } = create('1', 'Kitchen');
      await vi.waitFor(() => expect(sent()).toHaveLength(1));
      await vi.advanceTimersByTimeAsync(5000);
      expect(status.getSyncStatus()).toMatchObject({ pending: 1, blocked: null });
      answerCheck(new Response(JSON.stringify({ min: 1, max: 99 })));
      await vi.waitFor(() => expect(blocked()).toEqual({ id, label }));
    });

    it('and goes at once if the connection or the app comes back while it asks', async () => {
      let answerCheck = () => {};
      await compatibility.checkCompatibility(true);
      mocks.send.mockImplementationOnce(async () => {
        compatibility.sendChange('https://bounce.example/api/tags').catch(() => {});
        // It has left by then.
        await vi.advanceTimersByTimeAsync(1);
        throw answer(403);
      });
      vi.stubGlobal(
        'fetch',
        () =>
          new Promise((resolve) => {
            answerCheck = () => resolve(new Response(JSON.stringify({ min: 1, max: 99 })));
          }),
      );
      ignore(create('1', 'Kitchen'));
      await vi.waitFor(() => expect(sent()).toHaveLength(1));
      await vi.advanceTimersByTimeAsync(100);
      window.dispatchEvent(new Event('online'));
      await vi.advanceTimersByTimeAsync(100);
      expect(sent()).toHaveLength(1);
      answerCheck();
      serverIsThere();
      await vi.advanceTimersByTimeAsync(100);
      expect(sent()).toEqual(['create Kitchen', 'create Kitchen']);
      await vi.waitFor(() => expect(mocks.stored.size).toBe(0));
      expect(blocked()).toBeNull();
    });

    it('and goes at once if it came back in between', async () => {
      // Away as another request asks, and back for the check after the refusal.
      isThere = () => false;
      await compatibility.checkCompatibility(true).catch(() => {});
      mocks.send.mockImplementationOnce(async () => {
        compatibility.sendChange('https://bounce.example/api/tags').catch(() => {});
        isThere = () => true;
        throw answer(404);
      });
      ignore(create('1', 'Kitchen'));
      await vi.waitFor(() => expect(sent()).toEqual(['create Kitchen', 'create Kitchen']));
      await vi.waitFor(() => expect(mocks.stored.size).toBe(0));
      expect(blocked()).toBeNull();
    });

    it('any more, once it goes away', async () => {
      mocks.send.mockRejectedValue(answer(403));
      ignore(create('1', 'Kitchen'));
      await vi.waitFor(() => expect(blocked()).not.toBeNull());
      isThere = () => false;
      window.dispatchEvent(new Event('online'));
      await vi.waitFor(() =>
        expect(status.getSyncStatus()).toMatchObject({ blocked: null, offline: true }),
      );
    });

    it('which a tab without the outbox reports as any change that it cannot send', async () => {
      mocks.follows = true;
      await load();
      isThere = () => false;
      mocks.send.mockRejectedValue(answer(404));
      await expect(create('2', 'Garden').isPersisted.promise).rejects.toThrow();
      expect(mocks.toast).toHaveBeenCalledExactlyOnceWith('A change could not be saved', {
        description: expect.stringContaining('open in another tab'),
      });
    });
  });

  it('is blocked at once over an answer with the server’s mark, which needs no check', async () => {
    const fetcher = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    vi.stubGlobal('fetch', fetcher);
    mocks.send.mockRejectedValue(new errors.ApiError(404, 'Not Found', false, true));
    const { id } = create('1', 'Kitchen');
    await vi.waitFor(() => expect(blocked()).toEqual({ id, label }));
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('waits for an update over the check after it, if the server no longer speaks to this app', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ min: 98, max: 99 })));
    mocks.send.mockRejectedValue(answer(404));
    ignore(create('1', 'Kitchen'));
    await vi.waitFor(() => expect(status.getSyncStatus().incompatibility).toBe('client-too-old'));
    expect(blocked()).toBeNull();
    expect(mocks.stored.size).toBe(1);
  });

  it('is discarded also when it is no longer said to be blocked by then', async () => {
    mocks.send.mockRejectedValue(answer(403));
    const kitchen = create('1', 'Kitchen');
    ignore(kitchen);
    await vi.waitFor(() => expect(blocked()).not.toBeNull());
    isThere = () => false;
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(blocked()).toBeNull());
    await collections.discardBlockedWrite(kitchen.id);
    expect(names()).toEqual([]);
    expect(mocks.stored.size).toBe(0);
    expect(status.getSyncStatus().pending).toBe(0);
  });

  it('is offline rather than blocked once the connection is gone', async () => {
    mocks.send.mockRejectedValueOnce(answer(403));
    mocks.send.mockRejectedValue(new TypeError('Failed to fetch'));
    ignore(create('1', 'Kitchen'));
    await vi.waitFor(() => expect(blocked()).not.toBeNull());
    await vi.advanceTimersByTimeAsync(5000);
    await vi.waitFor(() =>
      expect(status.getSyncStatus()).toMatchObject({ blocked: null, offline: true }),
    );
  });

  it.each(['waiting', 'being sent'])(
    'can be discarded, which sends the next (while it is %s)',
    async (when) => {
      mocks.send.mockRejectedValue(answer(403));
      const kitchen = create('1', 'Kitchen');
      ignore(kitchen);
      ignore(create('2', 'Garden'));
      await vi.waitFor(() => expect(blocked()).not.toBeNull());
      let refuse = () => {};
      if (when === 'being sent') {
        mocks.send.mockReturnValueOnce(
          new Promise((_, reject) => {
            refuse = () => reject(answer(403));
          }),
        );
        const tries = sent().length;
        window.dispatchEvent(new Event('online'));
        await vi.waitFor(() => expect(sent()).toHaveLength(tries + 1));
      }
      mocks.send.mockClear().mockImplementation(async () => done);
      const discarding = collections.discardBlockedWrite(kitchen.id);
      refuse();
      await discarding;
      await vi.waitFor(() => expect(mocks.stored.size).toBe(0));
      expect(sent()).toEqual(['create Garden']);
      expect(names()).not.toContain('Kitchen');
      expect(status.getSyncStatus()).toMatchObject({ pending: 0, blocked: null });
      expect(mocks.toast).not.toHaveBeenCalled();
    },
  );

  it('can be discarded also when the device cannot store that the try under way failed', async () => {
    mocks.send.mockRejectedValueOnce(answer(403));
    const kitchen = create('1', 'Kitchen');
    ignore(kitchen);
    ignore(create('2', 'Garden'));
    await vi.waitFor(() => expect(blocked()).not.toBeNull());
    let refuse = () => {};
    mocks.send.mockClear().mockReturnValueOnce(
      new Promise((_, reject) => {
        refuse = () => reject(answer(403));
      }),
    );
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(sent()).toEqual(['create Kitchen']));
    const discarding = collections.discardBlockedWrite(kitchen.id);
    failToStoreOnce();
    refuse();
    await discarding;
    expect(mocks.asked).toHaveBeenCalled();
    expect(sent()).toEqual(['create Kitchen', 'create Garden']);
    await vi.waitFor(() => expect(mocks.stored.size).toBe(0));
  });

  /** The device takes nothing out of the outbox until the returned function is called. */
  function keepStored() {
    const removing = vi.spyOn(mocks.stored, 'delete').mockImplementation(() => {
      throw new DOMException('Lost', 'UnknownError');
    });
    return () => removing.mockRestore();
  }

  it.each(['has a connection', 'is offline'])(
    'stays blocked, not discarded, when a device that %s cannot take it out of the outbox',
    async (connection) => {
      mocks.send.mockRejectedValue(answer(403));
      const kitchen = create('1', 'Kitchen');
      ignore(kitchen);
      ignore(create('2', 'Garden'));
      await vi.waitFor(() => expect(blocked()).not.toBeNull());
      if (connection === 'is offline') vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      const works = keepStored();
      await expect(collections.discardBlockedWrite(kitchen.id)).rejects.toThrow('Lost');
      expect(blocked()).toEqual({ id: kitchen.id, label });
      expect(names()).toEqual(['Kitchen', 'Garden']);
      expect(status.getSyncStatus().pending).toBe(2);
      works();
      // Nothing takes it out later either: its user was told that it stays.
      await vi.advanceTimersByTimeAsync(120_000);
      expect(new Set(sent())).toEqual(new Set(['create Kitchen']));
      expect(mocks.stored.size).toBe(2);

      await collections.discardBlockedWrite(kitchen.id);
      // At once, also without a connection.
      expect(blocked()?.id).not.toBe(kitchen.id);
      expect(names()).not.toContain('Kitchen');
      expect([...mocks.stored.keys()]).not.toContain(`tx:${kitchen.id}`);
      // Also for the next page, though this one closes at once.
      mocks.send.mockReset().mockResolvedValue(done);
      vi.restoreAllMocks();
      await load();
      await vi.waitFor(() => expect(mocks.stored.size).toBe(0));
      expect(sent()).toEqual(['create Garden']);
      expect(names()).not.toContain('Kitchen');
    },
  );

  it('is not discarded ahead of an older change that is done and still stored', async () => {
    mocks.send.mockRejectedValue(answer(403)).mockResolvedValueOnce(done);
    const works = keepStored();
    ignore(create('1', 'Attic'));
    const kitchen = create('2', 'Kitchen');
    ignore(kitchen);
    await vi.waitFor(() => expect(blocked()).toEqual({ id: kitchen.id, label }));
    // Only the older one is kept from leaving.
    works();
    const remove = mocks.stored.delete.bind(mocks.stored);
    const removing = vi.spyOn(mocks.stored, 'delete').mockImplementation((key) => {
      if (key !== `tx:${kitchen.id}`) throw new DOMException('Lost', 'UnknownError');
      return remove(key);
    });
    await expect(collections.discardBlockedWrite(kitchen.id)).rejects.toThrow('older');
    expect(blocked()).not.toBeNull();
    expect(mocks.stored.size).toBe(2);
    removing.mockRestore();
    await collections.discardBlockedWrite(kitchen.id);
    await vi.waitFor(() => expect(mocks.stored.size).toBe(0));
    expect(names()).not.toContain('Kitchen');
  });

  it('stays when the try under way gets it through, also if the outbox cannot change', async () => {
    mocks.send.mockRejectedValueOnce(answer(403));
    const kitchen = create('1', 'Kitchen');
    ignore(kitchen);
    await vi.waitFor(() => expect(blocked()).not.toBeNull());
    let accept = () => {};
    mocks.send.mockReturnValueOnce(
      new Promise((resolve) => {
        accept = () => resolve(done);
      }),
    );
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(sent()).toHaveLength(2));
    const discarding = collections.discardBlockedWrite(kitchen.id);
    const works = keepStored();
    accept();
    await discarding;
    expect(status.getSyncStatus()).toMatchObject({ pending: 0, blocked: null });
    works();
    await vi.advanceTimersByTimeAsync(2000);
    expect(mocks.stored.size).toBe(0);
    expect(sent()).toEqual(['create Kitchen', 'create Kitchen']);
  });

  it('is not discarded once it got through', async () => {
    mocks.send.mockRejectedValueOnce(answer(403));
    const { id } = create('1', 'Kitchen');
    await vi.waitFor(() => expect(blocked()).not.toBeNull());
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(status.getSyncStatus().pending).toBe(0));
    await collections.discardBlockedWrite(id);
    expect(sent()).toEqual(['create Kitchen', 'create Kitchen']);
  });

  it('is undone and reported in a tab without the outbox, which does not try again', async () => {
    mocks.follows = true;
    await load();
    mocks.send.mockRejectedValue(answer(403));
    await expect(create('2', 'Garden').isPersisted.promise).rejects.toThrow();
    expect(names()).toEqual([]);
    expect(blocked()).toBeNull();
    expect(mocks.toast).toHaveBeenCalledExactlyOnceWith('A change could not be saved', {
      description: 'Something between this device and your server refused it.',
    });
  });
});

it('replays both legacy categories when the first one already claimed their color', async () => {
  mocks.send.mockRejectedValue(new TypeError('Offline'));
  for (const [id, name] of [
    ['1', 'Kitchen'],
    ['2', 'Garden'],
  ] as const) {
    ignore(
      collections.write(() =>
        collections.tagsCollection.insert({ ...sampleTag(id, name), color: 'blue' }),
      ),
    );
  }
  await vi.waitFor(() => expect(mocks.stored.size).toBe(2));
  for (const [key, current] of mocks.stored) {
    const legacy = current
      .replaceAll('"tags"', '"categories"')
      .replaceAll('KEY::tags/', 'KEY::categories/');
    mocks.stored.set(key, migrateTagWrites(legacy));
  }

  let claimed = false;
  mocks.send
    .mockReset()
    .mockImplementation(async (_what: string, tag: { color: string | null }) => {
      if (tag.color && claimed)
        throw new errors.ApiError(409, JSON.stringify({ error: TAG_COLOR_CONFLICT }), true);
      if (tag.color) claimed = true;
      return done;
    });
  await load();
  await vi.waitFor(() => expect(mocks.stored.size).toBe(0));
  expect(mocks.send.mock.calls.map(([what, body]) => [what, body.color])).toEqual([
    ['create Kitchen', 'blue'],
    ['create Garden', 'blue'],
    ['create Garden', null],
  ]);
  expect(mocks.toast).not.toHaveBeenCalled();
});

describe('what it drops', () => {
  it.each([
    [400, 'The server turned it down.'],
    [403, 'The server turned it down.'],
    [404, 'It was deleted on another device.'],
    [409, 'The server turned it down.'],
  ])('reports a %s, undoes that change and sends the rest', async (code, reason) => {
    mocks.send.mockImplementation(async (what: string) => {
      if (what === 'create Kitchen') throw new errors.ApiError(code, '{"error":"x"}', true);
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
    const id = sampleTag('1', '').id;
    ignore(create('1', 'Kitchen'));
    ignore(
      collections.write(() =>
        collections.tagsCollection.update(id, (draft) => {
          draft.name = 'Bathroom';
        }),
      ),
    );
    ignore(collections.write(() => collections.tagsCollection.delete(id)));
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

describe('taking the outbox over from a tab that closed', () => {
  /** Opens a second tab while the first has a write it could not send. */
  async function follow() {
    mocks.send.mockRejectedValue(new TypeError('Failed to fetch'));
    ignore(create('1', 'Kitchen'));
    await vi.waitFor(() => expect(mocks.stored.size).toBe(1));
    mocks.follows = true;
    await load();
    mocks.send.mockReset().mockResolvedValue(done);
    expect(status.getSyncStatus().sharedTab).toBe(true);
  }

  /** The first tab closes, and is not back in the time a reload takes. */
  async function takeOver() {
    mocks.handOver();
    await vi.advanceTimersByTimeAsync(RELOAD_MS);
    await vi.waitFor(() => expect(status.getSyncStatus().sharedTab).toBe(false));
  }

  it('sends what that tab left before anything new', async () => {
    await follow();
    let finish = () => {};
    mocks.reading = new Promise<void>((resolve) => {
      finish = resolve;
    });
    // As if made before the clock of the other tab was put right.
    vi.setSystemTime(Date.now() - 24 * 3_600_000);
    await takeOver();
    ignore(create('2', 'Garden'));
    await vi.advanceTimersByTimeAsync(1000);
    expect(sent()).toEqual([]);
    expect(names()).toEqual(['Garden']);
    mocks.send.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    finish();
    await vi.waitFor(() => expect(mocks.stored.size).toBe(2));
    await vi.advanceTimersByTimeAsync(10_000);
    await vi.waitFor(() =>
      expect(sent()).toEqual(['create Kitchen', 'create Kitchen', 'create Garden']),
    );
    await vi.waitFor(() => expect(mocks.stored.size).toBe(0));
    await vi.waitFor(() => expect(status.getSyncStatus().pending).toBe(0));
  });

  it('sends nothing that tab left while the account is signing out', async () => {
    await follow();
    signOut();
    await takeOver();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent()).toEqual([]);
    expect(names()).toEqual(['Kitchen']);
    signInAgain();
    await vi.advanceTimersByTimeAsync(100);
    expect(sent()).toEqual(['create Kitchen']);
    await vi.waitFor(() => expect(mocks.stored.size).toBe(0));
  });

  /** The first tab closes. A page that only reloads would still have time to come back. */
  async function close() {
    mocks.handOver();
    await vi.advanceTimersByTimeAsync(RELOAD_MS / 10);
    expect(status.getSyncStatus().sharedTab).toBe(true);
  }

  it('does so at once for a new write, which goes after what that tab left', async () => {
    await follow();
    await close();
    ignore(create('2', 'Garden'));
    ignore(create('3', 'Attic'));
    await vi.waitFor(() =>
      expect(sent()).toEqual(['create Kitchen', 'create Garden', 'create Attic']),
    );
    expect(status.getSyncStatus().sharedTab).toBe(false);
    await vi.waitFor(() => expect(mocks.stored.size).toBe(0));
    await vi.waitFor(() => expect(status.getSyncStatus().pending).toBe(0));
  });

  it('does so at once for a write made offline, which is kept', async () => {
    await follow();
    mocks.send.mockRejectedValue(new TypeError('Failed to fetch'));
    await close();
    ignore(create('2', 'Garden'));
    await vi.waitFor(() => expect(mocks.stored.size).toBe(2));
    expect(names()).toEqual(['Kitchen', 'Garden']);
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it('shows a new write over an older one of the same row', async () => {
    await follow();
    mocks.send.mockRejectedValue(new TypeError('Failed to fetch'));
    await close();
    ignore(create('1', 'Larder'));
    await vi.waitFor(() => expect(mocks.stored.size).toBe(2));
    expect(names()).toEqual(['Larder']);
  });

  it('sends a new write straight away when that tab was back first', async () => {
    await follow();
    await close();
    mocks.follows = true;
    await create('2', 'Garden').isPersisted.promise;
    expect(sent()).toEqual(['create Garden']);
    expect(mocks.stored.size).toBe(1);
    expect(status.getSyncStatus()).toMatchObject({ sharedTab: true, pending: 0 });
  });

  it('undoes and reports a new write it cannot send when that tab was back first', async () => {
    await follow();
    mocks.send.mockRejectedValue(new TypeError('Failed to fetch'));
    await close();
    mocks.follows = true;
    await expect(create('2', 'Garden').isPersisted.promise).rejects.toThrow('Server unreachable');
    expect(names()).toEqual([]);
    expect(mocks.stored.size).toBe(1);
    expect(mocks.toast).toHaveBeenCalledExactlyOnceWith('A change could not be saved', {
      description: 'Bounce is open in another tab, and only that tab can save changes offline.',
    });
  });

  describe('while a write is sent without it', () => {
    const otherTab = 'Bounce is open in another tab, and only that tab can save changes offline.';

    /** Makes a write whose answer never comes, until the returned function loses the connection. */
    async function sendDirectly() {
      let lose = () => {};
      mocks.send.mockReturnValueOnce(
        new Promise((_, reject) => {
          lose = () => reject(new TypeError('Failed to fetch'));
        }),
      );
      const { promise } = create('2', 'Garden').isPersisted;
      promise.catch(() => {});
      await vi.waitFor(() => expect(sent()).toEqual(['create Garden']));
      return async () => {
        lose();
        await expect(promise).rejects.toThrow('Server unreachable');
      };
    }

    it('says why that one could not be saved', async () => {
      await follow();
      const lose = await sendDirectly();
      await takeOver();
      await lose();
      expect(names()).not.toContain('Garden');
      expect(mocks.toast).toHaveBeenCalledExactlyOnceWith('A change could not be saved', {
        description: otherTab,
      });
    });

    it('says so too of one made before that tab was back', async () => {
      await follow();
      await close();
      mocks.follows = true;
      const lose = await sendDirectly();
      await takeOver();
      await lose();
      expect(names()).not.toContain('Garden');
      expect(mocks.toast).toHaveBeenCalledExactlyOnceWith('A change could not be saved', {
        description: otherTab,
      });
    });
  });

  it('sends nothing ahead of what it could not read', async () => {
    await follow();
    unreadable();
    await takeOver();
    await expect(create('2', 'Garden').isPersisted.promise).rejects.toThrow('Unreadable');
    expect(names()).toEqual([]);
    expect(sent()).toEqual([]);
    expect(mocks.stored.size).toBe(1);
    expect(mocks.toast).toHaveBeenCalledExactlyOnceWith('A change could not be saved', {
      description: 'It could not be stored on this device.',
    });
  });

  it('reads it again for the next writes, once for them all, and sends them after it', async () => {
    await follow();
    unreadable();
    await takeOver();
    mocks.reading = Promise.resolve();
    mocks.read.mockClear();
    ignore(create('2', 'Garden'));
    ignore(create('3', 'Attic'));
    await vi.waitFor(() =>
      expect(sent()).toEqual(['create Kitchen', 'create Garden', 'create Attic']),
    );
    expect(mocks.read).toHaveBeenCalledOnce();
    expect(mocks.toast).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(mocks.stored.size).toBe(0));
    await vi.waitFor(() => expect(status.getSyncStatus().pending).toBe(0));
  });
});

it('opens although it cannot read the outbox, and reads it again for the next write', async () => {
  mocks.send.mockRejectedValue(new TypeError('Failed to fetch'));
  ignore(create('1', 'Kitchen'));
  await vi.waitFor(() => expect(mocks.stored.size).toBe(1));
  unreadable();
  await load();
  mocks.send.mockReset().mockResolvedValue(done);
  await expect(create('2', 'Garden').isPersisted.promise).rejects.toThrow('Unreadable');
  expect(sent()).toEqual([]);

  mocks.reading = Promise.resolve();
  ignore(create('3', 'Attic'));
  await vi.waitFor(() => expect(sent()).toEqual(['create Kitchen', 'create Attic']));
  await vi.waitFor(() => expect(mocks.stored.size).toBe(0));
});

it('has waiting streams try again when the device has a connection, however it hears of it', async () => {
  const { retryingShape } = await import('./shapeRetry');
  vi.spyOn(Math, 'random').mockReturnValue(1);
  const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch'));
  const controller = new AbortController();
  const stopped = expect(
    retryingShape(fetcher)('https://bounce.example/api/shapes/tags', { signal: controller.signal }),
  ).rejects.toMatchObject({ name: 'AbortError' });
  await vi.advanceTimersByTimeAsync(8000);
  fetcher.mockClear();
  window.dispatchEvent(new Event('online'));
  await vi.advanceTimersByTimeAsync(10);
  expect(fetcher).toHaveBeenCalledTimes(1);
  controller.abort();
  await stopped;
});

describe('a server that comes back while the device keeps its connection', () => {
  const lost = () => Promise.reject(new TypeError('Failed to fetch'));
  const range = { min: API_PROTOCOL_VERSION, max: API_PROTOCOL_VERSION };
  const check = () => compatibility.checkCompatibility(true).catch(() => {});
  /** Sends a change as the app does, after the check. */
  const request = () =>
    compatibility.sendChange('https://bounce.example/api/home', { method: 'PATCH' });
  /** Has a table ask once, without the tries that follow. */
  const ask = (table: string) =>
    compatibility
      .compatibleShapeFetch(`https://bounce.example/api/shapes/${table}`)
      .catch(() => {});
  /** What gets no answer, by the last part of its path. */
  const failing = new Set<string>();

  beforeEach(() => {
    failing.clear();
    vi.stubGlobal('fetch', async (url: string) => {
      const name = url.split('/').at(-1) ?? '';
      if (failing.has(name)) return lost();
      return name === 'compatibility'
        ? new Response(JSON.stringify(range))
        : new Response('[]', { headers: { 'electric-handle': 'log' } });
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  /** Two changes that wait for about a minute, since the first has failed so often. */
  async function waitLong(failure: () => Promise<never> = lost) {
    mocks.send.mockImplementation(failure);
    ignore(create('1', 'Kitchen'));
    ignore(create('2', 'Garden'));
    await vi.waitFor(() => expect(mocks.stored.size).toBe(2));
    await vi.advanceTimersByTimeAsync(90_000);
    // Right after a try, so that the next is far off.
    const tries = sent().length;
    while (sent().length === tries) await vi.advanceTimersByTimeAsync(1000);
    mocks.send.mockClear();
  }

  it('gets the waiting changes at once, in order, and none before', async () => {
    failing.add('compatibility');
    await waitLong();
    for (let second = 0; second < 30; second += 1) {
      await check();
      await vi.advanceTimersByTimeAsync(1000);
    }
    expect(sent()).toEqual([]);

    mocks.send.mockReset().mockResolvedValue(done);
    failing.clear();
    await check();
    await vi.advanceTimersByTimeAsync(100);
    expect(sent()).toEqual(['create Kitchen', 'create Garden']);
    await vi.waitFor(() => expect(mocks.stored.size).toBe(0));
    expect(status.getSyncStatus()).toMatchObject({ pending: 0, offline: false });
  });

  it('is not taken for a connection: the device is offline until a change gets through', async () => {
    failing.add('tags');
    await waitLong();
    await ask('tags');
    const { retryingShape } = await import('./shapeRetry');
    vi.spyOn(Math, 'random').mockReturnValue(1);
    const waiting = vi.fn<typeof fetch>().mockImplementation(lost);
    const controller = new AbortController();
    const stopped = retryingShape(waiting)('https://bounce.example/api/shapes/homes', {
      signal: controller.signal,
    }).catch(() => {});
    await vi.advanceTimersByTimeAsync(8000);
    waiting.mockClear();

    let answer = (_: TxidResponse) => {};
    mocks.send.mockReset().mockResolvedValue(done);
    mocks.send.mockReturnValueOnce(
      new Promise<TxidResponse>((resolve) => {
        answer = resolve;
      }),
    );
    failing.clear();
    await ask('tags');
    await vi.advanceTimersByTimeAsync(100);
    expect(sent()).toEqual(['create Kitchen']);
    expect(status.getSyncStatus()).toMatchObject({ pending: 2, offline: true });
    // A table that gets through must not hurry one that keeps failing.
    expect(waiting).not.toHaveBeenCalled();
    answer(done);
    await vi.waitFor(() =>
      expect(status.getSyncStatus()).toMatchObject({ pending: 0, offline: false }),
    );
    controller.abort();
    await stopped;
  });

  /** A try that is on its way as the server goes away once more. Returns what makes it fail. */
  async function hangTry() {
    failing.add('compatibility');
    await waitLong();
    await check();
    let hang = () => {};
    const answering = fetch;
    vi.stubGlobal('fetch', (url: string) =>
      url.endsWith('/home')
        ? new Promise((_, reject) => {
            hang = () => reject(new DOMException('Timed out', 'TimeoutError'));
          })
        : answering(url),
    );
    mocks.send.mockReset().mockResolvedValue(done).mockImplementationOnce(request);
    failing.clear();
    await check();
    await vi.advanceTimersByTimeAsync(100);
    expect(sent()).toEqual(['create Kitchen']);
    failing.add('compatibility');
    await check();
    // A return sooner than this after the last one waits.
    await vi.advanceTimersByTimeAsync(30_000);
    failing.clear();
    return () => hang();
  }

  it('tries once more when it comes back during a try that then fails', async () => {
    const hang = await hangTry();
    await check();
    hang();
    await vi.advanceTimersByTimeAsync(100);
    expect(sent()).toEqual(['create Kitchen', 'create Kitchen', 'create Garden']);
  });

  it('tries once more also when the device cannot store that the try failed', async () => {
    const hang = await hangTry();
    await check();
    failToStoreOnce();
    hang();
    await vi.advanceTimersByTimeAsync(100);
    expect(mocks.asked).toHaveBeenCalled();
    expect(sent()).toEqual(['create Kitchen', 'create Kitchen', 'create Garden']);
  });

  it('gets the next change once when the try under way got through, also if that fails', async () => {
    failing.add('compatibility');
    await waitLong();
    await check();
    failing.clear();
    let answer = () => {};
    const answering = fetch;
    vi.stubGlobal('fetch', (url: string) =>
      url.endsWith('/home')
        ? new Promise((resolve) => {
            answer = () => resolve(new Response('{}'));
          })
        : answering(url),
    );
    mocks.send
      .mockReset()
      .mockImplementation(lost)
      .mockImplementationOnce(async () => {
        await request();
        return done;
      });
    await check();
    await vi.advanceTimersByTimeAsync(100);
    failing.add('compatibility');
    await check();
    await vi.advanceTimersByTimeAsync(30_000);
    failing.clear();
    await check();
    answer();
    await vi.advanceTimersByTimeAsync(500);
    expect(sent()).toEqual(['create Kitchen', 'create Garden']);
  });

  it('gets no second try of a change over another request, such as an admin’s', async () => {
    await waitLong();
    failing.add('tags');
    await ask('tags');
    failing.clear();
    // The try has sent nothing yet when the server is back.
    let lose = () => {};
    mocks.send.mockReset().mockImplementation(lost);
    mocks.send.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          lose = () => reject(new TypeError('Failed to fetch'));
        }),
    );
    while (sent().length === 0) await vi.advanceTimersByTimeAsync(1000);
    const answering = fetch;
    vi.stubGlobal('fetch', (url: string) =>
      url.includes('/admin/') ? new Promise(() => {}) : answering(url),
    );
    void compatibility.compatibleFetch('https://bounce.example/api/admin/users', {
      method: 'POST',
    });
    await vi.advanceTimersByTimeAsync(10);
    await ask('tags');
    lose();
    await vi.advanceTimersByTimeAsync(500);
    expect(sent()).toEqual(['create Kitchen']);
  });

  it.each(['tags', 'compatibility'])(
    'gets the waiting changes at once although %s had failed and returned before them',
    async (name) => {
      const answered = () => (name === 'compatibility' ? check() : ask(name));
      failing.add(name);
      await answered();
      failing.delete(name);
      await answered();
      mocks.send.mockImplementation(lost);
      failing.add(name);
      ignore(create('1', 'Kitchen'));
      // After tries at 0, 1, 3 and 7 seconds or a little later, the next is at 15.
      await vi.advanceTimersByTimeAsync(11_000);
      await answered();
      mocks.send.mockReset().mockResolvedValue(done);
      failing.delete(name);
      await answered();
      await vi.advanceTimersByTimeAsync(100);
      expect(sent()).toEqual(['create Kitchen']);
    },
  );

  it.each(['tags', 'compatibility'])(
    'gets a change at once although %s returned just before, once what waited then got through',
    async (name) => {
      const answered = () => (name === 'compatibility' ? check() : ask(name));
      for (const [id, change] of [
        ['1', 'Kitchen'],
        ['2', 'Garden'],
      ] as const) {
        mocks.send.mockReset().mockImplementation(lost);
        failing.add(name);
        ignore(create(id, change));
        // After tries at 0, 1, 3 and 7 seconds or a little later, the next is at 15.
        await vi.advanceTimersByTimeAsync(11_000);
        await answered();
        mocks.send.mockReset().mockResolvedValue(done);
        failing.delete(name);
        await answered();
        await vi.advanceTimersByTimeAsync(100);
        expect(sent()).toEqual([`create ${change}`]);
      }
    },
  );

  /** The server goes away and comes back, as the check or a table tells. */
  async function comeBack(name = 'compatibility') {
    const answered = () => (name === 'compatibility' ? check() : ask(name));
    failing.add(name);
    await answered();
    failing.delete(name);
    await answered();
    await vi.advanceTimersByTimeAsync(100);
  }

  it.each(['tags', 'compatibility'])(
    'gets a change at once, though a return by %s was held back when those before it got through',
    async (name) => {
      vi.spyOn(Math, 'random').mockReturnValue(0);
      await waitLong();
      await comeBack(name);
      // Too soon after the last, so it is to be told of 30 seconds after that.
      await comeBack(name);
      expect(sent()).toEqual(['create Kitchen']);
      mocks.send.mockReset().mockResolvedValue(done);
      window.dispatchEvent(new Event('online'));
      await vi.waitFor(() => expect(mocks.stored.size).toBe(0));
      expect(sent()).toEqual(['create Kitchen', 'create Garden']);

      // The server answers, but fails on the next change for longer than that.
      mocks.send.mockReset().mockImplementation(lost);
      ignore(create('3', 'Attic'));
      await vi.advanceTimersByTimeAsync(32_000);
      await ask('tags');
      await vi.advanceTimersByTimeAsync(100);
      mocks.send.mockReset().mockResolvedValue(done);
      await comeBack(name);
      expect(sent()).toEqual(['create Attic']);
    },
  );

  it('gets a change at once although it returned while one was made that could not be stored', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    let refuse = () => {};
    mocks.storing = new Promise((_, reject) => {
      refuse = () => reject(new DOMException('Full', 'QuotaExceededError'));
    });
    mocks.storing.catch(() => {});
    const unstored = expect(create('1', 'Kitchen').isPersisted.promise).rejects.toThrow();
    await comeBack();
    refuse();
    await unstored;
    mocks.storing = Promise.resolve();
    mocks.send.mockReset().mockImplementation(lost);
    ignore(create('2', 'Garden'));
    await vi.advanceTimersByTimeAsync(11_000);
    mocks.send.mockReset().mockResolvedValue(done);
    await comeBack();
    expect(sent()).toEqual(['create Garden']);
  });

  it('gets a change at once although it returned while the one before it was to stream', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    mocks.send.mockImplementation(lost).mockResolvedValueOnce({ txid: 7 });
    ignore(create('1', 'Kitchen'));
    ignore(create('2', 'Garden'));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(sent()).toEqual(['create Kitchen']);
    await comeBack();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(new Set(sent())).toEqual(new Set(['create Kitchen', 'create Garden']));
    mocks.send.mockReset().mockResolvedValue(done);
    await comeBack();
    expect(sent()).toEqual(['create Garden']);
  });

  it('gets the next change at once with a return held back, also if the one before stays stored', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    await waitLong();
    await comeBack();
    await comeBack();
    mocks.send.mockReset().mockResolvedValue(done);
    mocks.storing = Promise.reject(new DOMException('Lost', 'UnknownError'));
    mocks.storing.catch(() => {});
    const remove = vi.spyOn(mocks.stored, 'delete').mockImplementation(() => {
      throw new DOMException('Lost', 'UnknownError');
    });
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(1000);
    expect(sent()).toEqual(['create Kitchen', 'create Garden']);
    remove.mockRestore();
    mocks.storing = Promise.resolve();
    // Nor does that return have anything sent again.
    await vi.advanceTimersByTimeAsync(30_000);
    expect(sent()).toEqual(['create Kitchen', 'create Garden']);
  });

  it('gets what waits after a held back return, also if a newer change could not be stored', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    await waitLong();
    await comeBack();
    await comeBack();
    mocks.storing = Promise.reject(new DOMException('Full', 'QuotaExceededError'));
    mocks.storing.catch(() => {});
    await expect(create('3', 'Attic').isPersisted.promise).rejects.toThrow();
    mocks.storing = Promise.resolve();
    expect(status.getSyncStatus().pending).toBe(2);
    expect(sent()).toEqual(['create Kitchen']);
    mocks.send.mockReset().mockResolvedValue(done);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(sent()).toEqual(['create Kitchen', 'create Garden']);
  });

  it.each([
    ['before', () => signOut()],
    [
      'as',
      () =>
        mocks.send.mockImplementationOnce(() => {
          signOut();
          return Promise.reject(new compatibility.ChangeHeldError());
        }),
    ],
  ])(
    'gets a change at once although it returned while that was held for a sign-out, %s its first try',
    async (_, hold) => {
      vi.spyOn(Math, 'random').mockReturnValue(0);
      let answer = (_: TxidResponse) => {};
      mocks.send.mockImplementation(lost).mockReturnValueOnce(
        new Promise<TxidResponse>((resolve) => {
          answer = resolve;
        }),
      );
      ignore(create('1', 'Kitchen'));
      ignore(create('2', 'Garden'));
      await vi.waitFor(() => expect(mocks.stored.size).toBe(2));
      hold();
      answer(done);
      await vi.advanceTimersByTimeAsync(100);
      await comeBack();
      mocks.send.mockClear();
      signInAgain();
      await vi.advanceTimersByTimeAsync(11_000);
      expect(new Set(sent())).toEqual(new Set(['create Garden']));
      mocks.send.mockReset().mockResolvedValue(done);
      await comeBack();
      expect(sent()).toEqual(['create Garden']);
    },
  );

  it('does not hold back what a sign-out did, once that is called off', async () => {
    await waitLong();
    await comeBack();
    await comeBack();
    signOut();
    mocks.send.mockReset().mockResolvedValue(done);
    await vi.advanceTimersByTimeAsync(5000);
    expect(sent()).toEqual([]);
    signInAgain();
    await vi.advanceTimersByTimeAsync(100);
    expect(sent()).toEqual(['create Kitchen', 'create Garden']);
  });

  it('gets no second try of a write whose first change was through before it was back', async () => {
    mocks.send.mockImplementation(lost);
    ignore(
      collections.write(() => {
        collections.tagsCollection.insert(sampleTag('1', 'Kitchen'));
        collections.tagsCollection.insert(sampleTag('2', 'Garden'));
      }),
    );
    await vi.advanceTimersByTimeAsync(20_000);
    mocks.send
      .mockReset()
      .mockImplementation(request)
      .mockImplementationOnce(async () => {
        await request();
        // The server goes away, and is back by the check before the next change, which then fails.
        failing.add('tags').add('compatibility');
        await ask('tags');
        await ask('tags');
        failing.clear();
        failing.add('home');
        return done;
      });
    while (sent().length === 0) await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(5000);
    expect(sent()).toEqual(['create Kitchen', 'create Garden']);
  });

  it.each([
    [403, 'refuses on the way'],
    [500, 'fails on'],
  ])(
    'gets a change that it answers with %s, so %s, a few times a minute at most while it comes and goes',
    async (code) => {
      vi.spyOn(Math, 'random').mockReturnValue(0);
      await waitLong(() => Promise.reject(new errors.ApiError(code, 'No')));
      for (let second = 0; second < 60; second += 1) {
        if (second % 2 === 0) failing.add('compatibility');
        else failing.delete('compatibility');
        await check();
        await vi.advanceTimersByTimeAsync(1000);
      }
      // One of the outbox's own, and one for each half minute.
      expect(sent().length).toBeLessThanOrEqual(3);
      expect(mocks.stored.size).toBe(2);
    },
  );

  it('tries once when it comes back while the outbox waits, also if that fails', async () => {
    failing.add('compatibility');
    await waitLong();
    await check();
    failing.clear();
    await check();
    await vi.advanceTimersByTimeAsync(5000);
    expect(sent()).toEqual(['create Kitchen']);
  });

  it('gets one try of a change whose own check finds it back, also if that fails', async () => {
    failing.add('compatibility');
    await waitLong();
    await check();
    failing.clear();
    failing.add('home');
    mocks.send.mockReset().mockImplementation(request);
    // The outbox's next try is the first to ask.
    while (sent().length === 0) await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(5000);
    expect(sent()).toEqual(['create Kitchen']);
  });

  it.each([500, 408, 429])(
    'gets a change that it answers with %s a few times a minute at most while tables fail',
    async (code) => {
      vi.spyOn(Math, 'random').mockReturnValue(0);
      await waitLong(() => Promise.reject(new errors.ApiError(code, '{"error":"x"}', true)));
      const tables = ['tags', 'homes', 'trackers'];
      for (let second = 0; second < 60; second += 1) {
        for (const [index, table] of tables.entries())
          if ((second + index) % 2 === 0) failing.add(table);
          else failing.delete(table);
        await Promise.all(tables.map(ask));
        await vi.advanceTimersByTimeAsync(1000);
      }
      // One of the outbox's own, and one for each half minute.
      expect(sent().length).toBeLessThanOrEqual(3);
      expect(mocks.stored.size).toBe(2);
    },
  );

  it('gets nothing of an account that is signing out', async () => {
    failing.add('compatibility');
    await waitLong();
    await check();
    localStorage.setItem('bounce-account-removed:user-1', 'true');
    mocks.send.mockReset().mockResolvedValue(done);
    failing.clear();
    await check();
    await vi.advanceTimersByTimeAsync(5000);
    expect(sent()).toEqual([]);
  });

  it('gets no second try of an account that is signing out', async () => {
    const hang = await hangTry();
    localStorage.setItem('bounce-account-removed:user-1', 'true');
    await check();
    hang();
    await vi.advanceTimersByTimeAsync(500);
    expect(sent()).toEqual(['create Kitchen']);
  });

  it('gets no second try that was due already when its account began to sign out', async () => {
    const hang = await hangTry();
    await check();
    signOut();
    hang();
    await vi.advanceTimersByTimeAsync(500);
    expect(sent()).toEqual(['create Kitchen']);
    signInAgain();
    await vi.advanceTimersByTimeAsync(100);
    expect(sent()).toEqual(['create Kitchen', 'create Kitchen', 'create Garden']);
  });

  it.each([
    ['always', () => true],
    ['now and then', (second: number) => second % 2 === 0],
  ])('does not hurry a blocked change while a table fails %s', async (_, fails) => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    mocks.send.mockImplementation(() => Promise.reject(new errors.ApiError(403, 'Forbidden')));
    ignore(create('1', 'Kitchen'));
    await vi.waitFor(() => expect(status.getSyncStatus().blocked).not.toBeNull());
    for (let second = 0; second < 60; second += 1) {
      if (fails(second)) failing.add('homes');
      else failing.delete('homes');
      await Promise.all([ask('tags'), ask('homes')]);
      await vi.advanceTimersByTimeAsync(1000);
    }
    // After 0, 1, 3, 7, 15 and 31 seconds, as the outbox does by itself.
    expect(sent()).toHaveLength(6);
  });

  it('gets nothing from a tab without the outbox', async () => {
    await waitLong();
    mocks.follows = true;
    await load();
    mocks.send.mockReset().mockResolvedValue(done);
    failing.add('compatibility');
    await check();
    failing.clear();
    await check();
    await vi.advanceTimersByTimeAsync(1000);
    expect(sent()).toEqual([]);
    expect(mocks.stored.size).toBe(2);
  });
});

describe('a device that cannot store how a try went', () => {
  afterEach(() => vi.unstubAllGlobals());
  const lost = () => Promise.reject(new TypeError('Failed to fetch'));
  const refusal = () => new errors.ApiError(400, '{"error":"x"}', true);
  const failure = () => new DOMException('Full', 'QuotaExceededError');
  /** The device takes out nothing from now on, and stores nothing either unless `alone`. */
  function fill(alone = false) {
    const removing = [mocks.stored, mocks.taken].map((map) =>
      vi.spyOn(map, 'delete').mockImplementation(() => {
        throw failure();
      }),
    );
    const taking = vi.spyOn(mocks.taken, 'set').mockImplementation(() => {
      throw failure();
    });
    if (!alone) {
      mocks.storing = Promise.reject(failure());
      mocks.storing.catch(() => {});
    }
    return () => {
      for (const spy of [...removing, taking]) spy.mockRestore();
      mocks.storing = Promise.resolve();
    };
  }
  /** Seconds until `count` have been sent, or null if that takes over five minutes. */
  async function secondsUntil(count: number) {
    for (let second = 0; second <= 300; second += 1) {
      if (sent().length >= count) return second;
      await vi.advanceTimersByTimeAsync(1000);
    }
    return null;
  }
  async function queueTwo() {
    ignore(create('1', 'Kitchen'));
    ignore(create('2', 'Garden'));
    await vi.waitFor(() => expect(mocks.stored.size).toBe(2));
  }

  it.each([
    ['unreachable', () => new TypeError('Failed to fetch')],
    ['failing', () => new errors.ApiError(500, 'No')],
    ['behind a proxy that refuses', () => new errors.ApiError(403, 'No')],
  ])('sends a change again after the usual wait, with the server %s', async (_, error) => {
    serverIsThere();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    let refuse = () => {};
    mocks.send.mockReturnValueOnce(
      new Promise((_, reject) => {
        refuse = () => reject(error());
      }),
    );
    await queueTwo();
    const empty = fill();
    refuse();
    await vi.advanceTimersByTimeAsync(100);
    empty();
    expect(await secondsUntil(3)).toBe(1);
    expect(sent()).toEqual(['create Kitchen', 'create Kitchen', 'create Garden']);
  });

  it.each([
    ['got through', false, false],
    ['got through', false, true],
    ['was refused', true, false],
    ['was refused', true, true],
  ])(
    'sends the next change at once when it cannot remove one that %s (refused: %s, full: %s)',
    async (_, isRefused, isFull) => {
      let answer = () => {};
      mocks.send.mockReturnValueOnce(
        new Promise((resolve, reject) => {
          answer = () => (isRefused ? reject(refusal()) : resolve(done));
        }),
      );
      await queueTwo();
      const empty = fill(!isFull);
      answer();
      await vi.advanceTimersByTimeAsync(100);
      empty();
      expect(await secondsUntil(2)).toBe(0);
      expect(sent()).toEqual(['create Kitchen', 'create Garden']);
      expect(status.getSyncStatus().pending).toBe(0);
    },
  );

  describe.each([
    ['leaving', 'true'],
    ['counted', 'counting 1'],
  ])('while its account is %s', (_, mark) => {
    it.each([
      ['failed', () => lost()],
      ['got through', async () => done],
      ['was refused', () => Promise.reject(refusal())],
    ])('sends nothing after a try that %s, and all at once if it stays', async (how, answered) => {
      let answer = () => {};
      mocks.send.mockReturnValueOnce(
        new Promise((resolve) => {
          answer = () => resolve(answered());
        }),
      );
      await queueTwo();
      localStorage.setItem(SIGN_OUT_MARK, mark);
      markChanged();
      const empty = fill();
      answer();
      await vi.advanceTimersByTimeAsync(120_000);
      expect(sent()).toEqual(['create Kitchen']);
      empty();
      signInAgain();
      await vi.advanceTimersByTimeAsync(100);
      expect(sent().slice(1)).toEqual(
        how === 'failed' ? ['create Kitchen', 'create Garden'] : ['create Garden'],
      );
    });

    it('never sends or stores again what was deleted meanwhile', async () => {
      let answer = () => {};
      mocks.send.mockReturnValueOnce(
        new Promise((_, reject) => {
          answer = () => reject(new TypeError('Failed to fetch'));
        }),
      );
      await queueTwo();
      localStorage.setItem(SIGN_OUT_MARK, mark);
      markChanged();
      mocks.stored.clear();
      mocks.deleted = true;
      answer();
      await vi.advanceTimersByTimeAsync(1000);
      signInAgain();
      await vi.advanceTimersByTimeAsync(120_000);
      expect(sent()).toEqual(['create Kitchen']);
      expect(mocks.stored.size).toBe(0);
    });
  });

  const failing = () => mocks.send.mockReset().mockImplementation(lost);
  const warnings = () =>
    vi.mocked(console.warn).mock.calls.filter(([text]) => String(text).startsWith('The device'));
  const finishedIds = async () => {
    const { finishedWrites } = await import('./finishedWrites');
    return finishedWrites('bounce-outbox-user-1');
  };
  /** Two changes: the first gets through, and the server is away for the second. Returns the first. */
  async function keepFirst() {
    mocks.send.mockImplementation(lost).mockResolvedValueOnce(done);
    const first = create('1', 'Kitchen');
    ignore(first);
    ignore(create('2', 'Garden'));
    await vi.waitFor(() => expect(mocks.stored.size).toBe(2));
    return first.id;
  }

  it('waits longer after each try for as long as it is full, and warns once', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    failing();
    await queueTwo();
    fill();
    mocks.send.mockClear();
    vi.mocked(console.warn).mockClear();
    await vi.advanceTimersByTimeAsync(60_000);
    // At 1, 3, 7, 15 and 31 seconds.
    expect(sent().length).toBeLessThanOrEqual(5);
    await vi.advanceTimersByTimeAsync(540_000);
    expect(sent().length).toBeLessThanOrEqual(14);
    expect(warnings()).toHaveLength(1);
  });

  it('tries to remove what is done with longer waits, warns once, and stops after that', async () => {
    const empty = fill();
    mocks.storing = Promise.resolve();
    const removing = vi.mocked(mocks.stored.delete);
    vi.mocked(console.warn).mockClear();
    ignore(create('1', 'Kitchen'));
    await vi.waitFor(() => expect(status.getSyncStatus().pending).toBe(0));
    await vi.advanceTimersByTimeAsync(100);
    removing.mockClear();
    await vi.advanceTimersByTimeAsync(600_000);
    // At 1, 3, 7, 15, 31 and 63 seconds, and each minute after that.
    expect(removing.mock.calls.length).toBeGreaterThan(8);
    expect(removing.mock.calls.length).toBeLessThanOrEqual(16);
    expect(warnings()).toHaveLength(1);
    expect(mocks.stored.size).toBe(1);
    empty();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mocks.stored.size).toBe(0);
    expect(await finishedIds()).toEqual(new Set());
    const later = vi.spyOn(mocks.stored, 'delete');
    await vi.advanceTimersByTimeAsync(600_000);
    expect(later).not.toHaveBeenCalled();
    expect(sent()).toEqual(['create Kitchen']);
  });

  it('does not count what is done as unsent, here or for another tab', async () => {
    fill(true);
    const id = await keepFirst();
    await vi.waitFor(() => expect(status.getSyncStatus().pending).toBe(1));
    await vi.advanceTimersByTimeAsync(100);
    expect(mocks.stored.size).toBe(2);
    expect([...mocks.finished]).toEqual([`${FINISHED_LOCK}${id}`]);
    expect(await finishedIds()).toEqual(new Set([id]));
    // The next page sends it again, so there it waits.
    await load();
    expect(await finishedIds()).toEqual(new Set());
    expect(status.getSyncStatus().pending).toBe(2);
  });

  it.each([
    ['leaving', 'true'],
    ['counted', 'counting 1'],
  ])(
    'leaves its storage alone while its account is %s, and goes on if it stays',
    async (_, mark) => {
      const empty = fill(true);
      await keepFirst();
      await vi.advanceTimersByTimeAsync(100);
      localStorage.setItem(SIGN_OUT_MARK, mark);
      markChanged();
      empty();
      const removing = vi.spyOn(mocks.stored, 'delete');
      mocks.asked.mockClear();
      mocks.send.mockClear();
      await vi.advanceTimersByTimeAsync(300_000);
      expect(removing).not.toHaveBeenCalled();
      expect(mocks.asked).not.toHaveBeenCalled();
      expect(sent()).toEqual([]);
      expect(mocks.stored.size).toBe(2);
      signInAgain();
      await vi.advanceTimersByTimeAsync(100);
      expect(mocks.stored.size).toBe(1);
      expect(sent()).toEqual(['create Garden']);
    },
  );

  it('gives up on what is done once the sign-out has deleted the outbox', async () => {
    fill(true);
    await keepFirst();
    await vi.advanceTimersByTimeAsync(100);
    signOut();
    mocks.deleted = true;
    signInAgain();
    await vi.advanceTimersByTimeAsync(60_000);
    vi.mocked(mocks.stored.delete).mockClear();
    mocks.send.mockClear();
    await vi.advanceTimersByTimeAsync(300_000);
    expect(mocks.stored.delete).not.toHaveBeenCalled();
    expect(sent()).toEqual([]);
    expect(await finishedIds()).toEqual(new Set());
  });

  it('keeps a write whole that the server has a part of, behind one that is still stored', async () => {
    mocks.rows = { tags: [] };
    await load();
    const empty = fill(true);
    mocks.send
      .mockImplementation(lost)
      .mockResolvedValueOnce({ txid: 7 })
      .mockResolvedValueOnce({ txid: 8 });
    ignore(create('1', 'Kitchen'));
    ignore(
      collections.write(() => {
        collections.tagsCollection.insert(sampleTag('2', 'Garden'));
        collections.tagsCollection.insert(sampleTag('3', 'Attic'));
      }),
    );
    // The first streams, or the next would wait for it.
    await vi.advanceTimersByTimeAsync(31_000);
    expect(sent().slice(0, 3)).toEqual(['create Kitchen', 'create Garden', 'create Attic']);
    expect(names().sort()).toEqual(['Attic', 'Garden', 'Kitchen']);
    empty();
    mocks.send.mockReset().mockResolvedValue(done);
    await load();
    await vi.waitFor(() => expect(mocks.stored.size).toBe(0));
    expect(sent()).toEqual(['create Kitchen', 'create Garden', 'create Attic']);
  });

  it.each([
    ['behind one that is still stored', true],
    ['by itself', false],
  ])('stores what is left of a half sent write once it can, %s', async (_, isBehind) => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    let answer = () => {};
    mocks.send.mockImplementation(lost);
    if (isBehind) mocks.send.mockResolvedValueOnce(done);
    mocks.send.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = () => resolve({ txid: 7 });
        }),
    );
    const older = fill(true);
    if (!isBehind) older();
    if (isBehind) ignore(create('1', 'Kitchen'));
    ignore(
      collections.write(() => {
        collections.tagsCollection.insert(sampleTag('2', 'Garden'));
        collections.tagsCollection.insert(sampleTag('3', 'Attic'));
      }),
    );
    await vi.waitFor(() => expect(sent()).toContain('create Garden'));
    const empty = isBehind ? older : fill();
    answer();
    await vi.waitFor(() => expect(sent()).toContain('create Attic'));
    await vi.advanceTimersByTimeAsync(100);
    empty();
    // Without a connection there is no next try.
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await vi.advanceTimersByTimeAsync(5000);
    vi.restoreAllMocks();
    mocks.send.mockReset().mockResolvedValue(done);
    await load();
    await vi.waitFor(() => expect(mocks.stored.size).toBe(0));
    expect(sent()).toEqual(['create Attic']);
  });

  it('shows no refused value in a later change once it can store that', async () => {
    const id = sampleTag('1', '').id;
    mocks.rows = { tags: [sampleTag('1', 'Old')] };
    await load();
    const change = (changes: object) =>
      ignore(
        collections.write(() =>
          collections.tagsCollection.update(id, (tag) => void Object.assign(tag, changes)),
        ),
      );
    let refuse = () => {};
    mocks.send
      .mockImplementation(lost)
      .mockResolvedValueOnce(done)
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            refuse = () => reject(refusal());
          }),
      );
    const empty = fill(true);
    ignore(create('2', 'Garden'));
    change({ name: 'Refused' });
    change({ icon: 'tag' });
    await vi.waitFor(() => expect(mocks.stored.size).toBe(3));
    await vi.waitFor(() => expect(sent()).toHaveLength(2));
    refuse();
    await vi.waitFor(() => expect(sent()).toHaveLength(3));
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    empty();
    await vi.advanceTimersByTimeAsync(5000);
    expect(mocks.stored.size).toBe(1);
    vi.restoreAllMocks();
    mocks.send.mockReset().mockReturnValue(new Promise(() => {}));
    await load();
    expect(collections.tagsCollection.get(id)).toMatchObject({ name: 'Old', icon: 'tag' });
  });

  it('does not blame the device for an outbox that a sign-out has deleted', async () => {
    let answer = () => {};
    mocks.send.mockReturnValueOnce(
      new Promise((_, reject) => {
        answer = () => reject(new TypeError('Failed to fetch'));
      }),
    );
    await queueTwo();
    signOut();
    mocks.deleted = true;
    fill();
    vi.mocked(console.warn).mockClear();
    answer();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(warnings()).toEqual([]);
  });

  describe('and what the server has after the next start', () => {
    const id = sampleTag('1', '').id;
    /** The server's tags, by last write wins. A create that finds its row leaves it as it is. */
    const rows = new Map<string, string>();
    const server = async (what: string, body?: { id?: string; name?: string }) => {
      const [verb, target = ''] = what.split(' ');
      if (verb === 'create' && body?.id && !rows.has(body.id)) rows.set(body.id, body.name ?? '');
      if (verb === 'delete') rows.delete(target);
      if (verb === 'update') {
        if (!rows.has(target)) throw new errors.ApiError(404, '{"error":"x"}', true);
        rows.set(target, body?.name ?? '');
      }
      return done;
    };
    const rename = (name: string) => () =>
      ignore(
        collections.write(() =>
          collections.tagsCollection.update(id, (tag) => {
            tag.name = name;
          }),
        ),
      );
    const remove = () => ignore(collections.write(() => collections.tagsCollection.delete(id)));
    const make = (name: string) => () => ignore(create('1', name));

    /**
     * The device is full as the first change gets through, and has room again as the second is sent,
     * when something wakes the outbox, by itself later, or only once the page has closed.
     */
    async function run(
      when: string,
      { exists = true, first = () => {}, second = () => {}, theirs = () => {} },
    ) {
      rows.clear();
      if (exists) rows.set(id, 'Old');
      mocks.rows = { tags: exists ? [sampleTag('1', 'Old')] : [] };
      await load();
      let go = () => {};
      const going = new Promise<void>((resolve) => {
        go = resolve;
      });
      mocks.send.mockReset().mockImplementation(server);
      mocks.send.mockImplementationOnce(async (what: string, body: object) => {
        await going;
        return server(what, body);
      });
      first();
      second();
      await vi.waitFor(() => expect(mocks.stored.size).toBe(status.getSyncStatus().pending));
      const empty = fill();
      if (when === 'as the second is sent')
        mocks.send.mockImplementationOnce(async (what: string, body: object) => {
          empty();
          return server(what, body);
        });
      go();
      await vi.advanceTimersByTimeAsync(1000);
      theirs();
      if (when === 'before something wakes the outbox') {
        empty();
        window.dispatchEvent(new Event('online'));
      }
      if (when === 'later') empty();
      await vi.advanceTimersByTimeAsync(when === 'later' ? 60_000 : 5000);
      empty();
      mocks.send.mockClear();
      await load();
      await vi.advanceTimersByTimeAsync(1000);
      expect(mocks.stored.size).toBe(0);
      return Object.fromEntries(rows);
    }

    describe.each([
      'as the second is sent',
      'before something wakes the outbox',
      'later',
      'only for the next page',
    ])('with room again %s', (when) => {
      it('is the newer of two edits', async () => {
        const newer = rename('Second');
        const edits = { first: rename('First'), second: () => newer() };
        expect(await run(when, edits)).toEqual({ [id]: 'Second' });
      });

      it('is nothing of what was made and then deleted', async () => {
        const changes = { exists: false, first: make('New'), second: () => remove() };
        expect(await run(when, changes)).toEqual({});
      });

      it('is what was made anew after it was deleted', async () => {
        const again = make('Again');
        expect(await run(when, { first: remove, second: () => again() })).toEqual({
          [id]: 'Again',
        });
      });
    });

    describe.each(['before something wakes the outbox', 'later'])('with room again %s', (when) => {
      it('is a newer edit of another device', async () => {
        const theirs = () => rows.set(id, 'Theirs');
        expect(await run(when, { first: rename('First'), theirs })).toEqual({ [id]: 'Theirs' });
      });

      it('is nothing of what another device deleted', async () => {
        const theirs = () => rows.delete(id);
        expect(await run(when, { exists: false, first: make('New'), theirs })).toEqual({});
      });
    });

    it('is the older edit over another device’s if there was no room until then: a known limit', async () => {
      const theirs = () => rows.set(id, 'Theirs');
      const after = await run('only for the next page', { first: rename('First'), theirs });
      expect(after).toEqual({ [id]: 'First' });
    });

    it('is the newer edit when another tab takes the outbox over', async () => {
      rows.clear();
      rows.set(id, 'Old');
      mocks.rows = { tags: [sampleTag('1', 'Old')] };
      await load();
      mocks.send.mockReset().mockImplementation(server);
      const empty = fill(true);
      rename('First')();
      rename('Second')();
      await vi.waitFor(() => expect(rows.get(id)).toBe('Second'));
      await vi.advanceTimersByTimeAsync(100);
      expect(mocks.stored.size).toBe(2);
      mocks.follows = true;
      await load();
      expect(await finishedIds()).toEqual(new Set());
      empty();
      mocks.send.mockClear();
      mocks.handOver();
      await vi.advanceTimersByTimeAsync(RELOAD_MS + 1000);
      expect(mocks.send.mock.calls.map(([, body]) => body.name)).toEqual(['First', 'Second']);
      expect(Object.fromEntries(rows)).toEqual({ [id]: 'Second' });
      expect(mocks.stored.size).toBe(0);
    });
  });
});

describe('while its account is signing out, the outbox', () => {
  const lost = () => Promise.reject(new TypeError('Failed to fetch'));
  const online = () => window.dispatchEvent(new Event('online'));
  const retries = () =>
    [...mocks.stored.values()].map((value) => Number(JSON.parse(value).retryCount));
  /** Two changes, the first of which has failed so often that the next try is far off. */
  async function waitLong() {
    mocks.send.mockImplementation(lost);
    ignore(create('1', 'Kitchen'));
    ignore(create('2', 'Garden'));
    await vi.waitFor(() => expect(mocks.stored.size).toBe(2));
    await vi.advanceTimersByTimeAsync(90_000);
    const tries = sent().length;
    while (sent().length === tries) await vi.advanceTimersByTimeAsync(1000);
    mocks.send.mockReset().mockResolvedValue(done);
  }

  /** What waited is as it was: on the screen, in the outbox, and neither failed nor reported. */
  function expectUnharmed(failures: number[]) {
    expect(names().sort()).toEqual(['Garden', 'Kitchen']);
    expect(retries()).toEqual(failures);
    expect(status.getSyncStatus()).toMatchObject({ pending: 2, blocked: null });
    expect(mocks.toast).not.toHaveBeenCalled();
  }

  async function expectSentAtOnce() {
    signInAgain();
    await vi.advanceTimersByTimeAsync(100);
    expect(sent()).toEqual(['create Kitchen', 'create Garden']);
    await vi.waitFor(() => expect(mocks.stored.size).toBe(0));
    expect(mocks.toast).not.toHaveBeenCalled();
  }

  it('does not send at its own next try, and does so at once if the account stays', async () => {
    await waitLong();
    const failures = retries();
    signOut();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(sent()).toEqual([]);
    expectUnharmed(failures);
    await expectSentAtOnce();
  });

  it('does not wait for its next try if the account stays', async () => {
    await waitLong();
    signOut();
    await vi.advanceTimersByTimeAsync(100);
    await expectSentAtOnce();
  });

  it('does not send as the device has a connection again', async () => {
    await waitLong();
    const failures = retries();
    signOut();
    online();
    await vi.advanceTimersByTimeAsync(5000);
    expect(sent()).toEqual([]);
    expectUnharmed(failures);
    await expectSentAtOnce();
  });

  it('does not send the next change once the one on its way is through', async () => {
    let answer = (_: TxidResponse) => {};
    mocks.send.mockReturnValueOnce(
      new Promise<TxidResponse>((resolve) => {
        answer = resolve;
      }),
    );
    ignore(create('1', 'Kitchen'));
    ignore(create('2', 'Garden'));
    await vi.waitFor(() => expect(sent()).toEqual(['create Kitchen']));
    await vi.waitFor(() => expect(mocks.stored.size).toBe(2));
    signOut();
    answer(done);
    await vi.advanceTimersByTimeAsync(5000);
    expect(sent()).toEqual(['create Kitchen']);
    expect(retries()).toEqual([0]);
    await expectSentAtOnce();
  });

  it('does not send the rest of a write once its first change is through', async () => {
    let answer = (_: TxidResponse) => {};
    mocks.send.mockReturnValueOnce(
      new Promise<TxidResponse>((resolve) => {
        answer = resolve;
      }),
    );
    ignore(
      collections.write(() => {
        collections.tagsCollection.insert(sampleTag('1', 'Kitchen'));
        collections.tagsCollection.insert(sampleTag('2', 'Garden'));
      }),
    );
    await vi.waitFor(() => expect(sent()).toEqual(['create Kitchen']));
    signOut();
    answer(done);
    await vi.advanceTimersByTimeAsync(5000);
    expect(sent()).toEqual(['create Kitchen']);
    expect(retries()).toEqual([0]);
    // And not the first again, which could go over something newer by now.
    await expectSentAtOnce();
  });

  describe('with a server that is slow to say whether it is compatible', () => {
    let checked = () => {};
    const left = vi.fn();
    beforeEach(() => {
      left.mockReset();
      vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        if (!url.endsWith('/compatibility')) {
          init.signal?.throwIfAborted();
          left();
          return new Response('{}');
        }
        await new Promise<void>((resolve) => {
          checked = resolve;
        });
        return new Response(
          JSON.stringify({ min: API_PROTOCOL_VERSION, max: API_PROTOCOL_VERSION }),
        );
      });
      mocks.send.mockImplementation(async () => {
        await compatibility.sendChange('https://bounce.example/api/home', {
          method: 'PATCH',
          signal: AbortSignal.timeout(30_000),
        });
        return done;
      });
    });
    afterEach(() => vi.unstubAllGlobals());

    it('does not send a change that was waiting for that', async () => {
      ignore(create('1', 'Kitchen'));
      await vi.waitFor(() => expect(sent()).toEqual(['create Kitchen']));
      signOut();
      checked();
      await vi.advanceTimersByTimeAsync(5000);
      expect(left).not.toHaveBeenCalled();
      expect(retries()).toEqual([0]);
      signInAgain();
      await vi.advanceTimersByTimeAsync(100);
      expect(left).toHaveBeenCalledOnce();
      await vi.waitFor(() => expect(mocks.stored.size).toBe(0));
      expect(mocks.toast).not.toHaveBeenCalled();
    });
  });

  it('waits too while the changes are counted again, and goes on if that stops it', async () => {
    await waitLong();
    localStorage.setItem(SIGN_OUT_MARK, 'counting 1');
    markChanged();
    online();
    await vi.advanceTimersByTimeAsync(1000);
    expect(sent()).toEqual([]);
    expect(() => create('3', 'Attic')).toThrow('signing out');
    mocks.toast.mockClear();
    await expectSentAtOnce();
  });

  it('says when this tab can save no more, once what it was saving is stored', async () => {
    expect(mocks.saving).toBe(true);
    let store = () => {};
    mocks.storing = new Promise<void>((resolve) => {
      store = resolve;
    });
    mocks.send.mockImplementation(lost);
    ignore(create('1', 'Kitchen'));
    localStorage.setItem(SIGN_OUT_MARK, 'counting 1');
    markChanged();
    await vi.advanceTimersByTimeAsync(100);
    expect(mocks.saving).toBe(true);
    store();
    await vi.waitFor(() => expect(mocks.saving).toBe(false));
    expect(mocks.stored.size).toBe(1);
    signInAgain();
    await vi.waitFor(() => expect(mocks.saving).toBe(true));
  });

  it('lets a tab without it send the change it is at, for the count, but not once it leaves', async () => {
    mocks.follows = true;
    await load();
    let answer = (_: TxidResponse) => {};
    mocks.send.mockReturnValueOnce(
      new Promise<TxidResponse>((resolve) => {
        answer = resolve;
      }),
    );
    ignore(
      collections.write(() => {
        collections.tagsCollection.insert(sampleTag('1', 'Kitchen'));
        collections.tagsCollection.insert(sampleTag('2', 'Garden'));
        collections.tagsCollection.insert(sampleTag('3', 'Attic'));
      }),
    );
    await vi.waitFor(() => expect(sent()).toEqual(['create Kitchen']));
    localStorage.setItem(SIGN_OUT_MARK, 'counting 1');
    markChanged();
    let answerNext = (_: TxidResponse) => {};
    mocks.send.mockReturnValueOnce(
      new Promise<TxidResponse>((resolve) => {
        answerNext = resolve;
      }),
    );
    answer(done);
    await vi.waitFor(() => expect(sent()).toEqual(['create Kitchen', 'create Garden']));
    expect(mocks.saving).toBe(true);
    signOut();
    answerNext(done);
    await vi.advanceTimersByTimeAsync(5000);
    expect(sent()).toEqual(['create Kitchen', 'create Garden']);
    signInAgain();
    await vi.waitFor(() =>
      expect(sent()).toEqual(['create Kitchen', 'create Garden', 'create Attic']),
    );
    await vi.waitFor(() => expect(status.getSyncStatus().pending).toBe(0));
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it('never sends what a tab without it held back, but does send its next change', async () => {
    mocks.follows = true;
    await load();
    let answer = (_: TxidResponse) => {};
    mocks.send.mockReturnValueOnce(
      new Promise<TxidResponse>((resolve) => {
        answer = resolve;
      }),
    );
    ignore(
      collections.write(() => {
        collections.tagsCollection.insert(sampleTag('1', 'Kitchen'));
        collections.tagsCollection.insert(sampleTag('2', 'Garden'));
      }),
    );
    await vi.waitFor(() => expect(sent()).toEqual(['create Kitchen']));
    const closing = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(closing()).toBe(true);
    signOut();
    answer(done);
    await vi.advanceTimersByTimeAsync(100);
    // Nothing is left to save, so the page may go without a question.
    expect(closing()).toBe(false);
    mocks.deleted = true;
    signInAgain();
    await vi.advanceTimersByTimeAsync(5000);
    expect(sent()).toEqual(['create Kitchen']);
    expect(closing()).toBe(false);
    ignore(create('3', 'Attic'));
    await vi.waitFor(() => expect(sent()).toEqual(['create Kitchen', 'create Attic']));
  });

  it('never sends what the sign-out deleted, also if the account signs in again', async () => {
    await waitLong();
    signOut();
    mocks.stored.clear();
    mocks.deleted = true;
    signInAgain();
    online();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(sent()).toEqual([]);
  });
});

describe('an outbox that could not be read', () => {
  const connect = () => window.dispatchEvent(new Event('online'));
  const comeBack = () => document.dispatchEvent(new Event('visibilitychange'));
  /** The server answers the check again, after it had not. */
  const serverBack = async () => {
    const fetcher = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch'));
    fetcher.mockResolvedValueOnce(
      new Response(JSON.stringify({ min: API_PROTOCOL_VERSION, max: API_PROTOCOL_VERSION })),
    );
    vi.stubGlobal('fetch', fetcher);
    await compatibility.checkCompatibility(true).catch(() => {});
    await compatibility.checkCompatibility(true);
    vi.unstubAllGlobals();
  };

  /** Opens the page over a write that an earlier one could not send, and cannot read it. */
  async function open() {
    mocks.send.mockRejectedValue(new TypeError('Failed to fetch'));
    ignore(create('1', 'Kitchen'));
    await vi.waitFor(() => expect(mocks.stored.size).toBe(1));
    unreadable();
    await load();
    mocks.send.mockReset().mockResolvedValue(done);
    mocks.read.mockClear();
    expect(names()).toEqual([]);
  }

  it.each([
    ['the connection returns', connect],
    ['the app comes back', comeBack],
    ['the server is back', serverBack],
  ])('is read again when %s, and what it holds is sent', async (_, happen) => {
    await open();
    mocks.reading = Promise.resolve();
    happen();
    await vi.waitFor(() => expect(sent()).toEqual(['create Kitchen']));
    await vi.waitFor(() => expect(mocks.stored.size).toBe(0));
    await vi.waitFor(() => expect(status.getSyncStatus().pending).toBe(0));
    expect(mocks.read).toHaveBeenCalledOnce();
    // Only one that failed.
    comeBack();
    await vi.advanceTimersByTimeAsync(1000);
    expect(mocks.read).toHaveBeenCalledOnce();
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it('is read again each time until that works', async () => {
    await open();
    comeBack();
    await vi.advanceTimersByTimeAsync(10);
    expect(mocks.read).toHaveBeenCalledOnce();
    expect(sent()).toEqual([]);
    mocks.reading = Promise.resolve();
    comeBack();
    await vi.waitFor(() => expect(sent()).toEqual(['create Kitchen']));
  });

  it('is not read again for the taken changes alone, since it is being sent by then', async () => {
    mocks.send.mockRejectedValue(new TypeError('Failed to fetch'));
    ignore(create('1', 'Kitchen'));
    await vi.waitFor(() => expect(mocks.stored.size).toBe(1));
    // Nothing is kept as taken without a database for the rows.
    mocks.rows = {};
    mocks.readingTaken = Promise.reject(new DOMException('Unreadable', 'UnknownError'));
    mocks.readingTaken.catch(() => {});
    let answer = (_: TxidResponse) => {};
    mocks.send.mockReset().mockImplementation(
      () =>
        new Promise<TxidResponse>((resolve) => {
          answer = resolve;
        }),
    );
    await load();
    await vi.waitFor(() => expect(sent()).toEqual(['create Kitchen']));
    mocks.read.mockClear();
    mocks.readingTaken = Promise.resolve();
    comeBack();
    answer(done);
    // Goes after what was read, so the reading is done.
    mocks.send.mockResolvedValue(done);
    await create('2', 'Garden').isPersisted.promise;
    expect(sent()).toEqual(['create Kitchen', 'create Garden']);
    expect(mocks.read).not.toHaveBeenCalled();
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it('is read once for a return and a write at the same time, which goes after it', async () => {
    await open();
    let finish = () => {};
    mocks.reading = new Promise<void>((resolve) => {
      finish = resolve;
    });
    connect();
    comeBack();
    ignore(create('2', 'Garden'));
    await vi.advanceTimersByTimeAsync(1000);
    expect(sent()).toEqual([]);
    finish();
    await vi.waitFor(() => expect(sent()).toEqual(['create Kitchen', 'create Garden']));
    expect(mocks.read).toHaveBeenCalledOnce();
    expect(mocks.toast).not.toHaveBeenCalled();
  });
});

it('is not offline when the server itself turns a write down', async () => {
  mocks.send.mockRejectedValueOnce(new TypeError('Failed to fetch'));
  const refused = create('1', 'Kitchen');
  ignore(refused);
  await vi.waitFor(() => expect(status.getSyncStatus().offline).toBe(true));
  mocks.send.mockRejectedValueOnce(new errors.ApiError(404, '{"error":"x"}', true));
  await vi.advanceTimersByTimeAsync(10_000);
  await expect(refused.isPersisted.promise).rejects.toThrow('deleted');
  expect(status.getSyncStatus().offline).toBe(false);
});

it('sends the changes of one write in the order they were made', async () => {
  ignore(
    collections.write(() => {
      collections.tagsCollection.insert(sampleTag('2', 'Garden'));
      collections.tagsCollection.insert(sampleTag('3', 'Attic'));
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

it('goes on showing what the server has for as long as nothing streams it back', async () => {
  mocks.send.mockResolvedValue({ txid: 7 });
  const written = create('1', 'Kitchen');
  await vi.advanceTimersByTimeAsync(40_000);
  await written.isPersisted.promise;
  expect(names()).toEqual(['Kitchen']);
  // Also once a later change to it is refused, which undoes only that one.
  mocks.send.mockRejectedValue(new errors.ApiError(400, '{"error":"x"}', true));
  ignore(
    collections.write(() =>
      collections.tagsCollection.update(sampleTag('1', '').id, (tag) => {
        tag.name = 'Pantry';
      }),
    ),
  );
  expect(names()).toEqual(['Pantry']);
  await vi.waitFor(() => expect(mocks.toast).toHaveBeenCalled());
  await vi.waitFor(() => expect(names()).toEqual(['Kitchen']));
});

const sheets = '019bd4c0-0000-7000-8000-0000000000a1';
const tracker = {
  id: sheets,
  name: 'Bed sheets',
  notes: null,
  primaryTagId: null,
  scheduleType: 'relative' as const,
  schedule: { every: 14, unit: 'day' as const },
  leadDays: null,
  escalation: 'standard' as const,
  priority: 'normal' as const,
  durationMinutes: null,
  energy: null,
  deletedAt: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

describe('a newer change to another field of a row', () => {
  const id = sampleTag('1', '').id;
  const change = (changes: { name?: string; icon?: 'tag' }) =>
    ignore(
      collections.write(() =>
        collections.tagsCollection.update(id, (tag) => void Object.assign(tag, changes)),
      ),
    );
  const shown = () => {
    const tag = collections.tagsCollection.get(id);
    return { name: tag?.name, icon: tag?.icon };
  };
  const loadWithRow = async () => {
    mocks.rows = { tags: [sampleTag('1', 'Kitchen')] };
    await load();
    await vi.waitFor(() => expect(shown().name).toBeDefined());
  };

  /** Another tab renamed it and could not send that; this one takes over as it changes the icon. */
  async function takeOverWith(changes: Parameters<typeof change>[0]) {
    mocks.send.mockRejectedValue(new TypeError('Failed to fetch'));
    await loadWithRow();
    change({ name: 'Pantry' });
    await vi.waitFor(() => expect(mocks.stored.size).toBe(1));
    mocks.follows = true;
    await loadWithRow();
    expect(shown().name).toBe('Kitchen');
    mocks.handOver();
    await vi.advanceTimersByTimeAsync(RELOAD_MS / 10);
    change(changes);
    await vi.waitFor(() => expect(mocks.stored.size).toBe(2));
  }

  it('does not hide an older one that waits, also after a reload', async () => {
    await takeOverWith({ icon: 'tag' });
    expect(shown()).toEqual({ name: 'Pantry', icon: 'tag' });
    await loadWithRow();
    expect(shown()).toEqual({ name: 'Pantry', icon: 'tag' });
  });

  it('stands where both changed the same field', async () => {
    await takeOverWith({ name: 'Larder', icon: 'tag' });
    expect(shown()).toEqual({ name: 'Larder', icon: 'tag' });
  });

  it('does not send an older one again that the server refuses', async () => {
    await takeOverWith({ icon: 'tag' });
    mocks.send.mockReset().mockImplementation(async (_what: string, body: object) => {
      if ('name' in body) throw new errors.ApiError(400, '{"error":"x"}', true);
      return done;
    });
    await vi.advanceTimersByTimeAsync(60_000);
    await vi.waitFor(() => expect(mocks.stored.size).toBe(0));
    expect(mocks.send.mock.calls.map(([, body]) => body)).toEqual([
      { name: 'Pantry' },
      { icon: 'tag' },
    ]);
  });

  it('is sent with its own values of the fields that travel with it', async () => {
    mocks.send.mockRejectedValue(new TypeError('Failed to fetch'));
    const loadTracker = async () => {
      mocks.rows = { trackers: [tracker] };
      await load();
      await vi.waitFor(() => expect(collections.trackersCollection.get(sheets)).toBeDefined());
    };
    const edit = (changes: object) =>
      ignore(
        collections.write(() =>
          collections.trackersCollection.update(
            sheets,
            (draft) => void Object.assign(draft, changes),
          ),
        ),
      );
    await loadTracker();
    edit({ name: 'Linen', scheduleType: 'usage', schedule: { every: 5 } });
    await vi.waitFor(() => expect(mocks.stored.size).toBe(1));
    mocks.follows = true;
    await loadTracker();
    mocks.handOver();
    await vi.advanceTimersByTimeAsync(RELOAD_MS / 10);
    const schedule = { every: 7, unit: 'day' };
    edit({ schedule });
    await vi.waitFor(() => expect(mocks.stored.size).toBe(2));
    const shownNow = { name: 'Linen', scheduleType: 'relative', schedule };
    expect(collections.trackersCollection.get(sheets)).toMatchObject(shownNow);

    mocks.send.mockReset().mockResolvedValue(done);
    await vi.advanceTimersByTimeAsync(60_000);
    await vi.waitFor(() => expect(mocks.stored.size).toBe(0));
    expect(mocks.send.mock.calls.at(-1)?.at(-1)).toEqual({ scheduleType: 'relative', schedule });
  });

  it('does not hide one that the server has taken', async () => {
    // Made in a tab that had not seen the other's.
    mocks.send.mockRejectedValue(new TypeError('Failed to fetch'));
    await loadWithRow();
    change({ icon: 'tag' });
    await vi.waitFor(() => expect(mocks.stored.size).toBe(1));
    const waiting = [...mocks.stored];
    mocks.stored.clear();
    mocks.send.mockReset().mockResolvedValue({ txid: 7 });
    await loadWithRow();
    change({ name: 'Pantry' });
    await vi.waitFor(() => expect(mocks.taken.size).toBe(1));
    for (const [key, value] of waiting) mocks.stored.set(key, value);
    mocks.send.mockReset().mockRejectedValue(new TypeError('Failed to fetch'));
    await loadWithRow();
    expect(shown()).toEqual({ name: 'Pantry', icon: 'tag' });
  });
});

describe('changes to one row', () => {
  const id = sampleTag('1', '').id;
  const never = () => new Promise<TxidResponse>(() => {});
  const refusal = () => new errors.ApiError(400, '{"error":"x"}', true);
  type Changes = { name?: string; icon?: 'tag'; position?: string };
  const change = (changes: Changes) => {
    const transaction = collections.write(() =>
      collections.tagsCollection.update(id, (tag) => void Object.assign(tag, changes)),
    );
    ignore(transaction);
    return transaction;
  };
  const shown = () => {
    const tag = collections.tagsCollection.get(id);
    return tag && { name: tag.name, icon: tag.icon };
  };
  const open = async (name = 'Kitchen') => {
    mocks.rows = { tags: [sampleTag('1', name)] };
    await load();
  };
  const queued = async (count: number) => vi.waitFor(() => expect(mocks.stored.size).toBe(count));

  /** Another tab leaves what it could not send, and closes as this one is open. */
  async function follow(leave: () => void) {
    mocks.send.mockRejectedValue(new TypeError('Failed to fetch'));
    await open();
    leave();
    await queued(1);
    mocks.follows = true;
    await open();
    expect(shown()).toEqual({ name: 'Kitchen', icon: null });
  }
  const close = async () => {
    mocks.handOver();
    await vi.advanceTimersByTimeAsync(RELOAD_MS / 10);
  };
  const remove = () => ignore(collections.write(() => collections.tagsCollection.delete(id)));

  /** A change of one tab that the server has taken, and of one that had not seen it, queued. */
  async function takenAndQueued() {
    mocks.send.mockRejectedValue(new TypeError('Failed to fetch'));
    await open();
    change({ icon: 'tag' });
    await queued(1);
    const waiting = [...mocks.stored];
    mocks.stored.clear();
    mocks.send.mockReset().mockResolvedValue({ txid: 7 });
    await open();
    change({ name: 'Pantry' });
    await vi.waitFor(() => expect(mocks.taken.size).toBe(1));
    for (const [key, value] of waiting) mocks.stored.set(key, value);
    mocks.send.mockReset();
  }

  it('stay with a newer one once an older one is off the device', async () => {
    await takenAndQueued();
    mocks.send.mockImplementation(never);
    await open();
    expect(shown()).toEqual({ name: 'Pantry', icon: 'tag' });
    // It streams and is saved, and the page closes before the newer one is sent.
    mocks.taken.clear();
    await open('Pantry');
    expect(shown()).toEqual({ name: 'Pantry', icon: 'tag' });
  });

  it('are not queued again once the server has them', async () => {
    await takenAndQueued();
    mocks.send.mockResolvedValue({ txid: 8 });
    await open();
    await vi.waitFor(() => expect(mocks.taken.size).toBe(2));
    await vi.advanceTimersByTimeAsync(1000);
    expect(shown()).toEqual({ name: 'Pantry', icon: 'tag' });
    expect(mocks.stored.size).toBe(0);
  });

  it('show the newest value, though some writes change other collections too', async () => {
    mocks.send.mockRejectedValue(new TypeError('Failed to fetch'));
    const openBoth = async () => {
      mocks.rows = { tags: [sampleTag('1', 'Kitchen')], trackers: [tracker] };
      await load();
    };
    await openBoth();
    const both = (changes: Changes, name: string) =>
      ignore(
        collections.write(() => {
          collections.tagsCollection.update(id, (tag) => void Object.assign(tag, changes));
          collections.trackersCollection.update(sheets, (draft) => {
            draft.name = name;
          });
        }),
      );
    both({ name: 'Pantry' }, 'Linen');
    change({ name: 'Larder' });
    both({ icon: 'tag' }, 'Towels');
    await queued(3);
    await openBoth();
    // Which draws the tags again.
    ignore(create('2', 'Garden'));
    expect(shown()).toEqual({ name: 'Larder', icon: 'tag' });
  });

  it('show in the order the server gets them, after one sent straight away', async () => {
    await follow(() => change({ name: 'Pantry' }));
    // The server has it, and it has not streamed back.
    mocks.send.mockReset().mockResolvedValueOnce({ txid: 7 });
    mocks.send.mockRejectedValue(new TypeError('Failed to fetch'));
    change({ name: 'Larder' });
    await vi.waitFor(() => expect(mocks.taken.size).toBe(1));
    await close();
    change({ icon: 'tag' });
    await queued(2);
    // What the other tab left is sent now, over it.
    expect(shown()).toEqual({ name: 'Pantry', icon: 'tag' });
  });

  it('leave it deleted where the closed tab deleted it, also after a reload', async () => {
    await follow(remove);
    await close();
    change({ icon: 'tag' });
    await queued(2);
    expect(shown()).toBeUndefined();
    await open();
    expect(shown()).toBeUndefined();
  });

  it('show again once the server refuses to delete it', async () => {
    await follow(remove);
    await close();
    change({ icon: 'tag' });
    await queued(2);
    mocks.send.mockReset().mockRejectedValueOnce(refusal()).mockImplementation(never);
    await vi.advanceTimersByTimeAsync(60_000);
    await queued(1);
    await vi.waitFor(() => expect(shown()).toEqual({ name: 'Kitchen', icon: 'tag' }));
  });

  describe('without one the server refused', () => {
    /** It is refused, and the page closes or stays offline before the next is sent. */
    const refuse = async (count = 1) => {
      mocks.send.mockReset();
      for (let refused = 0; refused < count; refused++) mocks.send.mockRejectedValueOnce(refusal());
      mocks.send.mockImplementation(never);
      await vi.advanceTimersByTimeAsync(60_000);
      await vi.waitFor(() => expect(mocks.toast).toHaveBeenCalledTimes(count));
    };

    it.each([false, true])('in a later one of the same tab (reloaded: %s)', async (reloads) => {
      mocks.send.mockRejectedValue(new TypeError('Failed to fetch'));
      await open();
      change({ name: 'Pantry' });
      change({ icon: 'tag' });
      await queued(2);
      if (reloads) await open();
      expect(shown()).toEqual({ name: 'Pantry', icon: 'tag' });
      await refuse();
      await queued(1);
      await vi.waitFor(() => expect(shown()).toEqual({ name: 'Kitchen', icon: 'tag' }));
      await open();
      expect(shown()).toEqual({ name: 'Kitchen', icon: 'tag' });
    });

    it('in one of another tab, which has the older fields', async () => {
      await follow(() => change({ name: 'Pantry' }));
      await close();
      change({ icon: 'tag' });
      await queued(2);
      expect(shown()).toEqual({ name: 'Pantry', icon: 'tag' });
      await refuse();
      await queued(1);
      await vi.waitFor(() => expect(shown()).toEqual({ name: 'Kitchen', icon: 'tag' }));
      await open();
      expect(shown()).toEqual({ name: 'Kitchen', icon: 'tag' });
    });

    it('nor a second one', async () => {
      mocks.send.mockRejectedValue(new TypeError('Failed to fetch'));
      await open();
      change({ name: 'Pantry' });
      change({ name: 'Larder', position: 'a5' });
      change({ icon: 'tag' });
      await queued(3);
      await refuse(2);
      await queued(1);
      await vi.waitFor(() => expect(shown()).toEqual({ name: 'Kitchen', icon: 'tag' }));
      expect(collections.tagsCollection.get(id)?.position).toBe('a1');
    });

    it('which leaves a later value of the same field', async () => {
      mocks.send.mockRejectedValue(new TypeError('Failed to fetch'));
      await open();
      change({ name: 'Pantry' });
      change({ name: 'Larder', icon: 'tag' });
      await queued(2);
      await refuse();
      await queued(1);
      await vi.waitFor(() => expect(shown()).toEqual({ name: 'Larder', icon: 'tag' }));
    });

    it.each([false, true])(
      'but with what another device set meanwhile (reloaded: %s)',
      async (reloads) => {
        mocks.send.mockRejectedValue(new TypeError('Failed to fetch'));
        await open();
        change({ name: 'Pantry' });
        change({ icon: 'tag' });
        await queued(2);
        if (reloads) await open();
        await streams('tags', '20_0', renamed(id, 'Larder', 20));
        expect(shown()).toEqual({ name: 'Pantry', icon: 'tag' });
        await refuse();
        await queued(1);
        await vi.waitFor(() => expect(shown()).toEqual({ name: 'Larder', icon: 'tag' }));
        expect(JSON.parse([...mocks.stored.values()][0] ?? '').mutations[0].modified.name).toBe(
          'Larder',
        );
      },
    );

    it('for good, if the page closes as it leaves the outbox', async () => {
      mocks.send.mockRejectedValue(new TypeError('Failed to fetch'));
      await open();
      change({ name: 'Pantry' });
      change({ icon: 'tag' });
      await queued(2);
      const left: string[][] = [];
      const drop = mocks.stored.delete.bind(mocks.stored);
      vi.spyOn(mocks.stored, 'delete').mockImplementation((key) => {
        const removed = drop(key);
        left.push([...mocks.stored.values()]);
        return removed;
      });
      await refuse();
      await queued(1);
      const [first] = left;
      expect(first).toHaveLength(1);
      expect(JSON.parse(first?.[0] ?? '').mutations[0].modified).toMatchObject({
        name: 'Kitchen',
        icon: 'tag',
      });
    });

    it('nor one sent straight away that did not arrive', async () => {
      await follow(() => change({ position: 'a5' }));
      let fail = (_: Error) => {};
      mocks.send.mockReset().mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            fail = reject;
          }),
      );
      mocks.send.mockImplementation(never);
      const direct = change({ name: 'Larder' });
      await close();
      change({ icon: 'tag' });
      await queued(2);
      expect(shown()).toEqual({ name: 'Larder', icon: 'tag' });
      fail(new TypeError('Failed to fetch'));
      await expect(direct.isPersisted.promise).rejects.toThrow('unreachable');
      expect(shown()).toEqual({ name: 'Kitchen', icon: 'tag' });
      await open();
      expect(shown()).toEqual({ name: 'Kitchen', icon: 'tag' });
      expect(collections.tagsCollection.get(id)?.position).toBe('a5');
    });

    it('while a later one is being stored', async () => {
      let refuseIt = (_: Error) => {};
      mocks.send.mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            refuseIt = reject;
          }),
      );
      await open();
      change({ name: 'Pantry' });
      await vi.waitFor(() => expect(mocks.send).toHaveBeenCalled());
      mocks.send.mockImplementation(never);
      let store = () => {};
      mocks.storing = new Promise<void>((resolve) => {
        store = resolve;
      });
      change({ icon: 'tag' });
      refuseIt(refusal());
      await vi.waitFor(() => expect(mocks.toast).toHaveBeenCalled());
      await vi.advanceTimersByTimeAsync(100);
      store();
      await vi.advanceTimersByTimeAsync(100);
      await queued(1);
      await open();
      expect(shown()).toEqual({ name: 'Kitchen', icon: 'tag' });
    });

    it.each([false, true])('which made the row (reloaded: %s)', async (reloads) => {
      mocks.send.mockRejectedValue(new TypeError('Failed to fetch'));
      ignore(create('1', 'Kitchen'));
      change({ icon: 'tag' });
      await queued(2);
      if (reloads) await load();
      expect(names()).toEqual(['Kitchen']);
      await refuse();
      await queued(1);
      await vi.waitFor(() => expect(names()).toEqual([]));
    });

    it('nor one refused since the older ones could not be read', async () => {
      await follow(() => change({ position: 'a5' }));
      unreadable();
      mocks.handOver();
      await vi.advanceTimersByTimeAsync(RELOAD_MS);
      await vi.waitFor(() => expect(status.getSyncStatus().sharedTab).toBe(false));
      let fail = (_: Error) => {};
      mocks.reading = new Promise((_, reject) => {
        fail = reject;
      });
      const lost = change({ name: 'Pantry' });
      await vi.advanceTimersByTimeAsync(10);
      // Waits for the same reading, and starts another once that fails.
      change({ icon: 'tag' });
      fail(new DOMException('Unreadable', 'UnknownError'));
      mocks.reading = Promise.resolve();
      await expect(lost.isPersisted.promise).rejects.toThrow('Unreadable');
      expect(shown()?.name).toBe('Kitchen');
    });

    it('but with what the server took of it', async () => {
      const other = sampleTag('2', 'Garden');
      mocks.send.mockRejectedValue(new TypeError('Failed to fetch'));
      mocks.rows = { tags: [sampleTag('1', 'Kitchen'), other] };
      await load();
      ignore(
        collections.write(() => {
          for (const each of [id, other.id])
            collections.tagsCollection.update(each, (tag) => {
              tag.name = 'Pantry';
            });
        }),
      );
      change({ icon: 'tag' });
      await queued(2);
      mocks.send.mockReset().mockResolvedValueOnce({ txid: 7 }).mockRejectedValueOnce(refusal());
      mocks.send.mockImplementation(never);
      await vi.advanceTimersByTimeAsync(60_000);
      await queued(1);
      await vi.waitFor(() => expect(collections.tagsCollection.get(other.id)?.name).toBe('Garden'));
      expect(shown()).toEqual({ name: 'Pantry', icon: 'tag' });
    });
  });
});

describe('a write the server took only a part of', () => {
  const [first, second] = [sampleTag('1', 'Kitchen'), sampleTag('2', 'Garden')];
  const open = async () => {
    mocks.rows = { tags: [first, second] };
    await load();
  };
  /** Renames both in one write, whose second change fails so. */
  async function renameBoth(error: () => Error) {
    await open();
    mocks.send.mockReset().mockResolvedValueOnce({ txid: 7 }).mockRejectedValueOnce(error());
    mocks.send.mockImplementation(() => new Promise(() => {}));
    ignore(
      collections.write(() => {
        for (const { id } of [first, second])
          collections.tagsCollection.update(id, (tag) => {
            tag.name = `${tag.name} 2`;
          });
      }),
    );
    await vi.waitFor(() => expect(mocks.taken.size).toBe(1));
  }

  it.each([false, true])('sends only the rest again (reloaded: %s)', async (reloads) => {
    await renameBoth(() => new TypeError('Failed to fetch'));
    // Only what is left waits in the outbox.
    await vi.waitFor(() =>
      expect([...mocks.stored.values()].map((value) => JSON.parse(value).mutations.length)).toEqual(
        [1],
      ),
    );
    expect(names()).toEqual(['Kitchen 2', 'Garden 2']);
    mocks.send.mockReset().mockResolvedValue({ txid: 8 });
    if (reloads) await open();
    else await vi.advanceTimersByTimeAsync(10_000);
    await vi.waitFor(() => expect(mocks.stored.size).toBe(0));
    expect(sent()).toEqual([`update ${second.id}`]);
    expect(names()).toEqual(['Kitchen 2', 'Garden 2']);
    expect(mocks.taken.size).toBe(2);
  });

  it('goes on showing that part when the rest is refused, also after a reload', async () => {
    await renameBoth(() => new errors.ApiError(404, '{"error":"x"}', true));
    await vi.waitFor(() => expect(mocks.stored.size).toBe(0));
    await vi.waitFor(() => expect(names()).toEqual(['Kitchen 2', 'Garden']));
    await open();
    expect(names()).toEqual(['Kitchen 2', 'Garden']);
    expect(sent()).toHaveLength(2);
  });
});

describe('what streams after the server took a part of a write', () => {
  const [first, second] = [sampleTag('1', 'Kitchen'), sampleTag('2', 'Garden')];

  it('replaces that part while the rest still waits, also in a page that found the write', async () => {
    mocks.rows = { tags: [first, second] };
    await load();
    mocks.send.mockRejectedValue(new TypeError('Failed to fetch'));
    ignore(
      collections.write(() => {
        for (const { id } of [first, second])
          collections.tagsCollection.update(id, (tag) => {
            tag.name = `${tag.name} 2`;
          });
      }),
    );
    await vi.waitFor(() => expect(mocks.stored.size).toBe(1));
    mocks.send.mockReset().mockResolvedValueOnce({ txid: 7 });
    mocks.send.mockRejectedValue(new TypeError('Failed to fetch'));
    await load();
    await vi.waitFor(() => expect(mocks.taken.size).toBe(1));
    expect(names()).toEqual(['Kitchen 2', 'Garden 2']);
    await streams(
      'tags',
      '20_0',
      renamed(first.id, 'Kitchen 2', 7),
      renamed(first.id, 'Theirs', 20),
    );
    expect(names()).toEqual(['Theirs', 'Garden 2']);
  });

  it('shows in a collection that none of the rest is in', async () => {
    mocks.rows = { tags: [first], trackers: [tracker] };
    await load();
    mocks.send.mockReset().mockResolvedValueOnce({ txid: 7 });
    mocks.send.mockRejectedValue(new TypeError('Failed to fetch'));
    ignore(
      collections.write(() => {
        collections.tagsCollection.update(first.id, (tag) => {
          tag.name = 'Kitchen 2';
        });
        collections.trackersCollection.update(sheets, (draft) => {
          draft.name = 'Linen';
        });
      }),
    );
    await vi.waitFor(() => expect(mocks.taken.size).toBe(1));
    await streams(
      'tags',
      '20_0',
      renamed(first.id, 'Kitchen 2', 7),
      renamed(first.id, 'Theirs', 20),
    );
    expect(names()).toEqual(['Theirs']);
    expect(collections.trackersCollection.get(sheets)?.name).toBe('Linen');
  });
});

describe('what the server has taken and has not streamed back', () => {
  const id = sampleTag('1', '').id;
  const rename = (name: string) =>
    ignore(
      collections.write(() =>
        collections.tagsCollection.update(id, (tag) => {
          tag.name = name;
        }),
      ),
    );
  /** The page has closed after the server took a name, and nothing streams. */
  async function taken() {
    mocks.rows = { tags: [sampleTag('1', 'Kitchen')] };
    await load();
    mocks.send.mockReset().mockResolvedValue({ txid: 7 });
    rename('Pantry');
    await vi.waitFor(() => expect(mocks.taken.size).toBe(1));
  }

  it.each([
    ['', false],
    [' in a tab without the outbox', true],
  ])(
    'is shown before anyone can edit the row, however slow the device is%s',
    async (_, follows) => {
      await taken();
      let answer = () => {};
      mocks.looking = new Promise((resolve) => {
        answer = resolve;
      });
      mocks.follows = follows;
      const opened = vi.fn();
      const opening = load().then(opened);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(opened).not.toHaveBeenCalled();
      answer();
      await opening;
      expect(names()).toEqual(['Pantry']);
    },
  );

  it('lets the page open when the device answers nothing, and shows if it does after all', async () => {
    await taken();
    let answer = () => {};
    mocks.looking = new Promise((resolve) => {
      answer = resolve;
    });
    mocks.silence = Promise.resolve();
    await load();
    expect(names()).toEqual(['Kitchen']);
    answer();
    await vi.waitFor(() => expect(names()).toEqual(['Pantry']));
  });

  it('is newer than what another tab had saved before it was sent', async () => {
    mocks.rows = { tags: [sampleTag('1', 'Kitchen')] };
    await load();
    // This tab has not streamed that far.
    mocks.offset = '20_0';
    mocks.send.mockReset().mockResolvedValue({ txid: 30 });
    rename('Pantry');
    await vi.waitFor(() => expect(mocks.taken.size).toBe(1));
    await load();
    expect(names()).toEqual(['Pantry']);
  });
});

describe('a change that is sent again, which the server has already', () => {
  const kitchen = sampleTag('1', 'Kitchen');
  const garden = sampleTag('2', 'Garden');
  const applied = { txid: null, appliedTxid: 7 };
  const lose = () => mocks.send.mockRejectedValueOnce(new TypeError('Failed to fetch'));
  const inserted = (...txids: number[]): Streamed => ({
    table: 'tags',
    id: garden.id,
    value: garden,
    txids,
    operation: 'insert',
  });
  const deleted = (...txids: number[]): Streamed => ({
    ...inserted(...txids),
    value: { id: garden.id },
    operation: 'delete',
  });
  const isTaken = () => vi.waitFor(() => expect(mocks.stored.size).toBe(0));
  const sentAt = () => [...mocks.taken.values()].map((value) => JSON.parse(value).sent);

  /** Kitchen is on the device, and the answer to a new tag is lost. */
  async function loseGarden() {
    mocks.rows = { tags: [kitchen] };
    await load();
    mocks.send.mockReset();
    lose();
    ignore(create('2', 'Garden'));
    await vi.waitFor(() =>
      expect([...mocks.stored.values()].map((value) => JSON.parse(value).retryCount)).toEqual([1]),
    );
    mocks.send.mockResolvedValue(applied);
  }
  const sendAgain = async () => {
    await vi.advanceTimersByTimeAsync(10_000);
    await isTaken();
  };

  it('is shown until its own transaction streams, also after a reload', async () => {
    await loseGarden();
    await sendAgain();
    expect(sentAt()).toEqual([[{ txid: 7, sentAt: { handle: 'log', offset: '10_0' } }]]);
    expect(names()).toEqual(['Kitchen', 'Garden']);
    await load();
    expect(names()).toEqual(['Kitchen', 'Garden']);
    await streams('tags', '12_0', renamed(kitchen.id, 'Pantry', 6));
    expect(names()).toEqual(['Pantry', 'Garden']);
    await streams('tags', '13_0', inserted(7));
    await vi.waitFor(() => expect(mocks.taken.size).toBe(0));
    await streams('tags', '14_0', deleted(8));
    expect(names()).toEqual(['Pantry']);
  });

  it('is sent and kept by the next page', async () => {
    await loseGarden();
    await load();
    await isTaken();
    expect(names()).toEqual(['Kitchen', 'Garden']);
    expect(mocks.taken.size).toBe(1);
  });

  it('is shown too when it was made before the first sync', async () => {
    mocks.rows = {};
    mocks.offset = null;
    await load();
    mocks.send.mockReset();
    lose();
    mocks.send.mockResolvedValue(applied);
    ignore(create('2', 'Garden'));
    await vi.waitFor(() => expect(mocks.send).toHaveBeenCalled());
    await sendAgain();
    expect(sentAt()).toEqual([[{ txid: 7, sentAt: null }]]);
    expect(names()).toEqual(['Garden']);
    await load();
    expect(names()).toEqual(['Garden']);
    await streams('tags', '13_0', inserted(7));
    await vi.waitFor(() => expect(mocks.taken.size).toBe(0));
    await streams('tags', '14_0', deleted(8));
    expect(names()).toEqual([]);
  });

  it('is left to the rows when it was made before the first sync, which is over by then', async () => {
    mocks.rows = {};
    mocks.offset = null;
    await load();
    mocks.send.mockReset();
    lose();
    mocks.send.mockResolvedValue(applied);
    ignore(create('2', 'Garden'));
    await vi.waitFor(() =>
      expect([...mocks.stored.values()].map((value) => JSON.parse(value).retryCount)).toEqual([1]),
    );
    // Another tab has saved rows, which may be from after it was deleted again.
    mocks.offset = '20_0';
    await load();
    await isTaken();
    expect(mocks.taken.size).toBe(0);
    await vi.waitFor(() => expect(names()).toEqual([]));
  });

  it('is not brought back when it streamed and was deleted before the answer came', async () => {
    await loseGarden();
    await streams('tags', '12_0', inserted(7));
    await streams('tags', '13_0', deleted(8));
    await sendAgain();
    await vi.waitFor(() => expect(names()).toEqual(['Kitchen']));
    await vi.waitFor(() => expect(mocks.taken.size).toBe(0));
  });

  it('is left to the rows of a page that starts further along, which may have it', async () => {
    await loseGarden();
    // Another tab has saved it.
    mocks.rows = { tags: [kitchen, garden] };
    mocks.offset = '20_0';
    await load();
    await isTaken();
    expect(mocks.taken.size).toBe(0);
    expect(names()).toEqual(['Kitchen', 'Garden']);
    // Its transaction is never heard of here, and must not be waited for.
    await streams('tags', '21_0', deleted(30));
    expect(names()).toEqual(['Kitchen']);
  });

  it('is left to the rows after the answer of an older server', async () => {
    await loseGarden();
    mocks.send.mockResolvedValue(done);
    await sendAgain();
    await vi.waitFor(() => expect(names()).toEqual(['Kitchen']));
    expect(mocks.taken.size).toBe(0);
  });

  it('is sent as an older version queued it, and left to the rows', async () => {
    await loseGarden();
    const [[key, value] = ['', '']] = mocks.stored;
    const queued = JSON.parse(value);
    // The places are all that is new in it, so an older version reads what this one queues.
    expect(queued.metadata).toEqual({ places: { tags: { handle: 'log', offset: '10_0' } } });
    mocks.stored.set(key, JSON.stringify({ ...queued, metadata: {} }));
    await load();
    await isTaken();
    expect(mocks.send.mock.calls[1]).toEqual(mocks.send.mock.calls[0]);
    await vi.waitFor(() => expect(names()).toEqual(['Kitchen']));
    expect(mocks.taken.size).toBe(0);
  });

  it('does not hold up what is queued behind it', async () => {
    await loseGarden();
    ignore(create('3', 'Attic'));
    await sendAgain();
    expect(sent()).toEqual(['create Garden', 'create Garden', 'create Attic']);
  });

  it('is kept in every part of a write that one transaction changed again since', async () => {
    mocks.rows = { tags: [kitchen] };
    await load();
    mocks.send.mockReset().mockResolvedValueOnce(applied);
    lose();
    mocks.send.mockResolvedValueOnce(applied).mockRejectedValue(new TypeError('Failed to fetch'));
    ignore(
      collections.write(() => {
        for (const [id, name] of [
          ['2', 'Garden'],
          ['3', 'Attic'],
          ['4', 'Cellar'],
        ] as const)
          collections.tagsCollection.insert(sampleTag(id, name));
      }),
    );
    await vi.waitFor(() => expect(mocks.taken.size).toBe(1));
    await vi.advanceTimersByTimeAsync(10_000);
    await vi.waitFor(() => expect(mocks.taken.size).toBe(2));
    await load();
    expect(names()).toEqual(['Kitchen', 'Garden', 'Attic', 'Cellar']);
  });

  const bounce = {
    id: garden.id,
    trackerId: sheets,
    completedAt: '2026-11-01T09:00:00.000Z',
    timeKnown: true,
    completedOn: '2026-11-01',
    zone: 'UTC',
    dueOn: null,
    outsideWindow: false,
    initial: false,
    kind: 'complete',
    note: null,
    completedBy: 'user-1',
    createdAt: '2026-11-01T09:00:00.000Z',
  } as const;

  it('is not brought back when the phone had sent it before the device’s rows were read', async () => {
    // They have it, so its transaction never streams to this page.
    mocks.rows = { completions: [bounce] };
    let read = () => {};
    mocks.loading = new Promise((resolve) => {
      read = resolve;
    });
    await load();
    mocks.send.mockReset().mockResolvedValue(applied);
    ignore(collections.write(() => collections.completionsCollection.insert(bounce)));
    await vi.waitFor(() => expect(mocks.send).toHaveBeenCalled());
    read();
    await isTaken();
    expect(mocks.taken.size).toBe(0);
    await streams('completions', '12_0', {
      table: 'completions',
      id: bounce.id,
      value: { id: bounce.id },
      txids: [8],
      operation: 'delete',
    });
    expect(collections.completionsCollection.size).toBe(0);
  });

  it.each([
    // The named transaction can be a later one, which another change to the neighbor came before.
    ['leaves a Bounce’s neighbor to the rows', 'insert', null],
    // An undo is only ever named by its own.
    ['keeps what an undo did to its neighbor', 'delete', '2026-11-15'],
  ] as const)('%s', async (_, type, dueOn) => {
    const neighbor = { ...bounce, id: kitchen.id };
    mocks.rows = { completions: type === 'insert' ? [neighbor] : [neighbor, bounce] };
    await load();
    mocks.send.mockReset();
    lose();
    mocks.send.mockResolvedValue(applied);
    ignore(
      collections.write(() => {
        if (type === 'insert') collections.completionsCollection.insert(bounce);
        else collections.completionsCollection.delete(bounce.id);
        collections.completionsCollection.update(neighbor.id, (draft) => {
          draft.dueOn = '2026-11-15';
        });
      }),
    );
    await vi.waitFor(() => expect(mocks.stored.size).toBe(1));
    await sendAgain();
    await load();
    expect(collections.completionsCollection.has(bounce.id)).toBe(type === 'insert');
    expect(collections.completionsCollection.get(neighbor.id)?.dueOn).toBe(dueOn);
  });

  it('stays undone after an undo, also after a reload', async () => {
    mocks.rows = { completions: [bounce] };
    await load();
    mocks.send.mockReset();
    lose();
    mocks.send.mockResolvedValue(applied);
    ignore(collections.write(() => collections.completionsCollection.delete(bounce.id)));
    await vi.waitFor(() => expect(mocks.stored.size).toBe(1));
    await sendAgain();
    expect(collections.completionsCollection.size).toBe(0);
    await load();
    expect(collections.completionsCollection.size).toBe(0);
  });
});

describe('what waits behind a change that is discarded', () => {
  const id = (last: string) => `019bd4c0-0000-7000-8000-0000000000${last}`;
  const [attic, shelf, garden, bed] = [id('d1'), id('d2'), id('d3'), id('d4')];
  const [tap, ring] = [id('c1'), id('e1')];
  const at = tracker.createdAt;
  const tagRow = (tagId: string, name: string, fields: object = {}) => ({
    ...sampleTag('1', name),
    id: tagId,
    position: null,
    ...fields,
  });
  const bounce = {
    id: tap,
    trackerId: sheets,
    completedAt: at,
    timeKnown: true,
    completedOn: '2026-01-01',
    zone: 'UTC',
    dueOn: null,
    outsideWindow: false,
    initial: false,
    kind: 'complete' as const,
    note: null,
    completedBy: 'user-1',
    createdAt: at,
  };
  const reminder = {
    id: ring,
    userId: 'user-1',
    trackerId: sheets,
    kind: 'due' as const,
    daysBefore: 1,
    time: '09:00',
    repeatDaily: false,
    snoozedUntil: null,
    snoozedFor: null,
    firedAt: null,
    createdAt: at,
    updatedAt: at,
  };
  const make = (mutate: () => void, metadata?: Parameters<typeof collections.write>[1]) => {
    const made = collections.write(mutate, metadata);
    ignore(made);
    return made.id;
  };
  const isRefused = () => {
    throw new errors.ApiError(403, 'Forbidden');
  };

  /** What the server has, which refuses what its routes refuse. A proxy keeps the first change. */
  let has: Set<string>;
  function serve(...rows: string[]) {
    has = new Set(rows);
    mocks.send.mockReset().mockImplementation(async (what: string, ...args: unknown[]) => {
      if (blockedFirst) return isRefused();
      const missing = () => {
        throw new errors.ApiError(404, '{"error":"Not found"}', true);
      };
      const [first, second] = args as [string | { id: string }, string | { id: string }];
      const body = (typeof first === 'object' ? first : second) as Record<string, string>;
      if (what.startsWith('create ') || what === 'add tag') {
        const names = [body?.parentId, body?.trackerId, what === 'add tag' ? body?.tagId : null];
        if (typeof first === 'string') names.push(first);
        if (names.some((name) => name && !has.has(name))) return missing();
        if (body?.id) has.add(body.id);
      } else if (what.startsWith('update ') && what !== 'update settings') {
        const named = typeof first === 'string' && !first.startsWith('0') ? undefined : first;
        if (typeof named === 'string' && !has.has(named)) return missing();
      }
      return done;
    });
  }
  let blockedFirst = true;
  beforeEach(() => {
    blockedFirst = true;
    serve();
    serverIsThere();
  });
  afterEach(() => vi.unstubAllGlobals());

  const blockedId = () => status.getSyncStatus().blocked?.id;
  /** Discards as its user does, who has read what goes with it. */
  async function discard(write: string) {
    await vi.waitFor(() => expect(blockedId()).toBe(write));
    blockedFirst = false;
    mocks.send.mockClear();
    const { ids, text } = collections.whatNeeds(write);
    // The try before it is dropped is refused as the others were.
    mocks.send.mockImplementationOnce(async () => isRefused());
    window.dispatchEvent(new Event('online'));
    await collections.discardBlockedWrite(write, ids);
    await vi.waitFor(() => expect(mocks.stored.size).toBe(0));
    return text;
  }
  const requests = () => mocks.send.mock.calls.slice(1);

  it('goes too where it is about a new tracker, and says so before', async () => {
    const { trackersCollection, completionsCollection, trackerTagsCollection } = collections;
    const write = make(() => trackersCollection.insert(tracker));
    make(() =>
      trackersCollection.update(sheets, (row) => {
        row.name = 'Linen';
      }),
    );
    make(() => completionsCollection.insert(bounce));
    make(() => collections.remindersCollection.insert(reminder));
    make(() => collections.tagsCollection.insert(tagRow(garden, 'Garden')));
    make(() => trackerTagsCollection.insert({ trackerId: sheets, tagId: garden }));
    const text = await discard(write);
    expect(requests()).toEqual([['create Garden', expect.anything()]]);
    expect(mocks.toast).not.toHaveBeenCalled();
    expect(trackersCollection.size + completionsCollection.size).toBe(0);
    expect(trackerTagsCollection.size + collections.remindersCollection.size).toBe(0);
    expect(status.getSyncStatus()).toMatchObject({ pending: 0, blocked: null });
    expect(text).toBe(
      'later changes to it, Bounce of “Linen”, Reminder for “Linen” and Tag “Garden” on “Linen”',
    );
  });

  it('goes too under a new tag, at any depth, and the trackers keep the tag they had', async () => {
    const tagged = { ...tracker, primaryTagId: garden };
    mocks.rows = {
      tags: [tagRow(garden, 'Garden')],
      trackers: [tagged],
    };
    await load();
    serve(garden, sheets);
    const { tagsCollection, trackersCollection } = collections;
    await vi.waitFor(() => expect(trackersCollection.size).toBe(1));
    const write = make(() => tagsCollection.insert(tagRow(attic, 'Attic')));
    make(() => tagsCollection.insert(tagRow(shelf, 'Shelf', { parentId: attic })));
    make(() => tagsCollection.insert(tagRow(bed, 'Box', { parentId: shelf })));
    make(() =>
      trackersCollection.update(sheets, (row) => {
        row.primaryTagId = bed;
        row.name = 'Linen';
      }),
    );
    make(() =>
      trackersCollection.insert({ ...tracker, id: ring, name: 'Lamp', primaryTagId: attic }),
    );
    const text = await discard(write);
    expect(requests()).toEqual([
      ['update tracker', sheets, { name: 'Linen' }],
      ['create Lamp', expect.objectContaining({ primaryTagId: null })],
    ]);
    expect(mocks.toast).not.toHaveBeenCalled();
    expect(names()).toEqual(['Garden']);
    expect(text).toBe('Tag “Shelf”, Tag “Box”, Tag “Box” on “Linen” and Tag “Attic” on “Lamp”');
  });

  /** A blocked tracker, a Bounce of it, and a write that also changes another one. */
  async function queueSome() {
    const lamp = { ...tracker, id: bed, name: 'Lamp' };
    mocks.rows = { trackers: [lamp] };
    await load();
    serve(bed);
    const { trackersCollection, completionsCollection } = collections;
    await vi.waitFor(() => expect(trackersCollection.size).toBe(1));
    const write = make(() => trackersCollection.insert(tracker));
    make(() => completionsCollection.insert(bounce));
    make(() =>
      trackersCollection.update([sheets, bed], (rows) => {
        for (const row of rows) row.priority = 'high';
      }),
    );
    await vi.waitFor(() => expect(blockedId()).toBe(write));
    await vi.waitFor(() => expect(mocks.stored.size).toBe(3));
    return write;
  }
  const shown = () => ({
    trackers: [...collections.trackersCollection.values()].map(({ name, priority }) =>
      [name, priority].join(' '),
    ),
    completions: collections.completionsCollection.size,
  });
  const all = { trackers: ['Lamp high', 'Bed sheets high'], completions: 1 };

  it.each(['before', 'after'])(
    'is all there or all gone if the page closes %s the device has done it',
    async (when) => {
      const write = await queueSome();
      const { ids } = collections.whatNeeds(write);
      if (when === 'before') mocks.storing = new Promise(() => {});
      void collections.discardBlockedWrite(write, ids);
      if (when === 'before') await vi.advanceTimersByTimeAsync(100);
      else await vi.waitFor(() => expect(mocks.stored.size).toBe(1));
      await load();
      mocks.storing = Promise.resolve();
      if (when === 'before') {
        expect(shown()).toEqual(all);
        await vi.waitFor(() => expect(blockedId()).toBe(write));
        return;
      }
      expect(shown()).toEqual({ trackers: ['Lamp high'], completions: 0 });
      await vi.waitFor(() => expect(blockedId()).toBeTruthy());
      blockedFirst = false;
      mocks.send.mockClear();
      window.dispatchEvent(new Event('online'));
      await vi.waitFor(() => expect(mocks.stored.size).toBe(0));
      expect(mocks.send.mock.calls).toEqual([['update tracker', bed, { priority: 'high' }]]);
      expect(mocks.toast).not.toHaveBeenCalled();
    },
  );

  it('stays with it when the device cannot take them out of the outbox', async () => {
    const write = await queueSome();
    const { ids, text } = collections.whatNeeds(write);
    expect(text).toBe('Bounce of “Bed sheets” and later changes to it');
    const before = new Map(mocks.stored);
    const failing = Promise.reject(new DOMException('Lost', 'UnknownError'));
    failing.catch(() => {});
    mocks.storing = failing;
    await expect(collections.discardBlockedWrite(write, ids)).rejects.toThrow('Lost');
    mocks.storing = Promise.resolve();
    expect(shown()).toEqual(all);
    expect([...mocks.stored.keys()]).toEqual([...before.keys()]);
    expect(status.getSyncStatus()).toMatchObject({ pending: 3, blocked: { id: write } });
    // They are still sent if it gets through after all.
    blockedFirst = false;
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(mocks.stored.size).toBe(0));
    expect(sent().slice(-4)).toEqual([
      'create Bed sheets',
      'create completion',
      'update tracker',
      'update tracker',
    ]);
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it('is not discarded before its user has been told of it', async () => {
    const write = await queueSome();
    const { ids } = collections.whatNeeds(write);
    make(() => collections.remindersCollection.insert(reminder));
    await vi.waitFor(() => expect(mocks.stored.size).toBe(4));
    const more = await collections.discardBlockedWrite(write, ids);
    expect(more?.text).toBe(
      'Bounce of “Bed sheets”, later changes to it and Reminder for “Bed sheets”',
    );
    expect(shown()).toEqual(all);
    expect(mocks.stored.size).toBe(4);
    expect(await collections.discardBlockedWrite(write, more?.ids)).toBeNull();
    expect(shown()).toEqual({ trackers: ['Lamp high'], completions: 0 });
    expect(collections.remindersCollection.size).toBe(0);
  });

  /**
   * Has the next try of a blocked write end: refused, and that stored. The one after it is two seconds
   * away at least. A discard also waits for a try under way, without a limit if storing how that went
   * never ends (BOU-169).
   */
  async function untilTried(write: string) {
    const tries = () => Number(JSON.parse(mocks.stored.get(`tx:${write}`) ?? '').retryCount);
    // After the first it would be only one second.
    const before = Math.max(tries(), 1);
    while (tries() <= before) await vi.advanceTimersByTimeAsync(100);
  }

  it('also not while the device is still storing one that needs it', async () => {
    const write = await queueSome();
    const { ids } = collections.whatNeeds(write);
    await untilTried(write);
    let store = () => {};
    mocks.storing = new Promise((resolve) => {
      store = resolve;
    });
    make(() => collections.remindersCollection.insert(reminder));
    const discarding = collections.discardBlockedWrite(write, ids);
    await vi.advanceTimersByTimeAsync(1000);
    store();
    expect((await discarding)?.text).toContain('Reminder for “Bed sheets”');
    expect(shown()).toEqual(all);
    // One that takes too long is reported, and nothing is discarded.
    await untilTried(write);
    mocks.storing = new Promise(() => {});
    make(() =>
      collections.trackersCollection.update(sheets, (row) => {
        row.name = 'Linen';
      }),
    );
    const failing = expect(collections.discardBlockedWrite(write, ids)).rejects.toThrow('stored');
    await vi.advanceTimersByTimeAsync(6000);
    await failing;
    expect(blockedId()).toBe(write);
    mocks.storing = Promise.resolve();
  });

  it('names a tag that was deleted since', async () => {
    const tags = [tagRow(attic, 'Garden'), tagRow(shelf, 'Shed', { parentId: attic })];
    mocks.rows = { tags };
    await load();
    await vi.waitFor(() => expect(collections.tagsCollection.size).toBe(2));
    const write = make(() =>
      collections.tagsCollection.update(shelf, (row) => {
        row.parentId = null;
      }),
    );
    make(() => collections.tagsCollection.delete(attic), { deleteTagBranch: attic });
    await vi.waitFor(() => expect(blockedId()).toBe(write));
    expect(collections.whatNeeds(write).text).toBe('Deletion of tag “Garden”');
  });

  it('is gone at once without a connection, and the rest goes once there is one', async () => {
    const write = await queueSome();
    const { ids } = collections.whatNeeds(write);
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await collections.discardBlockedWrite(write, ids);
    expect(shown()).toEqual({ trackers: ['Lamp high'], completions: 0 });
    expect(mocks.stored.size).toBe(1);
    expect(status.getSyncStatus().pending).toBe(1);
    onLine.mockReturnValue(true);
    blockedFirst = false;
    mocks.send.mockClear();
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(mocks.stored.size).toBe(0));
    expect(mocks.send.mock.calls).toEqual([['update tracker', bed, { priority: 'high' }]]);
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it('is shown and kept where it changes the settings, whose row the first change made', async () => {
    const settings = {
      userId: 'user-1',
      showHomeFreshness: false,
      sound: true,
      snoozeMinutes: 30,
      reminderTimes: null,
      createdAt: at,
      updatedAt: at,
    };
    const { userSettingsCollection } = collections;
    const write = make(() => userSettingsCollection.insert(settings));
    make(() =>
      userSettingsCollection.update('user-1', (row) => {
        row.snoozeMinutes = 60;
      }),
    );
    await vi.waitFor(() => expect(mocks.stored.size).toBe(2));
    expect(collections.whatNeeds(write)).toEqual({ ids: [], text: '' });
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await collections.discardBlockedWrite(write);
    expect(userSettingsCollection.get('user-1')).toMatchObject({
      showHomeFreshness: true,
      snoozeMinutes: 60,
    });
  });
});

describe('what is under a tracker', () => {
  const id = (last: string) => `019bd4c0-0000-7000-8000-0000000000${last}`;
  const [quick, tap, next] = [id('b1'), id('c1'), id('c2')];
  const tag = {
    id: quick,
    name: 'Quick',
    parentId: null,
    icon: null,
    color: null,
    position: null,
    createdAt: tracker.createdAt,
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
  const completion = (completionId: string, day: string) => ({
    id: completionId,
    trackerId: sheets,
    completedAt: `${day}T09:00:00.000Z`,
    timeKnown: true,
    completedOn: day,
    zone: 'UTC',
    dueOn: null,
    outsideWindow: false,
    initial: false,
    note: null,
    completedBy: 'user-1',
    createdAt: `${day}T09:00:00.000Z`,
  });

  /** Makes everything offline, so that it is all queued, and loads the page again. */
  async function queueAll() {
    mocks.send.mockRejectedValue(new TypeError('Failed to fetch'));
    const { trackersCollection, tagsCollection, trackerTagsCollection, completionsCollection } =
      collections;
    const inOrder = [
      () => {
        trackersCollection.insert(tracker);
        completionsCollection.insert(completion(tap, '2026-11-01'));
      },
      () => tagsCollection.insert(tag),
      () => trackerTagsCollection.insert({ trackerId: sheets, tagId: quick }),
      () => {
        completionsCollection.insert(completion(next, '2026-11-20'));
        // What another completion's change gave it: shown, and not sent.
        completionsCollection.update(tap, (draft) => {
          draft.dueOn = '2026-11-15';
        });
      },
      () =>
        completionsCollection.update(tap, (draft) => {
          Object.assign(draft, { completedOn: '2026-11-02', dueOn: '2026-11-09', note: 'Late' });
          draft.completedAt = '2026-11-02T09:00:00.000Z';
        }),
      () =>
        trackersCollection.update(sheets, (draft) => {
          draft.deletedAt = '2026-11-30T09:00:00.000Z';
        }),
      () => trackerTagsCollection.delete(`${sheets}:${quick}`),
      () => completionsCollection.delete(next),
      () => tagsCollection.delete(quick),
      () => trackersCollection.delete(sheets),
    ];
    for (const mutate of inOrder) ignore(collections.write(mutate));
    await vi.waitFor(() => expect(mocks.stored.size).toBe(inOrder.length));
  }

  describe('is named when something in front of the server refuses it', () => {
    const label = () => status.getSyncStatus().blocked?.label;
    beforeEach(() => {
      serverIsThere();
      mocks.send.mockRejectedValue(new errors.ApiError(403, 'Forbidden'));
    });
    afterEach(() => vi.unstubAllGlobals());

    it('by what was refused, with how many more go with it', async () => {
      ignore(
        collections.write(() => {
          collections.trackersCollection.insert(tracker);
          collections.trackerTagsCollection.insert({ trackerId: sheets, tagId: quick });
          collections.completionsCollection.insert(completion(tap, '2026-11-01'));
        }),
      );
      await vi.waitFor(() => expect(label()).toBe('Tracker “Bed sheets” and 2 more'));
      // What gets through is no longer part of it.
      mocks.send.mockResolvedValueOnce({ txid: 1 });
      window.dispatchEvent(new Event('online'));
      await vi.waitFor(() => expect(label()).toBe('Tags of “Bed sheets” and 1 more'));
    });

    it.each([
      ['complete', 'Bounce of “Bed sheets”'],
      ['use', 'Use of “Bed sheets”'],
    ] as const)('without what the server does by itself (%s)', async (kind, name) => {
      mocks.rows = { trackers: [tracker], completions: [completion(tap, '2026-11-01')] };
      await load();
      ignore(
        collections.write(() => {
          collections.completionsCollection.insert({ ...completion(next, '2026-11-20'), kind });
          collections.completionsCollection.update(tap, (draft) => {
            draft.dueOn = '2026-11-15';
          });
        }),
      );
      await vi.waitFor(() => expect(label()).toBe(name));
    });
  });

  it('is sent to that tracker, in order, with only what the server takes', async () => {
    await queueAll();
    mocks.send.mockReset().mockResolvedValue(done);
    // All of it from what the outbox kept.
    await load();
    await vi.waitFor(() => expect(mocks.stored.size).toBe(0));
    const { deletedAt, createdAt, updatedAt, ...created } = tracker;
    const logged = (completionId: string, day: string) => ({
      id: completionId,
      completedAt: `${day}T09:00:00.000Z`,
      timeKnown: true,
      completedOn: day,
      zone: 'UTC',
      initial: false,
      // Queued without a kind, as before uses: it is the tracker done.
      kind: 'complete',
      note: null,
    });
    const { id: _, initial: __, kind: ___, ...moved } = logged(tap, '2026-11-02');
    expect(mocks.send.mock.calls).toEqual([
      ['create Bed sheets', created],
      ['create completion', sheets, logged(tap, '2026-11-01')],
      [
        'create Quick',
        { id: quick, name: 'Quick', parentId: null, icon: null, color: null, position: null },
      ],
      ['add tag', sheets, { tagId: quick }],
      ['create completion', sheets, logged(next, '2026-11-20')],
      ['update completion', sheets, tap, { ...moved, note: 'Late' }],
      ['update tracker', sheets, { deleted: true }],
      ['remove tag', sheets, quick],
      ['remove completion', sheets, next],
      [`delete ${quick}`],
      ['remove tracker', sheets],
    ]);
    expect(mocks.toast).not.toHaveBeenCalled();
  });
});

describe('a reminder', () => {
  const reminder = {
    id: '019bd4c0-0000-7000-8000-0000000000d1',
    trackerId: '019bd4c0-0000-7000-8000-0000000000a1',
    userId: 'user-1',
    kind: 'once' as const,
    localAt: '2026-12-05T17:00',
    timeZone: 'Europe/Berlin',
    setOn: '2026-12-02',
    setAt: '2026-12-02T08:00:00.000Z',
    snoozedUntil: null,
    snoozedFor: null,
    firedAt: null,
    createdAt: '2026-12-02T08:00:00.000Z',
    updatedAt: '2026-12-02T08:00:00.000Z',
  };

  it('is queued offline and sent in order, with only what the server takes', async () => {
    mocks.send.mockRejectedValue(new TypeError('Failed to fetch'));
    const { remindersCollection, write } = collections;
    const inOrder = [
      () => remindersCollection.insert(reminder),
      () =>
        remindersCollection.update(reminder.id, (draft) => {
          Object.assign(draft, {
            localAt: '2026-12-06T08:00',
            setOn: '2026-12-03',
            setAt: '2026-12-03T08:00:00.000Z',
          });
        }),
      () =>
        remindersCollection.update(reminder.id, (draft) => {
          draft.snoozedUntil = '2026-12-06T08:30:00.000Z';
        }),
      () => remindersCollection.delete(reminder.id),
    ];
    for (const mutate of inOrder) ignore(write(mutate));
    await vi.waitFor(() => expect(mocks.stored.size).toBe(inOrder.length));
    mocks.send.mockReset().mockResolvedValue(done);
    await load();
    await vi.waitFor(() => expect(mocks.stored.size).toBe(0));
    const { id, trackerId, kind, localAt, timeZone, setOn } = reminder;
    expect(mocks.send.mock.calls).toEqual([
      ['create reminder', { id, trackerId, kind, localAt, timeZone, setOn }],
      ['update reminder', id, { localAt: '2026-12-06T08:00', timeZone, setOn: '2026-12-03' }],
      ['update reminder', id, { snoozedUntil: '2026-12-06T08:30:00.000Z', snoozedFor: null }],
      ['remove reminder', id],
    ]);
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it('snoozed from a notification is sent where only a later snooze is taken', async () => {
    mocks.send.mockRejectedValue(new TypeError('Failed to fetch'));
    const { remindersCollection, write } = collections;
    const ringAt = '2026-12-05T17:00:00.000Z';
    ignore(write(() => remindersCollection.insert(reminder)));
    ignore(
      write(
        () =>
          remindersCollection.update(reminder.id, (draft) => {
            draft.snoozedUntil = '2026-12-05T17:30:00.000Z';
          }),
        { notificationSnooze: { ringAt } },
      ),
    );
    await vi.waitFor(() => expect(mocks.stored.size).toBe(2));
    mocks.send.mockReset().mockResolvedValue(done);
    await load();
    await vi.waitFor(() => expect(mocks.stored.size).toBe(0));
    expect(mocks.send.mock.calls.slice(1)).toEqual([
      [
        'notification snooze',
        reminder.id,
        { until: '2026-12-05T17:30:00.000Z', snoozedFor: null, ringAt },
      ],
    ]);
  });
});

describe('the user’s settings', () => {
  const times = { createdAt: '2026-12-02T08:00:00.000Z', updatedAt: '2026-12-02T08:00:00.000Z' };
  const settings = {
    userId: 'user-1',
    showHomeFreshness: true,
    sound: true,
    snoozeMinutes: 30,
    reminderTimes: null,
    ...times,
  };

  it('are made with only what differs from the defaults, then changed field by field', async () => {
    mocks.send.mockRejectedValue(new TypeError('Failed to fetch'));
    const { userSettingsCollection, write } = collections;
    const inOrder = [
      () => userSettingsCollection.insert({ ...settings, showHomeFreshness: false }),
      () =>
        userSettingsCollection.update('user-1', (draft) => {
          draft.snoozeMinutes = 60;
        }),
      () =>
        userSettingsCollection.update('user-1', (draft) => {
          draft.showHomeFreshness = true;
        }),
    ];
    for (const mutate of inOrder) ignore(write(mutate));
    await vi.waitFor(() => expect(mocks.stored.size).toBe(inOrder.length));
    mocks.send.mockReset().mockResolvedValue(done);
    await load();
    await vi.waitFor(() => expect(mocks.stored.size).toBe(0));
    expect(mocks.send.mock.calls).toEqual([
      ['update settings', { showHomeFreshness: false }],
      ['update settings', { snoozeMinutes: 60 }],
      ['update settings', { showHomeFreshness: true }],
    ]);
    expect(mocks.toast).not.toHaveBeenCalled();
  });
});

it('shows a first settings change over the row another device had made', async () => {
  const theirs = {
    userId: 'user-1',
    showHomeFreshness: true,
    sound: false,
    snoozeMinutes: 30,
    reminderTimes: null,
    createdAt: '2026-12-01T08:00:00.000Z',
    updatedAt: '2026-12-01T08:00:00.000Z',
  };
  mocks.rows = {};
  await load();
  mocks.send.mockReset().mockResolvedValue({ txid: 7 });
  // With the defaults, for want of a row.
  ignore(
    collections.write(() =>
      collections.userSettingsCollection.insert({ ...theirs, sound: true, snoozeMinutes: 60 }),
    ),
  );
  await vi.waitFor(() => expect(mocks.taken.size).toBe(1));
  mocks.rows = { userSettings: [theirs] };
  await load();
  expect(collections.userSettingsCollection.get('user-1')).toMatchObject({
    sound: false,
    snoozeMinutes: 60,
  });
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

  it('is known to be lost when it could not be stored', async () => {
    mocks.send.mockReturnValue(new Promise(() => {}));
    mocks.asked.mockReturnValueOnce(undefined).mockImplementation(() => {
      throw new DOMException('Full', 'QuotaExceededError');
    });
    const lost = create('1', 'Kitchen');
    await expect(lost.isPersisted.promise).rejects.toThrow('Full');
    await vi.waitFor(() => expect(collections.isWriteStored(lost.id)).toBe(true));
    expect(collections.isWriteLost(lost.id)).toBe(true);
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
    finish({ txid: 7 });
    await vi.waitFor(() => expect(status.getSyncStatus().pending).toBe(0));
    expect(closing()).toBe(false);
  });

  it.each([
    ['sign-in', { signedOut: true }],
    ['an update', { incompatibility: 'client-too-old' }],
  ] as const)('is lost for %s only with a yes, where nothing can store it', async (_, waitsFor) => {
    mocks.durable = false;
    await load();
    mocks.send.mockRejectedValue(new TypeError('Failed to fetch'));
    ignore(create('1', 'Kitchen'));
    await vi.waitFor(() => expect(sent()).toHaveLength(1));
    status.updateSyncStatus(waitsFor);
    const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    vi.stubGlobal('confirm', confirm);
    await expect(collections.waitForPendingWritesStored()).rejects.toThrow('only on this page');
    expect(closing()).toBe(true);
    await collections.waitForPendingWritesStored();
    expect(closing()).toBe(false);
    expect(confirm).toHaveBeenCalledTimes(2);
    vi.unstubAllGlobals();
  });
});

describe('deleting what the page has open of an account that signs out', () => {
  beforeEach(async () => {
    mocks.rows = {};
    await load();
  });

  it('takes its database and its outbox', async () => {
    await mocks.clear(async () => true);
    expect(mocks.destroyed.sort()).toEqual(['database', 'outbox']);
  });

  it('leaves both once the account has signed in again', async () => {
    mocks.stored.set('tx:old', '{}');
    // While this page was at the old changes. The new session has queued one by then.
    await mocks.clear(async () => {
      mocks.stored.set('tx:new', '{}');
      return false;
    });
    expect([...mocks.stored.keys()]).toEqual(['tx:new']);
    expect(mocks.destroyed).toEqual([]);
  });
});
