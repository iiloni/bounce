import { Capacitor } from '@capacitor/core';
import { Network } from '@capacitor/network';
import type { SQLiteConnection } from '@capacitor-community/sqlite';
import type { BrowserWASQLiteDatabase } from '@tanstack/browser-db-sqlite-persistence';
import type {
  PersistedCollectionPersistence,
  PersistedTx,
  PersistenceAdapter,
} from '@tanstack/db-sqlite-persistence-core';
import {
  type OnlineDetector,
  type StorageAdapter,
  WebOnlineDetector,
} from '@tanstack/offline-transactions';
import { isPast, logPosition, RESUME_KEY, resumeState } from './shapeLog';
import { getSyncStatus, subscribeToSyncStatus } from './syncStatus';
import { dropCategoryCache, migrateTagWrites } from './tagMigration';
import type { SavedRows, TakenStore } from './takenWrites';

/**
 * The device's copy of one user's synced data, a SQLite database that collections persist
 * to. Each user gets their own, because Electric identifies a shape by its URL alone and
 * every user syncs the same URLs.
 */
export type LocalDatabase = {
  persistence: PersistedCollectionPersistence;
  rows: SavedRows;
  /** Closes and deletes the database. The page must reload afterwards. */
  destroy: () => Promise<void>;
};

const databaseName = (userId: string) => `bounce-${userId}`;
/** Names the user's outbox, and the lock of the tab that keeps it. */
export const outboxName = (userId: string) => `bounce-outbox-${userId}`;

/** Opens the user's database, or returns null when this device cannot keep one. */
export async function openLocalDatabase(userId: string): Promise<LocalDatabase | null> {
  try {
    const database = Capacitor.isNativePlatform()
      ? await openNativeDatabase(databaseName(userId))
      : await openBrowserDatabase(databaseName(userId));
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
  /** The writes the server has taken, kept in the same database. Null where nothing is. */
  taken: TakenStore | null;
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
        taken: storage,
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
  return { storage, durable: false, taken: null, destroy: storage.clear };
}

const OUTBOX_STORE = 'transactions';
/** How the library names a queued write, and this app one that the server has taken. */
const QUEUED = 'tx:';
const TAKEN = 'taken:';
/** Every key with a prefix that ends in a colon. */
const keysOf = (prefix: string) =>
  IDBKeyRange.bound(prefix, `${prefix.slice(0, -1)};`, false, true);

/**
 * The outbox's storage. Unlike the library's, which takes a failed read for an empty outbox,
 * it passes every failure on. It also lets go of the database when another tab deletes it, so
 * a sign-out there is not held up, nor the next sign-in behind it.
 */
class OutboxDatabase implements StorageAdapter, TakenStore {
  private database: IDBDatabase | null = null;
  private opening: Promise<IDBDatabase> | null = null;
  private closed = false;
  /** Another tab has deleted the database, as it signed the account out. */
  private deleted = false;

  constructor(private readonly name: string) {}

  get = (key: string) =>
    this.read((store) => store.get(key)).then((value): string | null =>
      value == null ? null : migrateTagWrites(value),
    );
  keys = () =>
    this.read((store) => store.getAllKeys()).then((keys) => keys.map((key) => String(key)));
  set = (key: string, value: string) => this.change((store) => store.put(value, key));
  delete = (key: string) => this.change((store) => store.delete(key));
  clear = () => this.change((store) => store.clear());

  take = async (id: string, value: string) => {
    // Opening it again would leave a signed-out account's write on the device.
    if (this.deleted) throw new Error('The outbox was deleted');
    await this.change((store) => {
      store.put(value, `${TAKEN}${id}`);
      return store.delete(`${QUEUED}${id}`);
    });
  };
  all = async () => {
    const keys = (await this.keys()).filter((key) => key.startsWith(TAKEN));
    const values = await Promise.all(
      keys.map((key) => this.read((store): IDBRequest<unknown> => store.get(key))),
    );
    return keys.flatMap((key, index) => {
      const value = values[index];
      return typeof value === 'string' ? [{ id: key.slice(TAKEN.length), value }] : [];
    });
  };
  forget = async (id: string) => {
    if (!this.deleted) await this.delete(`${TAKEN}${id}`);
  };

  close() {
    this.closed = true;
    this.database = null;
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
          this.database = null;
          this.opening = null;
        };
        this.database = database;
        database.onclose = forget;
        database.onversionchange = () => {
          this.deleted = true;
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
    const database = this.database ?? (await this.open());
    const store = database.transaction(OUTBOX_STORE).objectStore(OUTBOX_STORE);
    return new Promise<T>((resolve, reject) => {
      const request = ask(store);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  /** Asks the browser before it returns, so the change outlives a page that is killed then. */
  private async change(apply: (store: IDBObjectStore) => IDBRequest) {
    const database = this.database ?? (await this.open());
    // A write the user was told is queued must survive the device losing power.
    const transaction = database.transaction(OUTBOX_STORE, 'readwrite', { durability: 'strict' });
    return new Promise<void>((resolve, reject) => {
      // A successful request can still be rolled back by its transaction.
      transaction.oncomplete = () => resolve();
      transaction.onabort = () =>
        reject(transaction.error ?? new DOMException('The write was rolled back', 'AbortError'));
      apply(transaction.objectStore(OUTBOX_STORE));
      transaction.commit();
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
        // Not those the server has taken.
        const count = outbox
          .transaction(OUTBOX_STORE)
          .objectStore(OUTBOX_STORE)
          .count(keysOf(QUEUED));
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
export const deleteLocalDatabase = (userId: string) =>
  Capacitor.isNativePlatform()
    ? removeNativeDatabase(databaseName(userId))
    : removeBrowserDatabase(databaseName(userId));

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

/** Runs a collection's saves one at a time, in every page that has the database open. */
type SaveQueue = (collectionId: string, save: () => Promise<void>) => Promise<void>;

/**
 * Makes an adapter keep a collection's saved rows those of the offset saved with them, whichever
 * tabs save.
 * Every tab saves what it streams. Left to itself the package drops a save that another tab
 * numbered alike, and lets a slow tab put older rows back. The next offset saved would then
 * claim rows the device does not have, and Electric would never send them again.
 *
 * It relies on the collections syncing eagerly: then every full snapshot truncates.
 */
function saveInOrder(
  adapter: PersistenceAdapter,
  inTurn: SaveQueue,
  /** Collections of which this page streamed rows that were not saved. */
  behind: Set<string>,
) {
  const apply = adapter.applyCommittedTx.bind(adapter);

  async function save(id: string, transaction: PersistedTx) {
    const next = resumeState(transaction.collectionMetadataMutations);
    const saved = next && resumeState(await adapter.loadCollectionMetadata?.(id));
    // A page that starts over from a snapshot says so before it has one. Of rows with tags no
    // page ever resumes, so nothing is gained by saving that, and the tab that kept them up to
    // date could not go on if this page closed first.
    if (
      next?.kind === 'reset' &&
      saved?.kind === 'resume' &&
      saved.requiresTagState !== false &&
      transaction.mutations.length === 0 &&
      !transaction.truncate
    )
      return;
    if (next?.kind === 'resume') {
      const sameLog = saved?.kind === 'resume' && saved.handle === next.handle;
      if (sameLog && !isPast(next.offset, saved.offset)) {
        behind.delete(id);
        return;
      }
      if (!transaction.truncate && (!sameLog || behind.has(id))) {
        behind.add(id);
        return;
      }
    }
    const position = await adapter.getStreamPosition?.(id);
    await apply(id, {
      ...transaction,
      ...(position && {
        term: Math.max(position.latestTerm, 1),
        seq: position.latestSeq + 1,
        rowVersion: position.latestRowVersion + 1,
      }),
    });
    if (transaction.truncate) behind.delete(id);
  }

  adapter.applyCommittedTx = async (id, transaction) => {
    try {
      await inTurn(id, () => save(id, transaction));
    } catch (error) {
      // They are on screen all the same, and the next start streams them again.
      behind.add(id);
      console.warn('Could not keep rows on this device.', error);
    }
  };
}

/** The collections' adapters, each made to save in order. The packages make one per schema version. */
function orderedAdapters(persistence: PersistedCollectionPersistence, inTurn: SaveQueue) {
  const ordered = new Set<PersistenceAdapter>();
  const byCollection = new Map<string, PersistenceAdapter>();
  const behind = new Set<string>();
  const rows: SavedRows = {
    savedPosition: async (id) => {
      const metadata = await byCollection.get(id)?.loadCollectionMetadata?.(id);
      return logPosition(metadata?.find(({ key }) => key === RESUME_KEY)?.value);
    },
    isBehind: (id) => behind.has(id),
  };
  const resolve = (
    options: Parameters<
      NonNullable<PersistedCollectionPersistence['resolvePersistenceForCollection']>
    >[0],
  ) => {
    const resolved = persistence.resolvePersistenceForCollection?.(options) ?? persistence;
    if (!ordered.has(resolved.adapter)) saveInOrder(resolved.adapter, inTurn, behind);
    ordered.add(resolved.adapter);
    byCollection.set(options.collectionId, resolved.adapter);
    return resolved;
  };
  return { resolve, rows };
}

/** How long a sign-out waits for the database to close, or on Android to be deleted. */
const CLOSE_MS = 5000;

/** How long a tab that starts waits for others. */
const TURN_MS = 3000;

/**
 * Lets tabs that start at once use the database one after another: each from its first statement
 * until it has nothing more to ask. Left to themselves they hand the file to each other at every
 * statement. In Firefox that takes far longer than the statement, and a collection starts with
 * more than a dozen.
 */
function startInTurn(database: BrowserWASQLiteDatabase, name: string): BrowserWASQLiteDatabase {
  let migrated: Promise<void> | undefined;
  let running = 0;
  let turn: Promise<void> | undefined;
  let endTurn = () => {};
  const takeTurn = () =>
    new Promise<void>((begin, fail) => {
      const signal = AbortSignal.timeout(TURN_MS);
      navigator.locks
        .request(`${name}:start`, { signal }, () => {
          begin();
          return new Promise<void>((end) => {
            endTurn = end;
          });
        })
        .catch(fail);
      // A tab that is stuck must not keep the others from starting.
    }).catch(() => {});
  return {
    ...database,
    execute: async (sql, params) => {
      running += 1;
      turn ??= takeTurn();
      try {
        await turn;
        migrated ??= dropCategoryCache(
          (query) => database.execute(query),
          (statement) => database.execute(statement),
        ).catch((error: unknown) => {
          migrated = undefined;
          throw error;
        });
        await migrated;
        return await database.execute(sql, params);
      } finally {
        running -= 1;
        setTimeout(() => running === 0 && endTurn());
      }
    },
  };
}

/**
 * wa-sqlite cleans up abandoned .ahp-* directories before opening any database. Two
 * workers can list the same directory and the second removal fails with NotFoundError.
 * This lock covers just worker startup, across all accounts sharing the OPFS root.
 */
async function openInTurn(open: () => Promise<BrowserWASQLiteDatabase>) {
  const initialize = async () => {
    try {
      return await open();
    } catch (error) {
      // An older tab can still race us. TanStack terminates the failed worker and
      // reports filesystem errors as INTERNAL, without the original DOMException name.
      if (!(error instanceof Error && 'code' in error && error.code === 'INTERNAL')) throw error;
      return open();
    }
  };
  const signal = AbortSignal.timeout(TURN_MS);
  try {
    return await navigator.locks.request('bounce:opfs-open', { signal }, initialize);
  } catch (error) {
    // A stuck tab must not block startup. Aborting a pending request cancels its callback.
    if (signal.aborted && error === signal.reason) return initialize();
    throw error;
  }
}

async function openBrowserDatabase(name: string): Promise<LocalDatabase> {
  if (!navigator.storage?.getDirectory || !navigator.locks?.request)
    throw new Error('Local SQLite requires OPFS and Web Locks');
  const sqlite = await import('@tanstack/browser-db-sqlite-persistence');
  const database = await openInTurn(() =>
    sqlite.openBrowserWASQLiteOPFSDatabase({ databaseName: databaseFile(name) }),
  );
  try {
    return browserStore(name, startInTurn(database, name), sqlite);
  } catch (error) {
    await database.close?.();
    throw error;
  }
}

function browserStore(
  name: string,
  database: BrowserWASQLiteDatabase,
  {
    BrowserCollectionCoordinator,
    createBrowserWASQLitePersistence,
  }: typeof import('@tanstack/browser-db-sqlite-persistence'),
): LocalDatabase {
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
    },
  });
  // Every tab follows the server's rows by itself. Told what another tab saved, it would put
  // older rows over newer ones, and after missing a message show nothing for up to half a
  // minute while it asked a leader that may not be there.
  coordinator.publish = () => {};
  const { resolve, rows } = orderedAdapters(persistence, (id, save) =>
    navigator.locks.request(`${name}:${id}:save`, save),
  );
  return {
    persistence: {
      ...persistence,
      coordinator,
      resolvePersistenceForCollection: (options) => {
        const resolved = resolve(options);
        adapters.set(options.collectionId, resolved.adapter);
        return { ...resolved, coordinator };
      },
    },
    rows,
    destroy: async () => {
      coordinator.dispose();
      // One that does not answer would keep the account from ever leaving. Its files cannot be
      // deleted then, which the next page does (`finishSignOuts`).
      await Promise.race([
        database.close?.(),
        new Promise((resolve) => setTimeout(resolve, CLOSE_MS)),
      ]);
      await removeBrowserDatabase(name);
    },
  };
}

let connections: Promise<SQLiteConnection> | null = null;

/**
 * The page's connections to the app's databases. One object for the whole page: a second knows
 * none of the first's connections, and its check would close them.
 */
function nativeConnections() {
  connections ??= (async () => {
    const { CapacitorSQLite, SQLiteConnection } = await import('@capacitor-community/sqlite');
    const sqlite = new SQLiteConnection(CapacitorSQLite);
    // Native connections outlive a page load, and so does a transaction that the earlier page left
    // half done. Closing its connection would keep that open, and the database locked until the
    // app's process ends. Rejects for a database without a connection, and where there is none.
    const { values = [] } = await CapacitorSQLite.getDatabaseList().catch(() => ({ values: [] }));
    await Promise.allSettled(
      values.map((file) =>
        CapacitorSQLite.rollbackTransaction({ database: String(file).replace(/SQLite\.db$/, '') }),
      ),
    );
    await sqlite.checkConnectionsConsistency();
    return sqlite;
  })();
  // Rejects for whoever is waiting; the next one to ask tries again.
  connections.catch(() => {
    connections = null;
  });
  return connections;
}

async function openNativeConnection(name: string) {
  const sqlite = await nativeConnections();
  if ((await sqlite.isConnection(name, false)).result) {
    const connection = await sqlite.retrieveConnection(name, false);
    if (!(await connection.isDBOpen()).result) await connection.open();
    return connection;
  }
  const connection = await sqlite.createConnection(name, false, 'no-encryption', 1, false);
  await connection.open();
  return connection;
}

/**
 * Deletes a database, open or not. Gives up on one that does not answer, which would keep the
 * account from ever leaving: the next page tries again (`finishSignOuts`).
 */
function removeNativeDatabase(name: string) {
  return Promise.race([
    deleteNativeDatabase(name),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('The database did not answer.')), CLOSE_MS),
    ),
  ]);
}

async function deleteNativeDatabase(name: string) {
  const sqlite = await nativeConnections();
  // Opening one that is gone would make it. Every start asks about signed-out accounts.
  const connected = (await sqlite.isConnection(name, false)).result;
  if (!connected && !(await sqlite.isDatabase(name)).result) return;
  const connection = await openNativeConnection(name);
  await connection.delete();
  await sqlite.closeConnection(name, false);
}

async function openNativeDatabase(name: string): Promise<LocalDatabase> {
  const { createCapacitorSQLitePersistence } = await import(
    '@tanstack/capacitor-db-sqlite-persistence'
  );
  const database = await openNativeConnection(name);
  await dropCategoryCache(
    async (sql) => (await database.query(sql)).values ?? [],
    (sql) => database.execute(sql, false),
  );
  const persistence = createCapacitorSQLitePersistence({ database });
  // The app is one page, so saves only wait for one another here. Live reload serves it from an
  // origin without Web Locks.
  const saving = new Map<string, Promise<void>>();
  const { resolve, rows } = orderedAdapters(persistence, (id, save) => {
    const saved = (saving.get(id) ?? Promise.resolve()).then(save, save);
    saving.set(id, saved);
    return saved;
  });
  return {
    persistence: { ...persistence, resolvePersistenceForCollection: resolve },
    rows,
    destroy: () => removeNativeDatabase(name),
  };
}

/**
 * Whether writes can be sent: the device has a connection, and the server and this app speak
 * one protocol. The Android app asks the OS rather than trusting the WebView's `navigator.onLine`.
 */
export function createOnlineDetector(): OnlineDetector & { isConnected: () => boolean } {
  const network = Capacitor.isNativePlatform()
    ? new NativeOnlineDetector()
    : new WebOnlineDetector();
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

class NativeOnlineDetector extends WebOnlineDetector {
  private connected = navigator.onLine;
  private disposed = false;
  private readonly listener = Network.addListener('networkStatusChange', (status) =>
    this.update(status.connected),
  );

  constructor() {
    super();
    void Network.getStatus()
      .then((status) => this.update(status.connected))
      .catch(() => {});
  }

  private update(connected: boolean) {
    if (this.disposed || connected === this.connected) return;
    this.connected = connected;
    // Listeners check `isOnline`, so telling them about a lost connection is harmless.
    this.notifyOnline();
  }

  override isOnline() {
    return this.connected;
  }

  override dispose() {
    this.disposed = true;
    void this.listener.then((handle) => handle.remove()).catch(() => {});
    super.dispose();
  }
}
