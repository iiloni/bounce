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
import { z } from 'zod';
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
  private database: IDBDatabase | null = null;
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

/** How far along Electric's log of a shape the saved rows are, which it saves with them. */
const resumeSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('resume'),
    handle: z.string(),
    offset: z.string(),
    requiresTagState: z.boolean().optional(),
  }),
  z.object({ kind: z.literal('reset') }),
]);

function resumeState(metadata: readonly { key: string; value?: unknown }[] = []) {
  const state = metadata.find(({ key }) => key === 'electric:resume');
  return resumeSchema.safeParse(state?.value).data;
}

/** Whether Electric's log offset `a` is past `b`. They look like `26800584_4` or `0_inf`. */
function isPast(a: string, b: string) {
  const parts = (offset: string) => offset.split('_').map((n) => (n === 'inf' ? Infinity : +n));
  const [tx = 0, op = 0] = parts(a);
  const [otherTx = 0, otherOp = 0] = parts(b);
  return tx > otherTx || (tx === otherTx && op > otherOp);
}

/**
 * Makes an adapter keep a collection's saved rows those of the offset saved with them, whichever
 * tabs save.
 * Every tab saves what it streams. Left to itself the package drops a save that another tab
 * numbered alike, and lets a slow tab put older rows back. The next offset saved would then
 * claim rows the device does not have, and Electric would never send them again.
 *
 * It relies on the collections syncing eagerly: then every full snapshot truncates.
 */
function saveInOrder(adapter: PersistenceAdapter, name: string) {
  const apply = adapter.applyCommittedTx.bind(adapter);
  /** Collections of which this page streamed rows that were not saved. */
  const behind = new Set<string>();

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
      await navigator.locks.request(`${name}:${id}:save`, () => save(id, transaction));
    } catch (error) {
      // They are on screen all the same, and the next start streams them again.
      behind.add(id);
      console.warn('Could not keep rows on this device.', error);
    }
  };
}

/** How long a tab that starts waits for others. */
const TURN_MS = 3000;

/**
 * Lets tabs that start at once use the database one after another: each from its first statement
 * until it has nothing more to ask. Left to themselves they hand the file to each other at every
 * statement. In Firefox that takes far longer than the statement, and a collection starts with
 * more than a dozen.
 */
function startInTurn(database: BrowserWASQLiteDatabase, name: string): BrowserWASQLiteDatabase {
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
        return await database.execute(sql, params);
      } finally {
        running -= 1;
        setTimeout(() => running === 0 && endTurn());
      }
    },
  };
}

async function openBrowserDatabase(name: string): Promise<LocalDatabase> {
  const {
    BrowserCollectionCoordinator,
    createBrowserWASQLitePersistence,
    openBrowserWASQLiteOPFSDatabase,
  } = await import('@tanstack/browser-db-sqlite-persistence');
  const database = startInTurn(
    await openBrowserWASQLiteOPFSDatabase({ databaseName: databaseFile(name) }),
    name,
  );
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
  // The package makes one per schema version.
  const ordered = new Set<PersistenceAdapter>();
  return {
    persistence: {
      ...persistence,
      coordinator,
      resolvePersistenceForCollection: (options) => {
        const resolved = persistence.resolvePersistenceForCollection?.(options) ?? persistence;
        if (!ordered.has(resolved.adapter)) saveInOrder(resolved.adapter, name);
        ordered.add(resolved.adapter);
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
