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
import { onServerBack, serverGivesRows } from './compatibility';
import { finishedWrites } from './finishedWrites';
import { isPast, type LogPosition, logPosition, resumeState } from './shapeLog';
import type { GoesOn } from './signOutMark';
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
  /** Settles as `work` on its rows does, or once the database has answered nothing for too long. */
  whileAnswering: (work: Promise<void>) => Promise<void>;
  /** Closes the database, and deletes it if the sign-out `goesOn`. The page must reload afterwards. */
  destroy: (goesOn: GoesOn) => Promise<void>;
};

const databaseName = (userId: string) => `bounce-${userId}`;
/** Names the user's outbox, and the lock of the tab that keeps it. */
export const outboxName = (userId: string) => `bounce-outbox-${userId}`;

/**
 * Opens the user's database, or returns null when this device cannot keep one. `onUnread` is called
 * for a collection whose rows it then cannot read. That one has to start over, which it does as if
 * the device had none.
 */
export async function openLocalDatabase(
  userId: string,
  onUnread: (collectionId: string) => void = () => {},
): Promise<LocalDatabase | null> {
  try {
    const database = Capacitor.isNativePlatform()
      ? await openNativeDatabase(databaseName(userId), onUnread)
      : await openBrowserDatabase(databaseName(userId), onUnread);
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
  /**
   * Takes writes out and stores others anew, all or nothing: a page that closes meanwhile must not
   * leave a write without the one it needs.
   */
  rewrite: (
    gone: readonly string[],
    kept: readonly { id: string; value: string }[],
  ) => Promise<void>;
  /** Whether a sign-out has deleted it, also in another tab. What this page still has of it is gone. */
  isDeleted: () => boolean;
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
        rewrite: storage.rewrite,
        isDeleted: () => storage.isClosed,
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
  return {
    storage,
    durable: false,
    taken: null,
    rewrite: storage.rewrite,
    isDeleted: () => false,
    destroy: storage.clear,
  };
}

const OUTBOX_STORE = 'transactions';
/** How the library names a queued write, and this app one that the server has taken. */
const QUEUED = 'tx:';
const TAKEN = 'taken:';
/** Every key with a prefix that ends in a colon. */
const keysOf = (prefix: string) =>
  IDBKeyRange.bound(prefix, `${prefix.slice(0, -1)};`, false, true);

/**
 * Has the browser finish a transaction by itself. It otherwise ends one only after the page has heard
 * the last answer, and undoes it, with all that wait behind it, if the page goes away before that.
 * A page that is busy drawing a change hears late. Webviews from before 2019 cannot do this.
 */
const commitNow = ({ transaction }: IDBObjectStore) => transaction.commit?.();

/**
 * The outbox's storage. Unlike the library's, which takes a failed read for an empty outbox,
 * it passes every failure on. It also lets go of the database when another tab deletes it, so
 * a sign-out there is not held up, nor the next sign-in behind it.
 */
class OutboxDatabase implements StorageAdapter, TakenStore {
  private database: IDBDatabase | null = null;
  private opening: Promise<IDBDatabase> | null = null;
  /** It was deleted, here or by another tab, as the account signed out. Opened, it would be back. */
  private closed = false;

  constructor(private readonly name: string) {}

  get isClosed() {
    return this.closed;
  }

  get = (key: string) =>
    this.read((store) => store.get(key)).then((value): string | null =>
      value == null ? null : migrateTagWrites(value),
    );
  keys = () =>
    this.read((store) => store.getAllKeys()).then((keys) => keys.map((key) => String(key)));
  set = (key: string, value: string) => this.change((store) => store.put(value, key));
  delete = (key: string) => this.change((store) => store.delete(key));
  clear = () => this.change((store) => store.clear());
  rewrite: Outbox['rewrite'] = (gone, kept) =>
    this.change((store) => {
      for (const id of gone) store.delete(`${QUEUED}${id}`);
      for (const { id, value } of kept) store.put(value, `${QUEUED}${id}`);
    });

  take = async (id: string, value: string) => {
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
  /**
   * One transaction could read and write too, but it would stay open until this page has heard what it
   * read. A change made meanwhile, in any tab, would wait behind it, and be lost if its page went away.
   * So the two parts are committed as they are made, and a lock keeps other tabs out in between. Each
   * record has its own, since a tab that is busy keeps it until it has heard both answers.
   */
  revise = async (id: string, revise: (value: string) => string | null) => {
    const key = `${TAKEN}${id}`;
    const run = async () => {
      const kept = await this.read((store): IDBRequest<unknown> => store.get(key));
      if (typeof kept !== 'string') return;
      const next = revise(kept);
      if (next === null) await this.delete(key);
      else if (next !== kept) await this.set(key, next);
    };
    // Only the Android app keeps taken writes without locks, with live reload, and it is one page. A
    // browser without them keeps no rows (`openBrowserDatabase`), and so nothing here.
    await (navigator.locks ? navigator.locks.request(`${this.name}:${key}`, run) : run());
  };
  forget = (id: string, value?: string) =>
    this.revise(id, (kept) => (value === undefined || kept === value ? null : kept));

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
          this.closed = true;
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
      // Changes wait for the reads before them.
      commitNow(store);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  /** Asks the browser before it returns, so the change outlives a page that is killed then. */
  private async change(apply: (store: IDBObjectStore) => void) {
    const database = this.database ?? (await this.open());
    // A write the user was told is queued must survive the device losing power.
    const transaction = database.transaction(OUTBOX_STORE, 'readwrite', { durability: 'strict' });
    return new Promise<void>((resolve, reject) => {
      // A successful request can still be rolled back by its transaction.
      transaction.oncomplete = () => resolve();
      transaction.onabort = () =>
        reject(transaction.error ?? new DOMException('The write was rolled back', 'AbortError'));
      const store = transaction.objectStore(OUTBOX_STORE);
      apply(store);
      commitNow(store);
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
  rewrite: Outbox['rewrite'] = async (gone, kept) => {
    for (const id of gone) this.entries.delete(`${QUEUED}${id}`);
    for (const { id, value } of kept) this.entries.set(`${QUEUED}${id}`, value);
  };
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
export async function countQueuedWrites(userId: string): Promise<number> {
  if (typeof indexedDB === 'undefined') return 0;
  // Before the outbox is read, or one that leaves it in between would count.
  const finished = await finishedWrites(outboxName(userId));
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
        const store = outbox.transaction(OUTBOX_STORE).objectStore(OUTBOX_STORE);
        const queued = store.getAllKeys(keysOf(QUEUED));
        // The tab that keeps the outbox may be waiting to store a change.
        commitNow(store);
        queued.onsuccess = () =>
          resolve(
            queued.result.filter((key) => !finished.has(String(key).slice(QUEUED.length))).length,
          );
        queued.onerror = () => reject(queued.error);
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
export const deleteLocalDatabase = (userId: string, goesOn: GoesOn) =>
  Capacitor.isNativePlatform()
    ? removeNativeDatabase(databaseName(userId), goesOn)
    : removeBrowserDatabase(databaseName(userId), goesOn);

const databaseFile = (name: string) => `${name}.sqlite`;

/**
 * The VFS keeps a database and its journals as files named after it. Rejects if any is left, as one
 * that a tab still has open is, once it has deleted what it can. What is left once the sign-out no
 * longer `goesOn` is the new session's.
 */
async function removeBrowserDatabase(name: string, goesOn: GoesOn) {
  // Only offered to secure origins; without it there was never a database.
  const root = await navigator.storage?.getDirectory?.();
  if (!root) return;
  const file = databaseFile(name);
  const files: string[] = [];
  // With the extension, or an account whose id starts with this one's would lose its database.
  for await (const entry of root.keys()) if (entry.startsWith(file)) files.push(entry);
  const errors: unknown[] = [];
  // The database sorts before its journals. While it is there they stay too: its account may sign
  // in again and open it, and one cut off in the middle of a save is broken without its journal.
  for (const entry of files.sort()) {
    if (!(await goesOn())) return;
    try {
      await root.removeEntry(entry, { recursive: true });
    } catch (error) {
      if (entry === file) throw error;
      errors.push(error);
    }
  }
  if (errors.length > 0) throw errors.find(isInUse) ?? errors[0];
}

/** Whether a database was not deleted because a tab, maybe one that is closing, has it open. */
export const isInUse = (error: unknown) =>
  error instanceof DOMException && error.name === 'NoModificationAllowedError';

/** Runs a collection's saves one at a time, in every page that has the database open. */
type SaveQueue = (collectionId: string, save: () => Promise<void>) => Promise<void>;

/** The collections of which this page has more than the device, by why. */
type Unsaved = {
  /** It streamed rows that were not saved, and may go on once they are. */
  behind: Set<string>;
  /** The device did not give its rows. The page has the server's, and saves none of them. */
  unread: Set<string>;
  /** When the database last answered. It does one thing at a time, for every collection. */
  answeredAt: number;
};

/** How long the database may answer nothing before a page stops counting on it. */
const READ_MS = 10_000;

/** How much longer the database may answer nothing. None is left of a silent one's time. */
const timeLeft = ({ answeredAt }: Unsaved) => answeredAt + READ_MS - performance.now();

/**
 * Calls back once the database has answered nothing for `READ_MS`, and after as long again if told
 * to go on, or after the time it is told. One that is busy with other collections is not silent: a cold
 * start has some twenty of them in line. Returns how to stop.
 */
function onSilence(unsaved: Unsaved, onSilent: (goOn: (ms?: number) => void) => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const wait = (ms = READ_MS) => {
    timer = setTimeout(() => {
      const left = timeLeft(unsaved);
      if (left > 0) wait(left);
      else onSilent(wait);
    }, ms);
  };
  wait();
  return () => clearTimeout(timer);
}

/**
 * Settles as the read of a collection does, but rejects one of a silent database while the server
 * gives that collection's rows instead. Offline, behind a proxy that refuses the tables, or with sync
 * paused until an update or a sign-in, the device's are all there is, so it waits on.
 */
function readOrGiveUp<T>(id: string, reading: Promise<T>, unsaved: Unsaved) {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const stop = onSilence(unsaved, (goOn) =>
      serverGivesRows(id).then((givesRows) => {
        if (settled) return;
        // The server can take a while to say so, and the database may have answered meanwhile.
        const left = timeLeft(unsaved);
        if (left > 0) goOn(left);
        else if (givesRows) reject(new Error('The database does not answer.'));
        else goOn();
      }),
    );
    reading.then(resolve, reject).finally(() => {
      unsaved.answeredAt = performance.now();
      settled = true;
      stop();
    });
  });
}

/**
 * Makes an adapter keep a collection's saved rows those of the offset saved with them, whichever
 * tabs save.
 * Every tab saves what it streams. Left to itself the package drops a save that another tab
 * numbered alike, and lets a slow tab put older rows back. The next offset saved would then
 * claim rows the device does not have, and Electric would never send them again.
 *
 * It relies on the collections syncing eagerly, so that every full snapshot truncates, and on each
 * save naming the offset of its own rows (`ShapeLogs.fetchFor`).
 */
function saveInOrder(
  adapter: PersistenceAdapter,
  inTurn: SaveQueue,
  unsaved: Unsaved,
  onUnread: (collectionId: string) => void,
) {
  const { behind, unread } = unsaved;
  const apply = adapter.applyCommittedTx.bind(adapter);
  const load = adapter.loadCollectionMetadata?.bind(adapter);
  const streamPosition = adapter.getStreamPosition?.bind(adapter);
  const loadRows = adapter.loadSubset.bind(adapter);
  /** Collections whose rows this page has read. */
  const read = new Set<string>();

  async function save(id: string, transaction: PersistedTx) {
    const next = resumeState(transaction.collectionMetadataMutations);
    const saved = next && resumeState(await load?.(id));
    // A page that starts over from a snapshot says so before it has one. The saved rows are still
    // those of their offset, so the next page can go on from there if this one closes first, as
    // can the tab that kept them up to date. If it cannot, it finds out as this one did
    // (`Stream.takeSnapshot`).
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
    const position = await streamPosition?.(id);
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
    if (unread.has(id)) return;
    try {
      await inTurn(id, () => save(id, transaction));
      unsaved.answeredAt = performance.now();
    } catch (error) {
      // They are on screen all the same, and the next start streams them again.
      behind.add(id);
      console.warn('Could not keep rows on this device.', error);
    }
  };
  /** What a collection asks as it starts. Without the device it starts as on a new one. */
  async function start<T>(id: string, ask: () => Promise<T>, nothing: T) {
    if (unread.has(id)) return nothing;
    try {
      return await readOrGiveUp(id, ask(), unsaved);
    } catch (error) {
      giveUp(id, error);
      return nothing;
    }
  }
  function giveUp(id: string, error: unknown) {
    unread.add(id);
    console.warn(`This page takes all of ${id} from the server.`, error);
  }
  if (streamPosition)
    adapter.getStreamPosition = (id) =>
      start(id, () => streamPosition(id), { latestTerm: 0, latestSeq: 0, latestRowVersion: 0 });
  // Also asked as a collection starts again in an open page: it goes on from the saved offset
  // then, with nothing missing before it.
  if (load)
    adapter.loadCollectionMetadata = (id) => {
      const ask = async () => {
        let metadata: Awaited<ReturnType<typeof load>> = [];
        await inTurn(id, async () => {
          metadata = await load(id);
          behind.delete(id);
        });
        return metadata;
      };
      return start(id, ask, []);
    };
  adapter.loadSubset = async (id, ...asked) => {
    if (unread.has(id)) return [];
    if (read.has(id)) return loadRows(id, ...asked);
    try {
      const rows = await readOrGiveUp(id, loadRows(id, ...asked), unsaved);
      read.add(id);
      return rows;
    } catch (error) {
      // The stream goes on from the device's offset by now, which needs its rows.
      giveUp(id, error);
      onUnread(id);
      return [];
    }
  };

  /** How far along the log the collection's saved rows are. */
  return async (id: string) => logPosition(resumeState(await load?.(id)));
}

/** The collections' adapters, each made to save in order. The packages make one per schema version. */
function orderedAdapters(
  persistence: PersistedCollectionPersistence,
  inTurn: SaveQueue,
  onUnread: (collectionId: string) => void,
) {
  type Position = () => Promise<LogPosition | null>;
  const ordered = new Map<PersistenceAdapter, ReturnType<typeof saveInOrder>>();
  const positions = new Map<string, Position>();
  const unsaved: Unsaved = {
    behind: new Set(),
    unread: new Set(),
    answeredAt: Number.NEGATIVE_INFINITY,
  };
  const resolve = (
    options: Parameters<
      NonNullable<PersistedCollectionPersistence['resolvePersistenceForCollection']>
    >[0],
  ) => {
    const resolved = persistence.resolvePersistenceForCollection?.(options) ?? persistence;
    const { adapter } = resolved;
    const position = ordered.get(adapter) ?? saveInOrder(adapter, inTurn, unsaved, onUnread);
    ordered.set(adapter, position);
    positions.set(options.collectionId, () => position(options.collectionId));
    return resolved;
  };
  const rows: SavedRows = {
    savedPosition: async (id) => {
      if (unsaved.unread.has(id)) throw new Error(`The device did not give the rows of ${id}.`);
      const reading = positions.get(id)?.();
      return reading ? readOrGiveUp(id, reading, unsaved) : null;
    },
    isBehind: (id) => unsaved.behind.has(id) || unsaved.unread.has(id),
  };
  const whileAnswering = (work: Promise<void>) =>
    new Promise<void>((resolve, reject) => {
      const stop = onSilence(unsaved, () => {
        console.warn('This page goes on without a database that does not answer.');
        resolve();
      });
      work.then(resolve, reject).finally(stop);
    });
  return { resolve, rows, whileAnswering };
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

async function openBrowserDatabase(
  name: string,
  onUnread: (collectionId: string) => void,
): Promise<LocalDatabase> {
  if (!navigator.storage?.getDirectory || !navigator.locks?.request)
    throw new Error('Local SQLite requires OPFS and Web Locks');
  const sqlite = await import('@tanstack/browser-db-sqlite-persistence');
  const database = await openInTurn(() =>
    sqlite.openBrowserWASQLiteOPFSDatabase({ databaseName: databaseFile(name) }),
  );
  try {
    return browserStore(name, startInTurn(database, name), sqlite, onUnread);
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
  onUnread: (collectionId: string) => void,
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
  let letGo = () => {};
  const closed = new Promise<void>((resolve) => {
    letGo = resolve;
  });
  /**
   * What closing the database cuts off never ends. It gives up its turn all the same: a tab that is
   * stuck after that would keep the collection from every page of the account's next session.
   */
  const inTurn: SaveQueue = (id, save) =>
    new Promise((resolve, reject) => {
      const work = () => {
        const saving = save();
        saving.then(resolve, reject);
        return Promise.race([saving, closed]);
      };
      navigator.locks.request(`${name}:${id}:save`, work).catch(reject);
    });
  const { resolve, ...device } = orderedAdapters(persistence, inTurn, onUnread);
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
    ...device,
    destroy: async (goesOn) => {
      coordinator.dispose();
      // One that does not answer would keep the account from ever leaving. Its files cannot be
      // deleted then, which the next page does (`finishSignOuts`).
      await Promise.race([
        // Only then can this page save nothing more, also if closing failed: its worker has ended.
        Promise.resolve(database.close?.()).finally(letGo),
        new Promise((resolve) => setTimeout(resolve, CLOSE_MS)),
      ]);
      await removeBrowserDatabase(name, goesOn);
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
function removeNativeDatabase(name: string, goesOn: GoesOn) {
  return Promise.race([
    deleteNativeDatabase(name, goesOn),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('The database did not answer.')), CLOSE_MS),
    ),
  ]);
}

async function deleteNativeDatabase(name: string, goesOn: GoesOn) {
  const sqlite = await nativeConnections();
  // Opening one that is gone would make it. Every start asks about signed-out accounts.
  const connected = (await sqlite.isConnection(name, false)).result;
  if (!connected && !(await sqlite.isDatabase(name)).result) return;
  const connection = await openNativeConnection(name);
  // It can go on after its time is up, and the account sign in again.
  if (!(await goesOn())) return;
  await connection.delete();
  await sqlite.closeConnection(name, false);
}

async function openNativeDatabase(
  name: string,
  onUnread: (collectionId: string) => void,
): Promise<LocalDatabase> {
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
  const inTurn: SaveQueue = (id, save) => {
    const saved = (saving.get(id) ?? Promise.resolve()).then(save, save);
    saving.set(id, saved);
    return saved;
  };
  const { resolve, ...device } = orderedAdapters(persistence, inTurn, onUnread);
  return {
    persistence: { ...persistence, resolvePersistenceForCollection: resolve },
    ...device,
    destroy: (goesOn) => removeNativeDatabase(name, goesOn),
  };
}

/**
 * Whether writes can be sent: the device has a connection, and the server and this app speak
 * one protocol. The Android app asks the OS rather than trusting the WebView's `navigator.onLine`.
 */
export function createOnlineDetector(): OnlineDetector & {
  isConnected: () => boolean;
  /** As `subscribe`, but not when only the outbox is woken, as it is when the server is back. */
  onConnection: (listener: () => void) => () => void;
  /** Has the outbox send at once what waits for its next try, by then up to 78 seconds away. */
  wakeOutbox: () => void;
} {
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
  let onlyOutbox = false;
  const wakeOutbox = () => {
    onlyOutbox = true;
    network.notifyOnline();
    onlyOutbox = false;
  };
  const stopListening = onServerBack(wakeOutbox);
  return {
    isOnline: () => network.isOnline() && !blocked,
    isConnected: () => network.isOnline(),
    subscribe: (listener) => network.subscribe(listener),
    onConnection: (listener) =>
      network.subscribe(() => {
        if (!onlyOutbox) listener();
      }),
    wakeOutbox,
    notifyOnline: () => network.notifyOnline(),
    dispose: () => {
      unsubscribe();
      stopListening();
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
