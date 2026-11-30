import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { afterEach, expect, it, vi } from 'vitest';
import {
  countQueuedWrites,
  createOnlineDetector,
  openLocalDatabase,
  openOutbox,
} from './localStore';
import { updateSyncStatus } from './syncStatus';

const mocks = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock('@tanstack/browser-db-sqlite-persistence', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/browser-db-sqlite-persistence')>()),
  openBrowserWASQLiteOPFSDatabase: mocks.open,
}));

afterEach(() => vi.restoreAllMocks());

it('resyncs an upgraded collection without resetting other collections during leadership', async () => {
  const sqlite = new DatabaseSync(':memory:');
  mocks.open.mockResolvedValue({
    execute: async <T>(sql: string, params: readonly unknown[] = []): Promise<readonly T[]> => {
      try {
        return sqlite.prepare(sql).all(...(params as SQLInputValue[])) as T[];
      } catch (error) {
        // The real OPFS worker serializes SQLite errors and creates an Error in this realm.
        throw new Error(String(error));
      }
    },
    close: () => sqlite.close(),
  });
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: {
      request: (_name: string, _options: unknown, callback: () => Promise<void>) => callback(),
    },
  });
  Object.defineProperty(navigator, 'storage', {
    configurable: true,
    value: { getDirectory: async () => ({ keys: async function* () {} }) },
  });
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
    const oldCategories = resolve({
      collectionId: 'categories',
      mode: 'sync-present',
      schemaVersion: 1,
    });
    await oldCategories.adapter.applyCommittedTx('categories', {
      txId: 'old-categories-note',
      term: 1,
      seq: 1,
      rowVersion: 1,
      mutations: [{ type: 'insert', key: 'categories', value: { id: 'categories' } }],
      collectionMetadataMutations: [
        { type: 'set', key: 'electric:resume', value: { handle: 'old-shape', offset: '0_inf' } },
      ],
    });
    const categories = resolve({
      collectionId: 'categories',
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
    await categories.adapter.getStreamPosition?.('categories');
    expect(await categories.adapter.loadCollectionMetadata?.('categories')).toEqual([]);
    expect(await categories.adapter.scanRows?.('categories')).toEqual([]);

    // Leadership reads the stream position through the coordinator, rather than the
    // collection's direct adapter. The previous wiring used categories' version here.
    homes.coordinator?.subscribe('homes', () => {});
    categories.coordinator?.subscribe('categories', () => {});
    await vi.waitFor(() => {
      expect(homes.coordinator?.isLeader('homes')).toBe(true);
      expect(categories.coordinator?.isLeader('categories')).toBe(true);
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
      { collection_id: 'categories', schema_version: 2 },
      { collection_id: 'homes', schema_version: 1 },
    ]);
  } finally {
    await local.destroy();
  }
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
    request.onsuccess();
    await expect(count).rejects.toBe(failure);
    expect(close).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
  }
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
