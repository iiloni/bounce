import type { PersistedCollectionPersistence } from '@tanstack/db-sqlite-persistence-core';
import {
  type OnlineDetector,
  type StorageAdapter,
  WebOnlineDetector,
} from '@tanstack/offline-transactions';
import { getSyncStatus, subscribeToSyncStatus } from './syncStatus';

/**
 * The device's copy of one user's synced data, a SQLite database that collections persist
 * to. Each user gets their own, because Electric identifies a shape by its URL alone and
 * every user syncs the same URLs.
 */
export type LocalDatabase = {
  persistence: PersistedCollectionPersistence;
  /** Closes and deletes the database. The page must reload afterwards. */
  destroy: () => Promise<void>;
};

const databaseName = (userId: string) => `bounce-${userId}`;
/** Names the user's outbox, and the lock of the tab that keeps it. */
export const outboxName = (userId: string) => `bounce-outbox-${userId}`;

/**
 * Opens the user's database, or returns null when this device cannot keep one. The place to
 * choose another driver, as the Android app will.
 */
export async function openLocalDatabase(userId: string): Promise<LocalDatabase | null> {
  try {
    const database = await openBrowserDatabase(databaseName(userId));
    // Ask the browser not to evict the database under storage pressure. Installed PWAs are
    // usually granted this; elsewhere it is a hint.
    void navigator.storage?.persist?.().catch(() => false);
    return database;
  } catch (error) {
    // Without a database the app still works online, as it did before offline support.
    console.warn('Local storage is unavailable; nothing will be kept offline.', error);
    return null;
  }
}

/** The outbox of writes that have not reached the server. */
export type Outbox = {
  storage: StorageAdapter;
  /** Whether the writes outlive the page. */
  durable: boolean;
  /** Deletes it, for good: a send still under way cannot bring it back. */
  destroy: () => Promise<void>;
};

/**
 * Opens the user's outbox, an IndexedDB database. Where there is none, as in some private
 * windows, writes wait in memory instead of failing. Signed out there is nothing to write.
 */
export async function openOutbox(userId: string | null): Promise<Outbox> {
  if (userId) {
    const storage = new OutboxDatabase(outboxName(userId));
    try {
      await storage.keys();
      return {
        storage,
        durable: true,
        destroy: () => {
          storage.close();
          return deleteOutbox(userId);
        },
      };
    } catch (error) {
      console.warn(
        'IndexedDB is unavailable; unsent changes last only as long as the page.',
        error,
      );
    }
  }
  const storage = new MemoryStorage();
  return { storage, durable: false, destroy: storage.clear };
}

const OUTBOX_STORE = 'transactions';

/**
 * The outbox's storage. Unlike the library's, which takes a failed read for an empty outbox,
 * it passes every failure on. It also lets go of the database when another tab deletes it, so
 * a sign-out there is not held up, nor the next sign-in behind it.
 */
class OutboxDatabase implements StorageAdapter {
  private opening: Promise<IDBDatabase> | null = null;
  private closed = false;

  constructor(private readonly name: string) {}

  get = (key: string) =>
    this.read((store) => store.get(key)).then((value): string | null => value ?? null);
  keys = () =>
    this.read((store) => store.getAllKeys()).then((keys) => keys.map((key) => String(key)));
  set = (key: string, value: string) => this.change((store) => store.put(value, key));
  delete = (key: string) => this.change((store) => store.delete(key));
  clear = () => this.change((store) => store.clear());

  close() {
    this.closed = true;
    void this.opening?.then((database) => database.close()).catch(() => {});
  }

  private open() {
    if (this.closed) return Promise.reject(new Error('The outbox was deleted'));
    this.opening ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(this.name, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(OUTBOX_STORE);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const database = request.result;
        const forget = () => {
          this.opening = null;
        };
        database.onclose = forget;
        database.onversionchange = () => {
          forget();
          database.close();
        };
        resolve(database);
      };
    }).catch((error: unknown) => {
      this.opening = null;
      throw error;
    });
    return this.opening;
  }

  private async read<T>(ask: (store: IDBObjectStore) => IDBRequest<T>) {
    const store = (await this.open()).transaction(OUTBOX_STORE).objectStore(OUTBOX_STORE);
    return new Promise<T>((resolve, reject) => {
      const request = ask(store);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  private async change(apply: (store: IDBObjectStore) => IDBRequest) {
    // A write the user was told is queued must survive the device losing power.
    const transaction = (await this.open()).transaction(OUTBOX_STORE, 'readwrite', {
      durability: 'strict',
    });
    return new Promise<void>((resolve, reject) => {
      // A successful request can still be rolled back by its transaction.
      transaction.oncomplete = () => resolve();
      transaction.onabort = () =>
        reject(transaction.error ?? new DOMException('The write was rolled back', 'AbortError'));
      apply(transaction.objectStore(OUTBOX_STORE));
    });
  }
}

class MemoryStorage implements StorageAdapter {
  private readonly entries = new Map<string, string>();
  get = async (key: string) => this.entries.get(key) ?? null;
  set = async (key: string, value: string) => void this.entries.set(key, value);
  delete = async (key: string) => void this.entries.delete(key);
  keys = async () => [...this.entries.keys()];
  clear = async () => this.entries.clear();
}

/** Deletes an account's outbox. Waits for other tabs to let go of it, but not for long. */
export function deleteOutbox(userId: string) {
  return new Promise<void>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return resolve();
    const request = indexedDB.deleteDatabase(outboxName(userId));
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    // It finishes once the connection in the way closes, at the latest when its page goes.
    request.onblocked = () => resolve();
  });
}

/**
 * How many writes wait in an account's outbox, read from its store without starting it: for
 * an account this page has not opened, or whose outbox another tab keeps, when signing out
 * would delete them.
 */
export function countQueuedWrites(userId: string): Promise<number> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(0);
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(outboxName(userId));
    let missing = false;
    request.onupgradeneeded = (event) => {
      missing = event.oldVersion === 0;
      request.transaction?.abort();
    };
    request.onerror = () => (missing ? resolve(0) : reject(request.error));
    request.onsuccess = () => {
      const outbox = request.result;
      try {
        const count = outbox.transaction(OUTBOX_STORE).objectStore(OUTBOX_STORE).count();
        count.onsuccess = () => resolve(count.result);
        count.onerror = () => reject(count.error);
      } catch (error) {
        reject(error);
      } finally {
        // Closing lets the count transaction finish and releases the outbox for deletion.
        outbox.close();
      }
    };
  });
}

/** Deletes the database of an account this page has not opened: one that is not in use. */
export const deleteLocalDatabase = (userId: string) => removeBrowserDatabase(databaseName(userId));

const databaseFile = (name: string) => `${name}.sqlite`;

/** The VFS keeps a database and its journals as files named after it. */
async function removeBrowserDatabase(name: string) {
  // Only offered to secure origins; without it there was never a database.
  const root = await navigator.storage?.getDirectory?.();
  if (!root) return;
  for await (const entry of root.keys()) {
    if (entry.startsWith(databaseFile(name))) await root.removeEntry(entry, { recursive: true });
  }
}

async function openBrowserDatabase(name: string): Promise<LocalDatabase> {
  const {
    BrowserCollectionCoordinator,
    createBrowserWASQLitePersistence,
    openBrowserWASQLiteOPFSDatabase,
  } = await import('@tanstack/browser-db-sqlite-persistence');
  const database = await openBrowserWASQLiteOPFSDatabase({ databaseName: databaseFile(name) });
  const persistence = createBrowserWASQLitePersistence({ database });
  type CoordinatorAdapter = NonNullable<
    ConstructorParameters<typeof BrowserCollectionCoordinator>[0]['adapter']
  >;
  const adapters = new Map<string, CoordinatorAdapter>();
  function adapterFor(collectionId: string) {
    const adapter = adapters.get(collectionId);
    if (!adapter) throw new Error(`No persistence adapter for ${collectionId}`);
    return adapter;
  }
  // Tabs share the database: one leader writes to it and relays changes to the others.
  // The package otherwise gives the coordinator the last-created schema adapter, which
  // resets unrelated collections when their schema versions differ. Route by collection.
  const coordinator = new BrowserCollectionCoordinator({
    dbName: name,
    adapter: {
      loadSubset: (id, options, context) => adapterFor(id).loadSubset(id, options, context),
      applyCommittedTx: (id, transaction) => adapterFor(id).applyCommittedTx(id, transaction),
      ensureIndex: (id, signature, spec) => adapterFor(id).ensureIndex(id, signature, spec),
      getStreamPosition: async (id) =>
        (await adapterFor(id).getStreamPosition?.(id)) ?? {
          latestTerm: 0,
          latestSeq: 0,
          latestRowVersion: 0,
        },
      pullSince: async (id, version) =>
        (await adapterFor(id).pullSince?.(id, version)) ?? {
          latestRowVersion: 0,
          requiresFullReload: true,
        },
    },
  });
  return {
    persistence: {
      ...persistence,
      coordinator,
      resolvePersistenceForCollection: (options) => {
        const resolved = persistence.resolvePersistenceForCollection?.(options) ?? persistence;
        adapters.set(options.collectionId, resolved.adapter);
        return { ...resolved, coordinator };
      },
    },
    destroy: async () => {
      coordinator.dispose();
      await database.close?.();
      await removeBrowserDatabase(name);
    },
  };
}

/**
 * Whether writes can be sent: the device has a connection, and the server and this app speak
 * one protocol. The place to ask another source than `navigator.onLine`, as the Android app will.
 */
export function createOnlineDetector(): OnlineDetector & { isConnected: () => boolean } {
  const network = new WebOnlineDetector();
  let blocked = Boolean(getSyncStatus().incompatibility);
  const unsubscribe = subscribeToSyncStatus(() => {
    const next = Boolean(getSyncStatus().incompatibility);
    if (next === blocked) return;
    blocked = next;
    network.notifyOnline();
  });
  return {
    isOnline: () => network.isOnline() && !blocked,
    isConnected: () => network.isOnline(),
    subscribe: (listener) => network.subscribe(listener),
    notifyOnline: () => network.notifyOnline(),
    dispose: () => {
      unsubscribe();
      network.dispose();
    },
  };
}
