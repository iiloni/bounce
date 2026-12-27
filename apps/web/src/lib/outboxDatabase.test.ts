import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteOutbox, openOutbox } from './localStore';

type Request = { result?: unknown; error?: unknown; onsuccess?: () => void };

/**
 * As much of IndexedDB as the outbox uses, for tabs that share it. Transactions run one after another,
 * and take nothing more once they are committed. A deletion waits until every connection is closed.
 */
function sharedIndexedDb() {
  type Connection = { close: () => void; onversionchange?: () => void };
  const databases = new Map<string, Map<string, string>>();
  const connections = new Map<Connection, string>();
  const deletions = new Map<string, () => void>();
  let last: Promise<unknown> = Promise.resolve();
  const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve));
  const deleteUnused = (name: string) => {
    if ([...connections.values()].includes(name)) return;
    deletions.get(name)?.();
    deletions.delete(name);
  };

  function connect(name: string, entries: Map<string, string>) {
    const connection = {
      close: () => {
        connections.delete(connection);
        void last.then(() => deleteUnused(name));
      },
      transaction: () => {
        if (!connections.has(connection)) throw new DOMException('Closed', 'InvalidStateError');
        const asked: (() => void)[] = [];
        let isDone = false;
        const ask = (work: () => unknown) => {
          if (isDone) throw new DOMException('Committed', 'TransactionInactiveError');
          const request: Request = {};
          asked.push(() => {
            request.result = work();
            request.onsuccess?.();
          });
          return request;
        };
        const transaction = {
          oncomplete: () => {},
          commit: () => {
            isDone = true;
          },
          objectStore: () => ({
            transaction,
            get: (key: string) => ask(() => entries.get(key)),
            getAllKeys: () => ask(() => [...entries.keys()]),
            put: (value: string, key: string) => ask(() => entries.set(key, value)),
            delete: (key: string) => ask(() => entries.delete(key)),
          }),
        };
        last = last.then(async () => {
          await nextTask();
          for (let next = asked.shift(); next; next = asked.shift()) next();
          isDone = true;
          transaction.oncomplete();
        });
        return transaction;
      },
    };
    connections.set(connection, name);
    return connection;
  }

  return {
    databases,
    indexedDB: {
      open: (name: string) => {
        const request: Request & { onupgradeneeded?: () => void } = {};
        void nextTask().then(() => {
          const entries = databases.get(name) ?? new Map<string, string>();
          databases.set(name, entries);
          request.result = connect(name, entries);
          request.onsuccess?.();
        });
        return request;
      },
      deleteDatabase: (name: string) => {
        const request: Request & { onblocked?: () => void } = {};
        deletions.set(name, () => {
          databases.delete(name);
          request.onsuccess?.();
        });
        void nextTask().then(() => {
          for (const [connection, of] of connections)
            if (of === name) connection.onversionchange?.();
          deleteUnused(name);
        });
        return request;
      },
    },
  };
}

/** Web Locks as browsers grant them to every tab: one holder per name, the rest in line. */
function sharedLocks() {
  const lines = new Map<string, Promise<unknown>>();
  const request = (name: string, run: () => Promise<unknown>) => {
    const turn = (lines.get(name) ?? Promise.resolve()).then(run, run);
    lines.set(name, turn);
    return turn;
  };
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request } });
}

const OUTBOX = 'bounce-outbox-ada';
let databases: ReturnType<typeof sharedIndexedDb>['databases'];
beforeEach(() => {
  const shared = sharedIndexedDb();
  databases = shared.databases;
  vi.stubGlobal('indexedDB', shared.indexedDB);
  sharedLocks();
});
afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'locks');
});

async function openTab() {
  const { storage, taken, destroy } = await openOutbox('ada');
  if (!taken) throw new Error('Nothing is kept');
  return { storage, taken, destroy };
}

describe('a write the server has taken', () => {
  it('leaves the outbox as it is kept, and is forgotten only as it was found', async () => {
    const { storage, taken } = await openTab();
    await storage.set('tx:1', 'write');
    await taken.take('1', 'moved on');
    expect(await storage.keys()).toEqual(['taken:1']);
    await taken.forget('1', 'as found');
    expect(await taken.all()).toEqual([{ id: '1', value: 'moved on' }]);
    await taken.forget('1', 'moved on');
    expect(await taken.all()).toEqual([]);
  });

  it('is read and stored by one tab at a time, so that neither undoes the other', async () => {
    const tabs = [await openTab(), await openTab()] as const;
    await tabs[0].taken.take('1', '0');
    await Promise.all(
      Array.from({ length: 20 }, (_, index) =>
        tabs[index % 2]?.taken.revise('1', (value) => String(Number(value) + 1)),
      ),
    );
    expect(await tabs[0].taken.all()).toEqual([{ id: '1', value: '20' }]);
  });

  it('has its place kept, and changes stored, while another tab is busy with another one', async () => {
    const { storage, taken } = await openTab();
    for (const id of ['1', '2']) await taken.take(id, 'kept');
    void navigator.locks.request(`${OUTBOX}:taken:1`, () => new Promise(() => {}));
    void taken.revise('1', () => 'later');
    await taken.revise('2', () => 'later');
    await storage.set('tx:3', 'write');
    await taken.take('3', 'taken');
    expect(await taken.all()).toEqual([
      { id: '1', value: 'kept' },
      { id: '2', value: 'later' },
      { id: '3', value: 'taken' },
    ]);
  });

  it('does not come back once another tab has forgotten it', async () => {
    const tabs = [await openTab(), await openTab()] as const;
    for (const [first, second] of [tabs, [tabs[1], tabs[0]] as const]) {
      await first.taken.take('1', 'kept');
      const later = () => second.taken.revise('1', (value) => `${value}, later`);
      await Promise.all([later(), first.taken.forget('1'), later()]);
      await later();
      expect(await first.storage.keys()).toEqual([]);
    }
  });

  it.each(['before it is compared', 'while it waits for its turn', 'while it is compared'])(
    'stays deleted with its account when that signs out in another tab %s',
    async (when) => {
      const { taken } = await openTab();
      await taken.take('1', 'kept');
      const signOut = () => deleteOutbox('ada');
      if (when === 'before it is compared') await signOut();
      let endTurn = () => {};
      if (when === 'while it waits for its turn')
        void navigator.locks.request(
          `${OUTBOX}:taken:1`,
          () =>
            new Promise<void>((resolve) => {
              endTurn = resolve;
            }),
        );
      let deleting: Promise<void> | undefined;
      const compare = vi.fn((value: string) => {
        deleting = signOut();
        return `${value}, later`;
      });
      const revised = taken.revise('1', compare).catch(String);
      if (when === 'while it waits for its turn') await signOut();
      endTurn();
      await revised;
      await deleting;
      expect(compare).toHaveBeenCalledTimes(when === 'while it is compared' ? 1 : 0);
      await vi.waitFor(() => expect([...databases.keys()]).toEqual([]));
      // And nothing that this tab still does makes the database again, or waits for its lock.
      await expect(taken.revise('1', () => 'back')).rejects.toThrow('deleted');
      await expect(taken.forget('1')).rejects.toThrow('deleted');
      expect([...databases.keys()]).toEqual([]);
    },
  );

  it('stays deleted when this tab signs out while it compares', async () => {
    const { taken, destroy } = await openTab();
    await taken.take('1', 'kept');
    let destroying: Promise<void> | undefined;
    const revised = taken.revise('1', (value) => {
      destroying = destroy();
      return `${value}, later`;
    });
    await expect(revised).rejects.toThrow('deleted');
    await destroying;
    expect([...databases.keys()]).toEqual([]);
  });

  it('is compared and forgotten without Web Locks too, where there is one page', async () => {
    Reflect.deleteProperty(navigator, 'locks');
    const { taken } = await openTab();
    await taken.take('1', 'kept');
    await taken.revise('1', (value) => `${value}, later`);
    expect(await taken.all()).toEqual([{ id: '1', value: 'kept, later' }]);
    await taken.forget('1', 'kept');
    expect(await taken.all()).toHaveLength(1);
    await taken.forget('1');
    await taken.revise('1', () => 'back');
    expect(await taken.all()).toEqual([]);
  });
});
