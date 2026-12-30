import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { API_PROTOCOL_HEADER, SUPPORTED_API_PROTOCOLS } from '@bounce/shared';
import type { PersistedTx } from '@tanstack/db-sqlite-persistence-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  countQueuedWrites,
  createOnlineDetector,
  deleteLocalDatabase,
  isInUse,
  openLocalDatabase,
  openOutbox,
} from './localStore';
import { updateSyncStatus } from './syncStatus';

const mocks = vi.hoisted(() => ({ open: vi.fn(), back: () => {} }));
vi.mock('./compatibility', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./compatibility')>()),
  onServerBack: (listener: () => void) => {
    mocks.back = listener;
    return () => {
      mocks.back = () => {};
    };
  },
}));
vi.mock('@tanstack/browser-db-sqlite-persistence', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/browser-db-sqlite-persistence')>()),
  openBrowserWASQLiteOPFSDatabase: mocks.open,
}));

afterEach(() => vi.restoreAllMocks());

const goesOn = async () => true;

function useSqlite() {
  const sqlite = new DatabaseSync(':memory:');
  mocks.open.mockImplementation(async () => ({
    execute: async <T>(sql: string, params: readonly unknown[] = []): Promise<readonly T[]> => {
      // The real one answers from a worker, so tabs take turns by statement.
      await new Promise((resolve) => setTimeout(resolve));
      try {
        return sqlite.prepare(sql).all(...(params as SQLInputValue[])) as T[];
      } catch (error) {
        // The real OPFS worker serializes SQLite errors and creates an Error in this realm.
        throw new Error(String(error));
      }
    },
    close: () => sqlite.close(),
  }));
  let saving: Promise<unknown> = Promise.resolve();
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: {
      request: (name: string, options: unknown, callback = options as () => Promise<unknown>) => {
        // A leader holds its lock for as long as the page lives.
        if (!name.endsWith(':save')) return callback();
        saving = saving.catch(() => {}).then(callback);
        return saving;
      },
    },
  });
  Object.defineProperty(navigator, 'storage', {
    configurable: true,
    value: { getDirectory: async () => ({ keys: async function* () {} }) },
  });
  return sqlite;
}

it('resyncs an upgraded collection without resetting other collections during leadership', async () => {
  const sqlite = useSqlite();
  const local = await openLocalDatabase('schema-routing-test');
  expect(local).not.toBeNull();
  if (!local) throw new Error('Database failed to open');
  try {
    const resolve = local.persistence.resolvePersistenceForCollection;
    if (!resolve) throw new Error('Missing collection resolver');
    const homes = resolve({
      collectionId: 'homes',
      mode: 'sync-present',
      schemaVersion: 1,
    });
    const oldTags = resolve({
      collectionId: 'tags',
      mode: 'sync-present',
      schemaVersion: 1,
    });
    await oldTags.adapter.applyCommittedTx('tags', {
      txId: 'old-tags-note',
      term: 1,
      seq: 1,
      rowVersion: 1,
      mutations: [{ type: 'insert', key: 'tags', value: { id: 'tags' } }],
      collectionMetadataMutations: [
        { type: 'set', key: 'electric:resume', value: { handle: 'old-shape', offset: '0_inf' } },
      ],
    });
    const tags = resolve({
      collectionId: 'tags',
      mode: 'sync-present',
      schemaVersion: 2,
    });
    await homes.adapter.applyCommittedTx('homes', {
      txId: 'saved-note',
      term: 1,
      seq: 1,
      rowVersion: 1,
      mutations: [{ type: 'insert', key: 'note', value: { id: 'note', text: 'Keep offline' } }],
    });
    await tags.adapter.getStreamPosition?.('tags');
    expect(await tags.adapter.loadCollectionMetadata?.('tags')).toEqual([]);
    expect(await tags.adapter.scanRows?.('tags')).toEqual([]);

    // Leadership reads the stream position through the coordinator, rather than the
    // collection's direct adapter. The previous wiring used tags' version here.
    homes.coordinator?.subscribe('homes', () => {});
    tags.coordinator?.subscribe('tags', () => {});
    await vi.waitFor(() => {
      expect(homes.coordinator?.isLeader('homes')).toBe(true);
      expect(tags.coordinator?.isLeader('tags')).toBe(true);
    });
    expect(await homes.adapter.scanRows?.('homes')).toEqual([
      expect.objectContaining({ key: 'note', value: { id: 'note', text: 'Keep offline' } }),
    ]);
    expect(
      sqlite
        .prepare(
          'SELECT collection_id, schema_version FROM collection_registry ORDER BY collection_id',
        )
        .all(),
    ).toEqual([
      { collection_id: 'homes', schema_version: 1 },
      { collection_id: 'tags', schema_version: 2 },
    ]);
  } finally {
    await local.destroy(goesOn);
  }
});

describe('saving rows from several tabs', () => {
  const resume = (handle: string, offset: string, requiresTagState = false) => ({
    kind: 'resume' as const,
    handle,
    offset,
    shapeId: 'shape',
    updatedAt: 0,
    requiresTagState,
  });
  type Saved = { id: string; name: string };
  const put = (...rows: Saved[]): PersistedTx['mutations'] =>
    rows.map((value) => ({ type: 'update', key: value.id, value }));

  /** What one tab streams, saved the way the library saves it. */
  async function openTab(schemaVersion = 1) {
    const local = await openLocalDatabase('tabs-test');
    const adapter = local?.persistence.resolvePersistenceForCollection?.({
      collectionId: 'tags',
      mode: 'sync-present',
      schemaVersion,
    }).adapter;
    if (!adapter) throw new Error('Database failed to open');
    const position = await adapter.getStreamPosition?.('tags');
    let seq = position?.latestSeq ?? 0;
    const save = (
      state: ReturnType<typeof resume> | { kind: 'reset'; updatedAt: number },
      mutations: PersistedTx['mutations'] = [],
      truncate = false,
    ) => {
      seq += 1;
      return adapter.applyCommittedTx('tags', {
        txId: `${Math.random()}`,
        term: position?.latestTerm || 1,
        seq,
        rowVersion: seq,
        truncate,
        mutations,
        collectionMetadataMutations: [{ type: 'set', key: 'electric:resume', value: state }],
      });
    };
    return {
      local,
      save,
      snapshot: (state: ReturnType<typeof resume>, ...rows: Saved[]) =>
        save(state, put(...rows), true),
      rows: async () =>
        Object.fromEntries(
          ((await adapter.scanRows?.('tags')) ?? []).map(({ value }) => [value.id, value.name]),
        ),
      state: async () =>
        (await adapter.loadCollectionMetadata?.('tags'))?.find(
          ({ key }) => key === 'electric:resume',
        )?.value,
    };
  }
  const a = { id: 'a', name: 'A' };
  const b = { id: 'b', name: 'B' };
  const c = { id: 'c', name: 'C' };

  it('keeps what both saved when they numbered it alike', async () => {
    useSqlite();
    const one = await openTab();
    await one.snapshot(resume('h', '0_inf'), a);
    const two = await openTab();
    // The second tab's first answer brings more than the first's. Both are save number 2.
    await Promise.all([
      one.save(resume('h', '5_0'), put(b)),
      two.save(resume('h', '6_0'), put(b, c)),
    ]);
    expect(await one.rows()).toEqual({ a: 'A', b: 'B', c: 'C' });
    expect(await one.state()).toMatchObject({ offset: '6_0' });
  });

  it('does not let a slow tab put older rows or an older offset back', async () => {
    useSqlite();
    const fast = await openTab();
    await fast.snapshot(resume('h', '0_inf'), a);
    const slow = await openTab();
    await fast.save(resume('h', '5_0'), put({ id: 'a', name: 'A1' }));
    await fast.save(resume('h', '12_0'), put({ id: 'a', name: 'A2' }));
    await slow.save(resume('h', '5_0'), put({ id: 'a', name: 'A1' }));
    expect(await fast.rows()).toEqual({ a: 'A2' });
    expect(await fast.state()).toMatchObject({ offset: '12_0' });
    // Nor a snapshot it asked for earlier.
    await slow.snapshot(resume('h', '5_0'), { id: 'a', name: 'A1' });
    expect(await fast.rows()).toEqual({ a: 'A2' });
    // Once it has caught up it saves again.
    await slow.save(resume('h', '13_2'), put(b));
    await slow.save(resume('h', '13_10'), put(c));
    expect(await fast.rows()).toEqual({ a: 'A2', b: 'B', c: 'C' });
  });

  it('claims no rows past a save that failed, until it has them all again', async () => {
    const sqlite = useSqlite();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const tab = await openTab();
    await tab.snapshot(resume('h', '0_inf'), a);
    sqlite.exec('PRAGMA query_only = 1');
    await tab.save(resume('h', '5_0'), put(b));
    sqlite.exec('PRAGMA query_only = 0');
    expect(warn).toHaveBeenCalledOnce();
    await tab.save(resume('h', '6_0'), put(c));
    expect(await tab.rows()).toEqual({ a: 'A' });
    expect(await tab.state()).toMatchObject({ offset: '0_inf' });
    // Another tab that has them all carries on, and then so does this one.
    const other = await openTab();
    await other.save(resume('h', '7_0'), put(b, c));
    await tab.save(resume('h', '7_0'));
    await tab.save(resume('h', '8_0'), put({ id: 'a', name: 'A2' }));
    expect(await tab.rows()).toEqual({ a: 'A2', b: 'B', c: 'C' });
  });

  it('keeps a tab that streams an old log from adding to a new one', async () => {
    useSqlite();
    const old = await openTab();
    await old.snapshot(resume('old', '0_inf'), a);
    const tab = await openTab();
    await tab.save({ kind: 'reset', updatedAt: 0 });
    // Neither while the new rows are on their way nor once they are there.
    await old.save(resume('old', '5_0'), put(b));
    expect(await tab.state()).toMatchObject({ kind: 'reset' });
    await tab.snapshot(resume('new', '0_inf'), c);
    await old.save(resume('old', '9_0'), put(a));
    expect(await tab.rows()).toEqual({ c: 'C' });
    expect(await tab.state()).toMatchObject({ handle: 'new', offset: '0_inf' });
  });

  it('goes on saving in one tab after another closed before it had its snapshot', async () => {
    useSqlite();
    const tab = await openTab();
    await tab.snapshot(resume('h', '0_inf', true), a);
    // Every page starts such rows over, and this one gets no further.
    const closed = await openTab();
    await closed.save({ kind: 'reset', updatedAt: 0 });
    await tab.save(resume('h', '5_0', true), put(b));
    expect(await tab.rows()).toEqual({ a: 'A', b: 'B' });
    expect(await tab.state()).toMatchObject({ offset: '5_0' });
    // One that does get its snapshot neither puts rows back nor keeps the first from saving.
    const second = await openTab();
    await second.save({ kind: 'reset', updatedAt: 0 });
    await second.snapshot(resume('h', '4_0', true), a);
    await tab.save(resume('h', '6_0', true), put(c));
    await second.save(resume('h', '7_0', true), put({ id: 'a', name: 'A2' }));
    expect(await tab.rows()).toEqual({ a: 'A2', b: 'B', c: 'C' });
  });

  it('starts over where rows could have been resumed and turned out wrong', async () => {
    useSqlite();
    const tab = await openTab();
    await tab.snapshot(resume('h', '0_inf', false), a);
    await tab.save({ kind: 'reset', updatedAt: 0 });
    expect(await tab.state()).toMatchObject({ kind: 'reset' });
    // Nor is a reset left out that brings rows, which would be lost with it.
    for (const truncate of [false, true]) {
      await tab.snapshot(resume('h', '9_0', true), a);
      await tab.save({ kind: 'reset', updatedAt: 0 }, truncate ? [] : put(b), truncate);
      expect(await tab.state()).toMatchObject({ kind: 'reset' });
      expect(await tab.rows()).toEqual(truncate ? {} : { a: 'A', b: 'B' });
    }
  });

  it('keeps a tab of the previous version out of an upgraded collection', async () => {
    useSqlite();
    const previous = await openTab(1);
    await previous.snapshot(resume('v1', '0_inf'), a);
    const upgraded = await openTab(2);
    expect(await upgraded.rows()).toEqual({});
    await previous.save(resume('v1', '5_0'), put(b));
    expect(await upgraded.rows()).toEqual({});
    await upgraded.snapshot(resume('v2', '0_inf'), c);
    expect(await upgraded.rows()).toEqual({ c: 'C' });
  });

  it('does not tell other tabs what this one saved', async () => {
    useSqlite();
    const post = vi.spyOn(BroadcastChannel.prototype, 'postMessage');
    const { local } = await openTab();
    const coordinator = local?.persistence.coordinator;
    coordinator?.publish('tags', {
      v: 1,
      dbName: 'tabs-test',
      collectionId: 'tags',
      senderId: 'tab',
      ts: 0,
      payload: { type: 'tx:committed' },
    });
    expect(post).not.toHaveBeenCalled();
  });
});

describe('opening browser SQLite', () => {
  const failure = Object.assign(new Error('Directory not found'), { code: 'INTERNAL' });
  const storage = { getDirectory: async () => ({ keys: async function* () {} }) };

  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    mocks.open.mockReset().mockResolvedValue({ execute: async () => [] });
    const locks = new Map<string, Promise<unknown>>();
    vi.stubGlobal('navigator', {
      storage,
      locks: {
        request: (name: string, _options: unknown, run: () => Promise<unknown>) => {
          const turn = (locks.get(name) ?? Promise.resolve()).then(run, run);
          locks.set(name, turn);
          return turn;
        },
      },
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it('lets only one worker clean up temporary directories, even across accounts', async () => {
    const request = vi.spyOn(navigator.locks, 'request');
    let release = () => {};
    mocks.open.mockReturnValueOnce(
      new Promise((resolve) => {
        release = () => resolve({ execute: async () => [] });
      }),
    );
    const first = openLocalDatabase('one');
    await vi.waitFor(() => expect(mocks.open).toHaveBeenCalledOnce());
    const second = openLocalDatabase('two');
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    expect(mocks.open).toHaveBeenCalledOnce();
    release();
    const tabs = await Promise.all([first, second]);
    expect(mocks.open).toHaveBeenCalledTimes(2);
    expect(tabs.every(Boolean)).toBe(true);
    await Promise.all(tabs.map((tab) => tab?.destroy(goesOn)));
  });

  it('retries a worker initialization race once', async () => {
    mocks.open.mockRejectedValueOnce(failure);
    const tab = await openLocalDatabase('one');
    expect(tab).not.toBeNull();
    expect(mocks.open).toHaveBeenCalledTimes(2);
    expect(console.warn).not.toHaveBeenCalled();
    await tab?.destroy(goesOn);
  });

  it('falls back if the second worker also fails', async () => {
    mocks.open.mockRejectedValue(failure);
    expect(await openLocalDatabase('one')).toBeNull();
    expect(mocks.open).toHaveBeenCalledTimes(2);
    expect(console.warn).toHaveBeenCalledWith(expect.any(String), failure);
  });

  it('opens once without waiting forever for another tab to initialize', async () => {
    const waited = new AbortController();
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(waited.signal);
    vi.spyOn(navigator.locks, 'request').mockImplementation(async () => {
      waited.abort();
      throw waited.signal.reason;
    });
    const tab = await openLocalDatabase('one');
    expect(tab).not.toBeNull();
    expect(mocks.open).toHaveBeenCalledOnce();
    await tab?.destroy(goesOn);
  });

  it.each(['OPFS', 'Web Locks'])('skips the worker without %s', async (missing) => {
    if (missing === 'OPFS') vi.stubGlobal('navigator', { storage: {}, locks: navigator.locks });
    else vi.stubGlobal('navigator', { storage });
    expect(await openLocalDatabase('one')).toBeNull();
    expect(mocks.open).not.toHaveBeenCalled();
  });

  it('does not retry when the worker lacks OPFS sync access', async () => {
    mocks.open.mockRejectedValue(new Error('Browser OPFS sync access is not available'));
    expect(await openLocalDatabase('one')).toBeNull();
    expect(mocks.open).toHaveBeenCalledOnce();
  });

  it('closes an opened database if the coordinator cannot start', async () => {
    const close = vi.fn();
    mocks.open.mockResolvedValue({ execute: async () => [], close });
    vi.stubGlobal('BroadcastChannel', undefined);
    expect(await openLocalDatabase('one')).toBeNull();
    expect(close).toHaveBeenCalledOnce();
    expect(mocks.open).toHaveBeenCalledOnce();
  });
});

it('does not hold up a sign-out when the database never closes', async () => {
  vi.useFakeTimers();
  useSqlite();
  const inUse = new DOMException('In use', 'NoModificationAllowedError');
  Object.defineProperty(navigator, 'storage', {
    configurable: true,
    value: {
      getDirectory: async () => ({
        async *keys() {
          yield 'bounce-stuck-test.sqlite';
        },
        removeEntry: async () => {
          throw inUse;
        },
      }),
    },
  });
  mocks.open.mockResolvedValue({ execute: async () => [], close: () => new Promise(() => {}) });
  try {
    const local = await openLocalDatabase('stuck-test');
    const gone = vi.fn();
    const failed = vi.fn();
    void local?.destroy(goesOn).then(gone, failed);
    await vi.advanceTimersByTimeAsync(4000);
    expect(failed).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    // The next page to load deletes it then.
    expect(failed).toHaveBeenCalledExactlyOnceWith(inUse);
    expect(gone).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it.each([
  ['closes', undefined],
  // As SQLite says when a statement still runs. The package has ended its worker all the same.
  ['fails to close', new Error('unable to close')],
])(
  'lets other tabs read a collection once it %s, though its own read never ends',
  async (_, error) => {
    const sqlite = useSqlite();
    const database = await mocks.open();
    let end = () => {};
    mocks.open.mockResolvedValueOnce({
      ...database,
      // The worker is ended as the database closes, and answers nothing that it was asked before.
      execute: (sql: string, params: readonly unknown[] = []) =>
        sql.includes('FROM collection_metadata')
          ? new Promise(() => {})
          : database.execute(sql, params),
      close: () =>
        new Promise<void>((resolve, reject) => {
          end = () => (error ? reject(error) : resolve());
        }),
    });
    const homesOf = (local: Awaited<ReturnType<typeof openLocalDatabase>>) =>
      local?.persistence.resolvePersistenceForCollection?.({
        collectionId: 'homes',
        mode: 'sync-present',
      }).adapter ?? expect.unreachable();
    const stuck = await openLocalDatabase('cut-off-test');
    const cutOff = vi.fn();
    // Makes the tables.
    await homesOf(stuck).getStreamPosition?.('homes');
    void homesOf(stuck).loadCollectionMetadata?.('homes').then(cutOff, cutOff);
    const other = await openLocalDatabase('cut-off-test');
    const read = vi.fn();
    void homesOf(other).loadCollectionMetadata?.('homes').then(read);
    const gone = vi.fn();
    const failed = vi.fn();
    const destroyed = stuck?.destroy(goesOn).then(gone, failed);
    await new Promise((resolve) => setTimeout(resolve, 100));
    // Until then it could still save.
    expect(read).not.toHaveBeenCalled();
    end();
    await destroyed;
    // The sign-out still hears of it.
    if (error) expect(failed).toHaveBeenCalledExactlyOnceWith(error);
    else expect(gone).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(read).toHaveBeenCalledWith([]));
    // The page that closed it is not told that the device has nothing: it would ask for all of it.
    expect(cutOff).not.toHaveBeenCalled();
    sqlite.close();
  },
);

describe('deleting a database whose files are partly in use', () => {
  const inUse = new DOMException('In use', 'NoModificationAllowedError');

  function storeFiles(names: string[], held?: string) {
    const files = new Set(names);
    Object.defineProperty(navigator, 'storage', {
      configurable: true,
      value: {
        getDirectory: async () => ({
          async *keys() {
            yield* [...files];
          },
          removeEntry: async (name: string) => {
            if (name === held) throw inUse;
            files.delete(name);
          },
        }),
      },
    });
    return files;
  }

  it('deletes the others, and says that one is left', async () => {
    const files = storeFiles(
      ['bounce-ada.sqlite-journal', 'bounce-ada.sqlite-wal', 'bounce-ada.sqlite'],
      'bounce-ada.sqlite-journal',
    );
    const error = await deleteLocalDatabase('ada', goesOn).catch((reason: unknown) => reason);
    expect(isInUse(error)).toBe(true);
    expect([...files]).toEqual(['bounce-ada.sqlite-journal']);
  });

  it('keeps the journals of a database that stays, which may need them', async () => {
    const names = ['bounce-ada.sqlite-wal', 'bounce-ada.sqlite-journal', 'bounce-ada.sqlite'];
    const files = storeFiles(names, 'bounce-ada.sqlite');
    await expect(deleteLocalDatabase('ada', goesOn)).rejects.toBe(inUse);
    expect([...files]).toEqual(names);
  });

  it('leaves the rest once the account has signed in again', async () => {
    const files = storeFiles(['bounce-ada.sqlite', 'bounce-ada.sqlite-journal']);
    await deleteLocalDatabase('ada', async () => files.size === 2);
    expect([...files]).toEqual(['bounce-ada.sqlite-journal']);
  });

  it('leaves alone an account whose name starts the same', async () => {
    const others = ['bounce-ada2.sqlite', 'bounce-ada2.sqlite-journal', 'bounce-ad.sqlite'];
    const files = storeFiles(['bounce-ada.sqlite', ...others]);
    await deleteLocalDatabase('ada', goesOn);
    expect([...files]).toEqual(others);
  });
});

describe('starting several tabs at once', () => {
  function useLocks(
    request: (
      name: string,
      options: { signal: AbortSignal },
      hold: () => Promise<void>,
    ) => Promise<void>,
  ) {
    Object.defineProperty(navigator, 'locks', { configurable: true, value: { request } });
  }

  /** Notes the tab of each statement. Tabs are named in the order they open the database. */
  function watchStatements() {
    const open = mocks.open.getMockImplementation();
    const asked: string[] = [];
    let tabs = 0;
    mocks.open.mockImplementation(async () => {
      const tab = String.fromCharCode('a'.charCodeAt(0) + tabs++);
      const database = await open?.();
      return {
        ...database,
        execute: (...statement: unknown[]) => {
          asked.push(tab);
          return database.execute(...statement);
        },
      };
    });
    return asked;
  }

  const openTab = () => openLocalDatabase('starting-test');

  /** Has a tab start three collections. */
  const start = (local: Awaited<ReturnType<typeof openTab>>) =>
    Promise.all(
      ['homes', 'tags', 'trackers'].map((collectionId) =>
        local?.persistence
          .resolvePersistenceForCollection?.({ collectionId, mode: 'sync-present' })
          .adapter.getStreamPosition?.(collectionId),
      ),
    );

  it('retries a failed category-cache lookup on the next collection in the same tab', async () => {
    useSqlite();
    const open = mocks.open.getMockImplementation();
    let lookups = 0;
    mocks.open.mockImplementation(async () => {
      const database = await open?.();
      return {
        ...database,
        execute: (sql: string, params?: readonly unknown[]) => {
          if (sql.includes("name='collection_registry'") && ++lookups === 1)
            throw new Error('Temporary SQLite lock');
          return database.execute(sql, params);
        },
      };
    });
    const tab = await openTab();
    const read = (collectionId: string) =>
      tab?.persistence
        .resolvePersistenceForCollection?.({ collectionId, mode: 'sync-present' })
        .adapter.getStreamPosition?.(collectionId);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // That one starts without the device's rows, and takes them from the server.
    expect(await read('tags')).toMatchObject({ latestSeq: 0 });
    expect(warn).toHaveBeenCalledOnce();
    await read('trackers');
    expect(lookups).toBe(2);
  });

  it('lets one ask all it needs before the next', async () => {
    useSqlite();
    let turns = Promise.resolve();
    useLocks((_name, _options, hold) => {
      turns = turns.then(hold);
      return turns;
    });
    const asked = watchStatements();
    const tabs = [await openTab(), await openTab(), await openTab()];
    const started = await Promise.all(tabs.map(start));
    expect(started.flat().map((position) => position?.latestSeq)).toEqual(Array(9).fill(0));
    expect(asked.join('')).toMatch(/^a{20,}b{20,}c{20,}$/);
    // The last one ends its turn too, so a tab opened later does not wait for it.
    await turns;
  });

  it('does not wait for a tab that is stuck', async () => {
    useSqlite();
    const asked = watchStatements();
    const tab = await openTab();
    const waited = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(waited.signal);
    useLocks(
      (_name, { signal }) =>
        new Promise((_, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason));
        }),
    );
    const starting = start(tab);
    await vi.waitFor(() => expect(timeout).toHaveBeenCalledOnce());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(asked).toEqual([]);
    waited.abort();
    expect(await starting).toHaveLength(3);
  });
});

it('rejects an outbox count when its transactions store cannot be read', async () => {
  const close = vi.fn();
  const failure = new Error('Store unavailable');
  const request = {
    onsuccess: () => {},
    result: {
      close,
      transaction: () => {
        throw failure;
      },
    },
  };
  vi.stubGlobal('indexedDB', { open: () => request });
  try {
    const count = countQueuedWrites('unreadable');
    // It asks first which of them are done.
    await new Promise((resolve) => setTimeout(resolve));
    request.onsuccess();
    await expect(count).rejects.toBe(failure);
    expect(close).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
  }
});

it('counts what waits in an outbox, and not what its page is done with', async () => {
  const held = [
    { name: 'bounce-outbox-user-1:finished:1' },
    { name: 'bounce-outbox-2:finished:2' },
  ];
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: { query: async () => ({ held }) },
  });
  const answer = (result: unknown) => {
    const request = { result, onsuccess: () => {} };
    queueMicrotask(() => request.onsuccess());
    return request;
  };
  const store = { transaction: {}, getAllKeys: () => answer(['tx:1', 'tx:2', 'tx:3']) };
  vi.stubGlobal('IDBKeyRange', { bound: () => ({}) });
  vi.stubGlobal('indexedDB', {
    open: () => answer({ close: () => {}, transaction: () => ({ objectStore: () => store }) }),
  });
  try {
    expect(await countQueuedWrites('user-1')).toBe(2);
  } finally {
    vi.unstubAllGlobals();
    Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined });
  }
});

describe('leaving the page right after a change', () => {
  /**
   * An IndexedDB whose page goes away before it hears of anything it asked. The browser then keeps
   * what was committed by then, in turn, up to a transaction that still waits for the page.
   */
  async function leavingPage(canCommit = true) {
    type Asked = { committed: boolean; entries: string[]; deleted: string[] };
    const transactions: Asked[] = [];
    let answers = true;
    const answer = (result: unknown) => {
      const request = { result, onsuccess: () => {} };
      if (answers) queueMicrotask(() => request.onsuccess());
      return request;
    };
    const connection = {
      close: () => {},
      transaction: () => {
        const asked: Asked = { committed: false, entries: [], deleted: [] };
        transactions.push(asked);
        /** As the browser does, which takes nothing more after a commit. */
        const ask = <T>(work: () => T) => {
          if (asked.committed) throw new DOMException('Committed', 'TransactionInactiveError');
          return work();
        };
        const transaction = {
          ...(canCommit && {
            commit: () => {
              asked.committed = true;
            },
          }),
          objectStore: () => store,
        };
        const store = {
          transaction,
          getAllKeys: () => ask(() => answer([])),
          get: () => ask(() => answer('write')),
          count: () => ask(() => answer(0)),
          put: (_: string, key: string) => ask(() => asked.entries.push(key)),
          delete: (key: string) => ask(() => asked.deleted.push(key)),
        };
        return transaction;
      },
    };
    vi.stubGlobal('IDBKeyRange', { bound: () => ({}) });
    vi.stubGlobal('indexedDB', {
      open: () => {
        const request = { result: connection, onsuccess: () => {} };
        queueMicrotask(() => request.onsuccess());
        return request;
      },
    });
    const { storage, taken, rewrite } = await openOutbox('user-1');
    const { taken: inOtherTab } = await openOutbox('user-1');
    if (!taken || !inOtherTab) throw new Error('The outbox did not open.');
    transactions.length = 0;
    answers = false;
    return {
      storage,
      taken,
      rewrite,
      inOtherTab,
      transactions,
      kept: () => {
        const waiting = transactions.findIndex(({ committed }) => !committed);
        const kept = waiting < 0 ? transactions : transactions.slice(0, waiting);
        return kept.flatMap(({ entries }) => entries);
      },
    };
  }
  // Those of the tests before.
  beforeEach(() => void Reflect.deleteProperty(navigator, 'locks'));
  afterEach(() => vi.unstubAllGlobals());
  /** Lets the page go on, but not hear from the browser. */
  const settle = () => new Promise((resolve) => setTimeout(resolve));

  it('keeps it', async () => {
    const { storage, kept } = await leavingPage();
    void storage.set('tx:1', 'write');
    expect(kept()).toEqual(['tx:1']);
  });

  it('keeps it behind whatever else the outbox was asked', async () => {
    const { storage, taken, kept } = await leavingPage();
    void storage.keys();
    void storage.get('tx:0');
    void taken.all();
    void countQueuedWrites('user-1');
    void storage.delete('tx:0');
    void taken.take('0', 'write');
    await settle();
    void storage.set('tx:1', 'write');
    expect(kept()).toEqual(['taken:0', 'tx:1']);
  });

  it('takes some out and stores others anew at once, or none of it', async () => {
    const { rewrite, transactions } = await leavingPage();
    void rewrite(['1', '2'], [{ id: '3', value: 'write' }]);
    expect(transactions).toMatchObject([
      { committed: true, deleted: ['tx:1', 'tx:2'], entries: ['tx:3'] },
    ]);
  });

  it('keeps it while this tab or another compares what is kept of a taken write', async () => {
    const { storage, taken, inOtherTab, transactions, kept } = await leavingPage();
    for (const tab of [taken, inOtherTab]) {
      void tab.revise('0', (value) => value);
      void tab.forget('0', 'write');
    }
    await settle();
    expect(transactions.length).toBeGreaterThan(0);
    void storage.set('tx:1', 'write');
    expect(kept()).toEqual(['tx:1']);
  });

  it('leaves it to the browser where a page cannot commit', async () => {
    const { storage, transactions } = await leavingPage(false);
    const failed = vi.fn();
    storage.set('tx:1', 'write').catch(failed);
    storage.get('tx:1').catch(failed);
    await settle();
    expect(failed).not.toHaveBeenCalled();
    expect(transactions).toMatchObject([{ entries: ['tx:1'] }, { entries: [] }]);
  });
});

it('keeps writes in memory where there is no IndexedDB', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.stubGlobal('indexedDB', undefined);
  try {
    const outbox = await openOutbox('private-window');
    expect(outbox.durable).toBe(false);
    await outbox.storage.set('tx:1', 'write');
    expect(await outbox.storage.keys()).toEqual(['tx:1']);
    expect(await outbox.storage.get('tx:1')).toBe('write');
    await outbox.rewrite(['1'], [{ id: '2', value: 'later' }]);
    expect(await outbox.storage.keys()).toEqual(['tx:2']);
    expect(outbox.isDeleted()).toBe(false);
    await outbox.destroy();
    expect(await outbox.storage.keys()).toEqual([]);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('holds the outbox back while the server and the app disagree on a protocol', () => {
  const detector = createOnlineDetector();
  const changed = vi.fn();
  detector.subscribe(changed);
  expect(detector.isOnline()).toBe(true);
  updateSyncStatus({ incompatibility: 'client-too-old' });
  expect(detector.isOnline()).toBe(false);
  // The connection itself is fine, which is what the indicator shows.
  expect(detector.isConnected()).toBe(true);
  updateSyncStatus({ incompatibility: null });
  expect(detector.isOnline()).toBe(true);
  expect(changed).toHaveBeenCalledTimes(2);
  detector.dispose();
});

describe('a database that says nothing as a page starts', () => {
  const mark = { [API_PROTOCOL_HEADER]: '4' };
  const rows = () => new Response('[]', { headers: { ...mark, 'electric-handle': '1' } });
  const lost = () => Promise.reject(new TypeError('Failed to fetch'));
  let check: () => Response | Promise<Response>;
  let table: (name: string) => Response | Promise<Response>;

  beforeEach(() => {
    useSqlite();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    // The browser's own runs on the real clock.
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      const stop = new AbortController();
      setTimeout(() => stop.abort(new DOMException('Timed out', 'TimeoutError')), ms);
      return stop.signal;
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    check = () => Response.json(SUPPORTED_API_PROTOCOLS, { headers: mark });
    table = rows;
    const answer = (pathname: string) => {
      if (pathname === '/api/compatibility') return check();
      if (pathname.startsWith('/api/shapes/')) return table(pathname.split('/').at(-1) ?? '');
      return Response.json({ user: {} }, { headers: mark });
    };
    vi.stubGlobal(
      'fetch',
      (input: string, init?: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
          Promise.resolve(answer(new URL(input, 'https://bounce.example').pathname)).then(
            resolve,
            reject,
          );
        }),
    );
  });
  afterEach(() => {
    updateSyncStatus({ incompatibility: null, signedOut: false, offline: false });
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  /**
   * Asks the device how far it has `homes` and then `tags`, as a page does before it asks the server
   * for either. It says so of each once told to. `givenUp` is called with those that the page then
   * takes from the server.
   */
  async function start() {
    const sqlite = await mocks.open();
    const answers = new Map<unknown, () => void>();
    mocks.open.mockResolvedValue({
      ...sqlite,
      execute: async (sql: string, params: readonly unknown[] = []) => {
        if (sql.includes('FROM collection_metadata'))
          await new Promise<void>((resolve) => answers.set(params[0], resolve));
        return sqlite.execute(sql, params);
      },
    });
    const givenUp = vi.fn();
    vi.mocked(console.warn).mockImplementation((text: string) => {
      const [, id] = /takes all of (\w+) from the server/.exec(text) ?? [];
      if (id) givenUp(id);
    });
    const local = await openLocalDatabase('silent-test');
    const adapters = ['homes', 'tags'].map(
      (collectionId) =>
        local?.persistence.resolvePersistenceForCollection?.({ collectionId, mode: 'sync-present' })
          .adapter ?? expect.unreachable(),
    );
    let isReady = false;
    void Promise.all([
      adapters[0]?.getStreamPosition?.('homes'),
      adapters[1]?.getStreamPosition?.('tags'),
    ]).then(() => {
      isReady = true;
    });
    while (!isReady) await vi.advanceTimersByTimeAsync(1);
    void adapters[0]?.loadCollectionMetadata?.('homes');
    void adapters[1]?.loadCollectionMetadata?.('tags');
    await vi.advanceTimersByTimeAsync(10);
    return {
      givenUp,
      answer: (id: string) => {
        const give = answers.get(id) ?? expect.unreachable();
        give();
      },
    };
  }

  it('is given up after ten seconds if the server gives its rows', async () => {
    const { givenUp } = await start();
    await vi.advanceTimersByTimeAsync(9900);
    expect(givenUp).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(givenUp.mock.calls).toEqual([['homes'], ['tags']]);
  });

  it('is given up at most ten seconds later if the server gives them slowly', async () => {
    table = () => new Promise((resolve) => setTimeout(() => resolve(rows()), 9900));
    const { givenUp } = await start();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(givenUp.mock.calls).toEqual([['homes'], ['tags']]);
  });

  type Trouble = { check?: typeof check; table?: typeof table; signedOut?: boolean };
  it.each<[string, Trouble]>([
    ['the server cannot be reached', { check: lost }],
    [
      'the server needs a newer app',
      { check: () => Response.json({ min: 90, max: 90 }, { headers: mark }) },
    ],
    ['the session has ended', { signedOut: true }],
    // No table was asked for yet: that waits for the device too.
    [
      'a proxy refuses the tables, though the check works',
      { table: () => new Response(null, { status: 401 }) },
    ],
    [
      'a sign-in page answers for the tables',
      { table: () => new Response('<html>Sign in</html>') },
    ],
    ['the tables cannot be reached', { table: lost }],
    ...[409, 429, 500, 503].map((status): [string, Trouble] => [
      `the server answers with a ${status}`,
      { table: () => new Response('[]', { status, headers: mark }) },
    ]),
    ['the server takes too long', { table: () => new Promise(() => {}) }],
  ])('is waited for while %s, and given up once the server gives the rows', async (_, trouble) => {
    check = trouble.check ?? check;
    table = trouble.table ?? table;
    updateSyncStatus({ signedOut: trouble.signedOut ?? false });
    const { givenUp } = await start();
    await vi.advanceTimersByTimeAsync(45_000);
    expect(givenUp).not.toHaveBeenCalled();
    check = () => Response.json(SUPPORTED_API_PROTOCOLS, { headers: mark });
    updateSyncStatus({ signedOut: false });
    table = rows;
    await vi.advanceTimersByTimeAsync(21_000);
    expect(givenUp.mock.calls).toEqual([['homes'], ['tags']]);
  });

  it('is waited for only for the tables that a proxy refuses', async () => {
    table = (name) => (name === 'homes' ? new Response(null, { status: 401 }) : rows());
    const { givenUp } = await start();
    await vi.advanceTimersByTimeAsync(45_000);
    expect(givenUp.mock.calls).toEqual([['tags']]);
  });

  it('is not given up if it has answered while the server was asked, unless it is silent again', async () => {
    let answerCheck = () => {};
    check = () =>
      new Promise((resolve) => {
        answerCheck = () => resolve(Response.json(SUPPORTED_API_PROTOCOLS, { headers: mark }));
      });
    const { givenUp, answer } = await start();
    await vi.advanceTimersByTimeAsync(10_000);
    // It does one thing at a time, so the tags were in line behind the homes.
    answer('homes');
    await vi.advanceTimersByTimeAsync(4000);
    answerCheck();
    await vi.advanceTimersByTimeAsync(5900);
    expect(givenUp).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    answerCheck();
    await vi.advanceTimersByTimeAsync(10);
    expect(givenUp.mock.calls).toEqual([['tags']]);
  });
});

describe('once the server is back', () => {
  it('has the outbox try again, but is no news of the connection', () => {
    const detector = createOnlineDetector();
    const changed = vi.fn();
    const connected = vi.fn();
    detector.subscribe(changed);
    const stop = detector.onConnection(connected);
    mocks.back();
    expect(changed).toHaveBeenCalledOnce();
    expect(connected).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('online'));
    expect(changed).toHaveBeenCalledTimes(2);
    expect(connected).toHaveBeenCalledOnce();
    stop();
    window.dispatchEvent(new Event('online'));
    expect(connected).toHaveBeenCalledOnce();
    detector.dispose();
    mocks.back();
    expect(changed).toHaveBeenCalledTimes(3);
  });

  it('goes on after a listener that fails, in the middle of an answer', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const detector = createOnlineDetector();
    detector.subscribe(() => {
      throw new Error('Not now');
    });
    const changed = vi.fn();
    detector.subscribe(changed);
    expect(() => mocks.back()).not.toThrow();
    expect(changed).toHaveBeenCalledOnce();
    detector.dispose();
  });
});
