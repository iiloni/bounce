import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { persistedCollectionOptions } from '@tanstack/db-sqlite-persistence-core';
import { electricCollectionOptions } from '@tanstack/electric-db-collection';
import { createCollection, createTransaction, type PendingMutation } from '@tanstack/react-db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openLocalDatabase } from './localStore';
import { ShapeLogs } from './shapeLog';
import { retryingShape } from './shapeRetry';
import { updateSyncStatus } from './syncStatus';
import { type TakenStore, TakenWrites } from './takenWrites';

const mocks = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock('./compatibility', () => ({
  areTablesTurnedAway: () => turnedAway,
  // It also settles when the server speaks another protocol.
  checkCompatibility: async () => {
    if (!online) throw new Error('Offline');
  },
}));
vi.mock('@tanstack/browser-db-sqlite-persistence', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/browser-db-sqlite-persistence')>()),
  openBrowserWASQLiteOPFSDatabase: mocks.open,
}));

type Row = { id: string; text: string };
const ROWS = /^\s*SELECT key, value, metadata, row_version/;
const POSITION = /FROM collection_metadata/;

let sqlite: DatabaseSync;
/** The queries of the device's database that fail, as ones to a damaged file would. */
let broken: RegExp | null;
/** Whether the server answers when it is asked if it is there. */
let online: boolean;
/** Whether a proxy asks for a sign-in instead of letting the tables through. */
let turnedAway: boolean;
/** Holds the device's rows back from a page that starts, until it is resolved. */
let reading: Promise<void>;
/** How long the device takes over the rows of each collection. */
let slowness: number;
/** Holds back every save but the first of a page, which then never happens: the page closed. */
let savesLeft: number;
/** Of each test its own: Electric's client remembers by it which logs the server no longer has. */
let shapeUrl: string;
let tests = 0;
const openPages: { close: () => Promise<void> }[] = [];

beforeEach(() => {
  tests += 1;
  shapeUrl = `https://bounce.example/${tests}/api/shapes/tags`;
  sqlite = new DatabaseSync(':memory:');
  reading = Promise.resolve();
  slowness = 0;
  broken = null;
  online = true;
  turnedAway = false;
  savesLeft = Number.POSITIVE_INFINITY;
  mocks.open.mockImplementation(async () => ({
    execute: async (sql: string, params: readonly unknown[] = []) => {
      if (ROWS.test(sql)) await reading;
      if (ROWS.test(sql) && slowness) await new Promise((resolve) => setTimeout(resolve, slowness));
      if (broken?.test(sql)) throw new Error('database disk image is malformed');
      try {
        return sqlite.prepare(sql).all(...(params as SQLInputValue[]));
      } catch (error) {
        // The real worker passes errors on as text, for an Error of this realm.
        throw new Error(String(error));
      }
    },
    close: () => {},
  }));
  const held = new Map<string, Promise<unknown>>();
  vi.stubGlobal('navigator', {
    onLine: true,
    storage: { getDirectory: async () => ({ keys: async function* () {} }) },
    locks: {
      request: (name: string, options: unknown, callback?: () => Promise<unknown>) => {
        const run = (callback ?? options) as () => Promise<unknown>;
        if (!name.endsWith(':save')) return run();
        if (savesLeft-- <= 0) return new Promise(() => {});
        const turn = (held.get(name) ?? Promise.resolve()).then(run, run);
        held.set(name, turn);
        return turn;
      },
    },
  });
});

afterEach(async () => {
  for (const page of openPages.splice(0)) await page.close();
  updateSyncStatus({ incompatibility: null, signedOut: false });
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

let cursor = 0;
const answer = (offset: string, rows: Row[], operation: 'insert' | 'update', txid = 1) =>
  new Response(
    JSON.stringify([
      ...rows.map((value) => ({
        key: `"public"."tags"/"${value.id}"`,
        value,
        headers: { operation, txids: [txid] },
      })),
      { headers: { control: 'up-to-date' } },
    ]),
    {
      headers: {
        'content-type': 'application/json',
        'electric-handle': 'log',
        'electric-offset': offset,
        'electric-schema': '{"id":{"type":"text"},"text":{"type":"text"}}',
        // Never the same twice: Electric's client takes one it has seen for a cached answer.
        'electric-cursor': String(cursor++),
        'electric-up-to-date': '',
      },
    },
  );

/** Opens a page whose stream gets these answers, one after another. */
async function openPage(answers: Response[], logs = new ShapeLogs()) {
  const asked: string[] = [];
  const fetch: typeof globalThis.fetch = async (input) => {
    asked.push(new URL(String(input)).searchParams.get('offset') ?? '');
    return answers.shift() ?? new Promise<Response>(() => {});
  };
  const local = await openLocalDatabase('stream-test', (id) => logs.of(id).startOver());
  if (!local) throw new Error('Database failed to open');
  const options = persistedCollectionOptions<Row, string>({
    ...(logs.follow(
      electricCollectionOptions({
        id: 'tags',
        getKey: (row: Row) => row.id,
        shapeOptions: {
          url: shapeUrl,
          fetchClient: logs.fetchFor('tags', retryingShape(fetch)),
        },
      } as never),
    ) as object),
    persistence: local.persistence,
    schemaVersion: 1,
    startSync: true,
  } as never);
  const { sync } = options.sync;
  options.sync.sync = logs.startingOver('tags', sync as never) as never;
  const collection = createCollection(options);
  collection.subscribeChanges(() => {});
  openPages.push({
    close: async () => {
      await collection.cleanup();
      await local.destroy();
    },
  });
  return { collection, local, asked, logs };
}

/** The tag's name in the device's database, and the offset it claims to be from. */
function saved() {
  const table = sqlite
    .prepare("SELECT table_name AS name FROM collection_registry WHERE collection_id = 'tags'")
    .get()?.name;
  const row = sqlite.prepare(`SELECT value FROM ${table}`).get();
  const resume = sqlite
    .prepare("SELECT value FROM collection_metadata WHERE key = 'electric:resume'")
    .get();
  return {
    text: JSON.parse(String(row?.value)).text as string,
    offset: JSON.parse(String(resume?.value)).offset as string,
  };
}

it('claims no rows it has not saved, when more streams while the device is still read', async () => {
  const first = await openPage([answer('0_0', [{ id: 'a', text: 'old' }], 'insert')]);
  await vi.waitFor(() => expect(saved()).toEqual({ text: 'old', offset: '0_0' }));
  await first.collection.cleanup();

  let read = () => {};
  reading = new Promise((resolve) => {
    read = resolve;
  });
  const page = await openPage([
    answer('10_0', [], 'update'),
    answer('20_0', [{ id: 'a', text: 'new' }], 'update'),
  ]);
  await vi.waitFor(() => expect(page.asked.length).toBeGreaterThan(0));
  await new Promise((resolve) => setTimeout(resolve, 50));
  // Closes after its first save.
  savesLeft = 1;
  read();
  await vi.waitFor(() => expect(page.collection.get('a')?.text).toBe('new'));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(saved()).toEqual({ text: 'old', offset: '10_0' });
});

it('saves all that streamed while the device was still read', async () => {
  const first = await openPage([answer('0_0', [{ id: 'a', text: 'old' }], 'insert')]);
  await vi.waitFor(() => expect(saved()).toEqual({ text: 'old', offset: '0_0' }));
  await first.collection.cleanup();

  let read = () => {};
  reading = new Promise((resolve) => {
    read = resolve;
  });
  const page = await openPage([
    answer('10_0', [], 'update'),
    answer('20_0', [{ id: 'a', text: 'new' }], 'update'),
  ]);
  await new Promise((resolve) => setTimeout(resolve, 50));
  read();
  await vi.waitFor(() => expect(page.collection.get('a')?.text).toBe('new'));
  await vi.waitFor(() => expect(saved()).toEqual({ text: 'new', offset: '20_0' }));
});

it('saves all that streamed while the device was read again, in a page that stayed open', async () => {
  const answers = [answer('0_0', [{ id: 'a', text: 'old' }], 'insert')];
  const page = await openPage(answers);
  await vi.waitFor(() => expect(saved()).toEqual({ text: 'old', offset: '0_0' }));
  await page.collection.cleanup();

  let read = () => {};
  reading = new Promise((resolve) => {
    read = resolve;
  });
  answers.push(answer('10_0', [], 'update'), answer('20_0', [{ id: 'a', text: 'new' }], 'update'));
  page.collection.startSyncImmediate();
  await new Promise((resolve) => setTimeout(resolve, 50));
  read();
  await vi.waitFor(() => expect(page.collection.get('a')?.text).toBe('new'));
  await vi.waitFor(() => expect(saved()).toEqual({ text: 'new', offset: '20_0' }));
});

describe('rows that a subquery let into the shape', () => {
  const PLACE = 'home-1';
  /** Electric's answer to a shape whose filter has a subquery: each row says what let it in. */
  const tagged = (
    offset: string,
    rows: Row[],
    operation: 'insert' | 'update',
    events: object[] = [],
    txid = 1,
  ) => {
    const messages = [
      ...rows.map((value) => ({
        key: `"public"."tags"/"${value.id}"`,
        value,
        headers: { operation, tags: [PLACE], active_conditions: [true], txids: [txid] },
      })),
      ...events,
      { headers: { control: 'up-to-date' } },
    ];
    return new Response(JSON.stringify(messages), answer(offset, [], operation));
  };
  const left = {
    headers: { event: 'move-out', patterns: [{ pos: 0, value: PLACE }] },
  };
  const resume = () =>
    JSON.parse(
      String(
        sqlite.prepare("SELECT value FROM collection_metadata WHERE key = 'electric:resume'").get()
          ?.value,
      ),
    );

  /** A device with two tags at an offset of its own, whose page has closed. */
  async function visited() {
    const rows = [
      { id: 'a', text: 'old' },
      { id: 'b', text: 'other' },
    ];
    const page = await openPage([tagged('10_0', rows, 'insert')]);
    await vi.waitFor(() => expect(saved()).toEqual({ text: 'old', offset: '10_0' }));
    await page.collection.cleanup();
  }

  it('are kept by the next pages, which ask only for what has changed', async () => {
    await visited();
    const page = await openPage([tagged('20_0', [{ id: 'a', text: 'new' }], 'update')]);
    await vi.waitFor(() => expect(page.collection.get('a')?.text).toBe('new'));
    expect(page.asked[0]).toBe('10_0');
    expect(page.collection.get('b')?.text).toBe('other');
    await vi.waitFor(() => expect(saved()).toEqual({ text: 'new', offset: '20_0' }));
    await page.collection.cleanup();

    // Nothing has changed this time, so Electric's collection has seen no tags.
    const second = await openPage([tagged('30_0', [], 'update')]);
    await vi.waitFor(() => expect(saved().offset).toBe('30_0'));
    expect(second.asked[0]).toBe('20_0');
    // A build that does not look for rows that move out would miss them.
    expect(resume().requiresTagState).toBe(true);
    await second.collection.cleanup();
    const third = await openPage([]);
    await vi.waitFor(() => expect(third.asked[0]).toBe('30_0'));
  });

  it.each([
    ['as the page opens', []],
    ['later', [tagged('15_0', [{ id: 'a', text: 'new' }], 'update')]],
    ['after an answer without changes', [tagged('15_0', [], 'update')]],
  ])('are taken from the server again once some have moved out %s', async (_, before) => {
    await visited();
    const page = await openPage([
      ...before,
      tagged('20_0', [], 'update', [left]),
      tagged('20_0', [{ id: 'c', text: 'kept' }], 'insert'),
    ]);
    await vi.waitFor(() => expect(page.collection.get('c')?.text).toBe('kept'));
    expect(page.asked).toContain('-1');
    expect([...page.collection.keys()]).toEqual(['c']);
    await vi.waitFor(() => expect(saved()).toEqual({ text: 'kept', offset: '20_0' }));
    // From here on its collection knows the tags itself.
    expect(page.logs.of('tags').resumed).toBe(false);
  });

  it('are taken once, with nothing left over, when the part of an answer before was taken', async () => {
    await visited();
    const part = JSON.stringify([
      {
        key: '"public"."tags"/"a"',
        value: { id: 'a', text: 'new' },
        headers: { operation: 'update', tags: [PLACE], active_conditions: [true] },
      },
    ]);
    const { headers } = answer('15_0', [], 'update');
    headers.delete('electric-up-to-date');
    const page = await openPage([
      // By the time this is in, the device's rows are too.
      tagged('12_0', [{ id: 'b', text: 'newer' }], 'update'),
      new Response(part, { headers }),
      tagged('20_0', [], 'update', [left]),
      tagged('20_0', [{ id: 'c', text: 'kept' }], 'insert'),
    ]);
    await vi.waitFor(() => expect(page.collection.get('c')?.text).toBe('kept'));
    expect(page.asked.filter((offset) => offset === '-1')).toHaveLength(1);
    expect([...page.collection.keys()]).toEqual(['c']);
    expect(page.collection._state.pendingSyncedTransactions).toEqual([]);
  });

  /** The server no longer has the log that the device's rows are from, and names another. */
  const gone = () =>
    new Response('[{"headers":{"control":"must-refetch"}}]', {
      status: 409,
      headers: { 'electric-handle': 'next' },
    });
  /** All rows of the log that took over, from its start. */
  const allOf = (rows: Row[], events: object[] = [], txid = 1) => {
    const all = tagged('20_0', rows, 'insert', events, txid);
    all.headers.set('electric-handle', 'next');
    return all;
  };
  /** An answer that brings the page no further. After a few, Electric's client reads from the start. */
  const stuck = (offset = '10_0') => {
    const { headers } = answer(offset, [], 'update');
    headers.delete('electric-up-to-date');
    return new Response('[]', { headers });
  };
  const allStuck = (offset?: string) => Array.from({ length: 4 }, () => stuck(offset));

  it('are taken from the server when the log goes as one that has changed is not on the device', async () => {
    await visited();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const read = Promise.withResolvers<void>();
    reading = read.promise;
    const { headers } = answer('15_0', [], 'update');
    headers.delete('electric-up-to-date');
    const part = new Response(
      JSON.stringify([
        {
          key: '"public"."tags"/"missing"',
          value: { id: 'missing', text: 'changed' },
          headers: { operation: 'update', tags: [PLACE], active_conditions: [true] },
        },
      ]),
      { headers },
    );
    const kept = [{ id: 'c', text: 'kept' }];
    const page = await openPage([part, gone(), allOf(kept), allOf(kept)]);
    const stream = page.logs.of('tags');
    await vi.waitFor(() => expect(page.asked).toContain('-1'));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(stream.shownTo).toBeNull();
    expect(stream.hasAllSince({ handle: 'log', offset: '5_0' })).toBe(false);
    expect(stream.hasAllSince({ handle: 'log', offset: '10_0' })).toBe(true);
    // What came before is looked at only now.
    read.resolve();
    await vi.waitFor(() => expect([...page.collection.keys()]).toEqual(['c']));
    expect(page.collection.status).toBe('ready');
    expect(stream.shownTo).toEqual({ handle: 'next', offset: '20_0' });
    expect(stream.hasAllSince({ handle: 'log', offset: '5_0' })).toBe(true);
    await vi.waitFor(() => expect(saved()).toEqual({ text: 'kept', offset: '20_0' }));
  });

  it('are asked for once, though Electric asks for the same part again before the next start', async () => {
    const stream = new ShapeLogs();
    const position = { kind: 'resume', offset: '10_0', handle: 'log', shapeId: 'tags' };
    const startOver = vi.fn();
    stream.of('tags').watch({
      commit: () => true,
      metadata: {
        row: {},
        collection: { get: () => ({ ...position, updatedAt: 1 }), set: () => {} },
      },
    });
    stream.of('tags').startOver = startOver;
    const fetch = stream.fetchFor('tags', async () => tagged('20_0', [], 'update', [left]));
    const url = 'https://bounce.example/api/shapes/tags?offset=10_0';
    await expect(fetch(url)).rejects.toThrow('moved out');
    await expect(fetch(url)).resolves.toBeInstanceOf(Response);
    expect(startOver).toHaveBeenCalledTimes(1);
  });

  /** A stream that goes on from the device's rows, without a collection. */
  function goneOn(given: Response) {
    const logs = new ShapeLogs();
    const position = { kind: 'resume', offset: '10_0', handle: 'log', shapeId: 'tags' };
    const startOver = vi.fn();
    logs.of('tags').watch({
      commit: () => true,
      metadata: { row: {}, collection: { get: () => position, set: () => {} } },
    });
    logs.of('tags').startOver = startOver;
    const fetch = logs.fetchFor('tags', async () => given);
    return { stream: logs.of('tags'), fetch, startOver };
  }

  it('are not passed over when Electric calls off the request whose answer says so', async () => {
    const { stream, fetch, startOver } = goneOn(tagged('20_0', [], 'update', [left]));
    // As it does when the tab is hidden. It asks for the same part again when the tab is back.
    const signal = AbortSignal.abort('pause-stream');
    const url = 'https://bounce.example/api/shapes/tags?offset=10_0';
    await expect(fetch(url, { signal })).rejects.toThrow('moved out');
    expect(startOver).not.toHaveBeenCalled();
    expect(stream.resumed).toBe(true);
  });

  it.each([
    ['once the device has given its rows', false],
    ['while the device still reads its rows', true],
  ])(
    'are taken once when another log takes over and names some that moved out, %s',
    async (_, isReading) => {
      await visited();
      const read = Promise.withResolvers<void>();
      if (isReading) reading = read.promise;
      const lost = later(gone());
      const news = allOf(
        [{ id: 'c', text: 'kept' }],
        [{ headers: { event: 'move-out', patterns: [{ pos: 0, value: 'home-2' }] } }],
      );
      const page = await openPage([lost.waiting, news]);
      const stream = page.logs.of('tags');
      if (!isReading) await vi.waitFor(() => expect(page.collection.size).toBe(2));
      lost.arrive();
      await vi.waitFor(() => expect(page.asked).toContain('-1'));
      await new Promise((resolve) => setTimeout(resolve, 50));
      read.resolve();
      await vi.waitFor(() => expect([...page.collection.keys()]).toEqual(['c']));
      expect(page.asked.filter((offset) => offset === '-1')).toHaveLength(1);
      // It did not start over, so Electric's client still marks the request that follows a 409.
      expect(stream.starts).toBe(1);
      expect(stream.resumed).toBe(false);
      expect(stream.shownTo).toEqual({ handle: 'next', offset: '20_0' });
      expect(stream.hasAllSince({ handle: 'log', offset: '5_0' })).toBe(true);
      expect(stream.hasAllSince({ handle: 'next', offset: '1_0' })).toBe(true);
    },
  );

  it.each([
    ['another log', 'next'],
    ['the same log', 'log'],
  ])('go when Electric reads %s from its start without saying so', async (_, handle) => {
    await visited();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const all = () => {
      const response = allOf([{ id: 'c', text: 'kept' }]);
      response.headers.set('electric-handle', handle);
      return response;
    };
    const snapshot = later(all());
    const page = await openPage([...allStuck(), snapshot.waiting, all()]);
    const stream = page.logs.of('tags');
    await vi.waitFor(() => expect(page.asked).toContain('-1'));
    await vi.waitFor(() => expect(stream.shownTo).toEqual({ handle: 'log', offset: '10_0' }));
    // The device's rows are still the ones on screen.
    expect([...page.collection.keys()].sort()).toEqual(['a', 'b']);
    expect(stream.hasAllSince({ handle: 'log', offset: '5_0' })).toBe(false);
    expect(stream.hasAllSince({ handle: 'log', offset: '10_0' })).toBe(true);
    snapshot.arrive();
    await vi.waitFor(() => expect(page.collection.get('c')?.text).toBe('kept'));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect([...page.collection.keys()]).toEqual(['c']);
    expect(page.collection.status).toBe('ready');
    expect(stream.shownTo).toEqual({ handle, offset: '20_0' });
    expect(stream.hasAllSince({ handle: 'log', offset: '5_0' })).toBe(true);
    await page.collection.cleanup();
    const next = await openPage([]);
    await vi.waitFor(() => expect([...next.collection.keys()]).toEqual(['c']));
    expect(next.asked[0]).toBe('20_0');
  });

  it('go too when Electric had asked ahead, and passes over the answer that the log is gone', async () => {
    await visited();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const all = () => allOf([{ id: 'c', text: 'kept' }]);
    // The last of these is asked for ahead of time, and is still unused as the client gives up.
    const page = await openPage([stuck('11_0'), ...allStuck('11_0'), gone(), all(), all()]);
    await vi.waitFor(() => expect(page.collection.get('c')?.text).toBe('kept'));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(page.asked.slice(0, 7)).toEqual(['10_0', ...Array(5).fill('11_0'), '-1']);
    expect([...page.collection.keys()]).toEqual(['c']);
    await vi.waitFor(() => expect(saved()).toEqual({ text: 'kept', offset: '20_0' }));
  });

  it('stay when a tag only quotes such an event', async () => {
    await visited();
    const text = JSON.stringify(left);
    const page = await openPage([tagged('20_0', [{ id: 'a', text }], 'update')]);
    await vi.waitFor(() => expect(page.collection.get('a')?.text).toBe(text));
    expect(page.asked).not.toContain('-1');
  });

  it('are taken from the server again when one that has changed is not on the device', async () => {
    await visited();
    const all = [
      { id: 'a', text: 'old' },
      { id: 'missing', text: 'changed' },
    ];
    const page = await openPage([
      tagged('20_0', [{ id: 'missing', text: 'changed' }], 'update'),
      tagged('30_0', all, 'insert'),
    ]);
    await vi.waitFor(() => expect(page.collection.get('missing')?.text).toBe('changed'));
    expect(page.collection.status).toBe('ready');
    expect(page.asked[0]).toBe('10_0');
    expect(page.asked).toContain('-1');
    await vi.waitFor(() => expect(saved().offset).toBe('30_0'));
  });

  it('are heard of from the start once a snapshot has taken their place, and not before', async () => {
    await visited();
    const first = later(tagged('20_0', [], 'update', [left]));
    const page = await openPage([
      first.waiting,
      tagged('20_0', [{ id: 'c', text: 'kept' }], 'insert'),
    ]);
    const stream = page.logs.of('tags');
    const before = { handle: 'log', offset: '5_0' };
    await vi.waitFor(() => expect(page.asked).toEqual(['10_0']));
    // The device's rows may have what came before them, and Electric does not say so again.
    expect(stream.hasAllSince(before)).toBe(false);
    expect(stream.hasAllSince({ handle: 'log', offset: '10_0' })).toBe(true);
    first.arrive();
    await vi.waitFor(() => expect(page.collection.get('c')?.text).toBe('kept'));
    expect(stream.hasAllSince(before)).toBe(true);
    expect(stream.shownTo).toEqual({ handle: 'log', offset: '20_0' });
  });

  it('go on the device too when another tab has gone on from the same rows', async () => {
    await visited();
    const open = () =>
      openPage([
        tagged('20_0', [], 'update', [left]),
        tagged('20_0', [{ id: 'c', text: 'kept' }], 'insert'),
      ]);
    const tabs = [await open(), await open()];
    for (const { collection } of tabs)
      await vi.waitFor(() => expect([...collection.keys()]).toEqual(['c']));
    await vi.waitFor(() => expect(saved()).toEqual({ text: 'kept', offset: '20_0' }));
    for (const { collection } of tabs) await collection.cleanup();
    const next = await openPage([]);
    await vi.waitFor(() => expect([...next.collection.keys()]).toEqual(['c']));
    expect(next.asked[0]).toBe('20_0');
  });

  describe('with a change that the server took', () => {
    /** The page that made it closed before it streamed. */
    async function closedAfterTaking() {
      await visited();
      const writes = keptWrites();
      const page = await openPage([tagged('12_0', [], 'update')]);
      await vi.waitFor(() => expect(saved().offset).toBe('12_0'));
      await writes.on(page).take('mine', 7);
      expect(page.collection.get('a')?.text).toBe('mine');
      await page.collection.cleanup();
      return writes;
    }
    /** All that the row shows from here on, one after another. */
    const watchRow = ({ collection }: Awaited<ReturnType<typeof openPage>>) => {
      const shown = [collection.get('a')?.text];
      collection.subscribeChanges(() => {
        const text = collection.get('a')?.text;
        if (text !== shown.at(-1)) shown.push(text);
      });
      return shown;
    };

    it('show it until it streams, and never what was there before', async () => {
      const { kept, on } = await closedAfterTaking();
      const news = later(tagged('20_0', [{ id: 'a', text: 'mine' }], 'update', [], 7));
      const page = await openPage([news.waiting]);
      await vi.waitFor(() => expect(page.collection.get('a')?.text).toBe('old'));
      await on(page).writes.restore();
      const shown = watchRow(page);
      news.arrive();
      await vi.waitFor(() => expect(kept.size).toBe(0));
      expect(page.asked).not.toContain('-1');
      expect(shown).toEqual(['mine']);
      expect(page.collection.size).toBe(2);
      expect(saved().offset).toBe('20_0');
    });

    it('show it when some move out before the device has given its rows', async () => {
      const { on } = await closedAfterTaking();
      const reads = [() => {}, () => {}];
      const [first, second] = reads.map(
        (_, index) =>
          new Promise<void>((resolve) => {
            reads[index] = resolve;
          }),
      );
      reading = first ?? expect.unreachable();
      const snapshot = later(tagged('20_0', [{ id: 'a', text: 'mine' }], 'insert', [], 7));
      const page = await openPage([tagged('20_0', [], 'update', [left]), snapshot.waiting]);
      const stream = page.logs.of('tags');
      const restored = vi.fn();
      void on(page).writes.restore().then(restored);
      await vi.waitFor(() => expect(page.asked).toEqual(['12_0']));
      await vi.waitFor(() => expect(stream.resumed).toBe(false));
      // What it was reading is thrown away, and it reads again for the snapshot.
      reading = second ?? expect.unreachable();
      reads[0]?.();
      await vi.waitFor(() => expect(page.asked).toContain('-1'));
      await new Promise((resolve) => setTimeout(resolve, 50));
      // The page opens for editing once this is done.
      expect(restored).not.toHaveBeenCalled();
      expect(stream.shownTo).toBeNull();
      reads[1]?.();
      await vi.waitFor(() => expect(restored).toHaveBeenCalled());
      expect(page.collection.get('a')?.text).toBe('mine');
      const shown = watchRow(page);
      snapshot.arrive();
      await vi.waitFor(() => expect(page.collection.has('b')).toBe(false));
      expect(shown).toEqual(['mine']);
    });

    it('do not show it again over newer ones that another tab saved meanwhile', async () => {
      const { kept, on } = await closedAfterTaking();
      const tab = await openPage([tagged('20_0', [{ id: 'a', text: 'newer' }], 'update', [], 8)]);
      await vi.waitFor(() => expect(saved()).toEqual({ text: 'newer', offset: '20_0' }));
      await tab.collection.cleanup();
      const page = await openPage([]);
      await vi.waitFor(() => expect(page.collection.get('a')?.text).toBe('newer'));
      const shown = watchRow(page);
      await on(page).writes.restore();
      await vi.waitFor(() => expect(kept.size).toBe(0));
      expect(page.asked[0]).toBe('20_0');
      expect(shown).toEqual(['newer']);
    });

    it('keep it on screen when Electric reads the log from its start without saying so', async () => {
      const { kept, on } = await closedAfterTaking();
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const all = () => allOf([{ id: 'a', text: 'mine' }], [], 7);
      const snapshot = later(all());
      const page = await openPage([...allStuck('12_0'), snapshot.waiting, all()]);
      await vi.waitFor(() => expect(page.collection.get('a')?.text).toBe('old'));
      await on(page).writes.restore();
      const shown = watchRow(page);
      await vi.waitFor(() => expect(page.asked).toContain('-1'));
      snapshot.arrive();
      await vi.waitFor(() => expect(kept.size).toBe(0));
      expect([...page.collection.keys()]).toEqual(['a']);
      expect(shown).toEqual(['mine']);
    });

    it.each([
      ['has it', '8', { id: 'a', text: 'mine' }, 0],
      ['is from before it', '7', { id: 'a', text: 'old' }, 1],
    ])(
      'keep it on screen while a snapshot that %s takes their place',
      async (_, next, row, keeps) => {
        const { kept, on } = await closedAfterTaking();
        const news = later(tagged('20_0', [], 'update', [left]));
        const end = { control: 'snapshot-end', xmin: next, xmax: next, xip_list: [] };
        const page = await openPage([
          news.waiting,
          tagged('20_0', [row], 'insert', [{ headers: end }]),
        ]);
        await vi.waitFor(() => expect(page.collection.get('a')?.text).toBe('old'));
        await on(page).writes.restore();
        const shown = watchRow(page);
        news.arrive();
        await vi.waitFor(() => expect(page.collection.has('b')).toBe(false));
        await vi.waitFor(() => expect(kept.size).toBe(keeps));
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(kept.size).toBe(keeps);
        expect(shown).toEqual(['mine']);
        if (keeps)
          expect(JSON.parse(kept.get('w') ?? '').sent[0].sentAt).toEqual({
            handle: 'log',
            offset: '20_0',
          });
      },
    );
  });
});

/** The taken writes of this device, which outlive its pages. */
function keptWrites() {
  const kept = new Map<string, string>();
  const store: TakenStore = {
    take: async (id, value) => void kept.set(id, value),
    all: async () => [...kept].map(([id, value]) => ({ id, value })),
    revise: async (id, revise) => {
      const value = kept.get(id);
      const next = value === undefined ? null : revise(value);
      if (next === null) kept.delete(id);
      else kept.set(id, next);
    },
    forget: async (id, value) => {
      if (value === undefined || kept.get(id) === value) kept.delete(id);
    },
  };
  const on = ({ logs, collection, local }: Awaited<ReturnType<typeof openPage>>) => {
    const writes = new TakenWrites(
      logs,
      { tags: collection as never },
      { store, rows: local.rows },
    );
    /** The server takes a change to the tag as this transaction. */
    const take = async (text: string, txid: number, type = 'update') => {
      const mutation = {
        type,
        key: 'a',
        globalKey: 'KEY::tags/a',
        modified: { id: 'a', text },
        original: { id: 'a', text: 'old' },
        changes: { text },
        collection,
        optimistic: true,
        mutationId: '',
        createdAt: new Date(),
        updatedAt: new Date(),
      } as unknown as PendingMutation;
      const sentAt = await writes.placeOf('tags');
      await writes.take('w', [{ mutation, txid, sentAt }]);
      writes.show('w');
    };
    return { writes, take };
  };
  return { kept, on };
}
/** An answer that arrives when it is let. */
function later(response: Response) {
  let arrive = () => {};
  const waiting = new Promise<Response>((resolve) => {
    arrive = () => resolve(response);
  });
  return { waiting: waiting as unknown as Response, arrive };
}

describe('a tag the server took before the first snapshot came', () => {
  /** Electric's first answer. It has the transactions before this one. */
  const snapshot = (next: string, rows: Row[]) => {
    const end = { control: 'snapshot-end', xmin: next, xmax: next, xip_list: [] };
    const messages = [
      ...rows.map((value) => ({ key: value.id, value, headers: { operation: 'insert' } })),
      { headers: end },
      { headers: { control: 'up-to-date' } },
    ];
    const { headers } = answer('0_0', [], 'insert');
    // The client takes an answer with the cursor of an earlier one for the browser's cached copy.
    headers.set('electric-cursor', next);
    return new Response(JSON.stringify(messages), { headers });
  };

  it.each([
    ['stays until it streams when that is from before it', '7', [], 1],
    ['is left to the rows when that has it', '8', [{ id: 'a', text: 'newer' }], 0],
  ])('%s', async (_, next, rows, left) => {
    const { kept, on } = keptWrites();
    const first = later(snapshot(next, rows));
    const page = await openPage([first.waiting]);
    await on(page).take('mine', 7, 'insert');
    expect(JSON.parse(kept.get('w') ?? '').sent[0].sentAt).toBeNull();
    expect(page.collection.get('a')?.text).toBe('mine');
    first.arrive();
    await vi.waitFor(() => expect(page.collection.status).toBe('ready'));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(page.collection.get('a')?.text).toBe(rows[0]?.text ?? 'mine');
    expect(kept.size).toBe(left);
    if (left)
      expect(JSON.parse(kept.get('w') ?? '').sent[0].sentAt).toMatchObject({ handle: 'log' });
  });
});

it('streams a change that was made while the device was still read', async () => {
  const first = await openPage([answer('0_0', [{ id: 'a', text: 'old' }], 'insert')]);
  await vi.waitFor(() => expect(saved()).toEqual({ text: 'old', offset: '0_0' }));
  await first.collection.cleanup();

  let read = () => {};
  reading = new Promise((resolve) => {
    read = resolve;
  });
  const { collection, asked } = await openPage([
    answer('10_0', [{ id: 'a', text: 'theirs' }], 'update'),
    answer('20_0', [{ id: 'b', text: 'mine' }], 'insert', 2),
  ]);
  await vi.waitFor(() => expect(asked).toHaveLength(1));
  await new Promise((resolve) => setTimeout(resolve, 50));
  // The outbox does the same: it is done with a change once the server's transaction has streamed.
  const change = createTransaction({
    mutationFn: async () => {
      const { awaitTxId } = collection.utils as unknown as {
        awaitTxId: (txid: number, timeout: number) => Promise<boolean>;
      };
      await awaitTxId(2, 900);
    },
  });
  change.mutate(() => collection.insert({ id: 'b', text: 'mine' }));
  read();
  await change.isPersisted.promise;
  await vi.waitFor(() =>
    expect([...collection.values()].map(({ text }) => text)).toEqual(['theirs', 'mine']),
  );
  await vi.waitFor(() => expect(saved().offset).toBe('20_0'));
});

it('lets Electric call off a request that waits for the device’s rows', async () => {
  const logs = new ShapeLogs();
  const fetch = vi.fn<typeof globalThis.fetch>();
  const held = logs.fetchFor('tags', retryingShape(fetch));
  const controller = new AbortController();
  const request = held('https://bounce.example/api/shapes/tags?live=true', {
    signal: controller.signal,
  });
  controller.abort(new Error('Paused'));
  await expect(request).rejects.toThrow('Paused');
  // Nor is one sent that was called off before.
  await expect(
    held('https://bounce.example/api/shapes/tags?live=true', { signal: controller.signal }),
  ).rejects.toThrow('Paused');
  expect(fetch).not.toHaveBeenCalled();
});

it('waits its turn for the device’s rows while the database reads other collections', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  const warn = vi.spyOn(console, 'warn');
  slowness = 6000;
  const local = await openLocalDatabase('stream-test');
  const read = vi.fn();
  const reads = ['one', 'two', 'three', 'four'].map((collectionId) =>
    local?.persistence
      .resolvePersistenceForCollection?.({
        collectionId,
        mode: 'sync-present',
        schemaVersion: 1,
      })
      .adapter.loadSubset(collectionId, {}),
  );
  void Promise.all(reads).then(read);
  await vi.advanceTimersByTimeAsync(23_000);
  expect(read).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(2000);
  expect(read).toHaveBeenCalledOnce();
  expect(warn).not.toHaveBeenCalled();
});

describe('when the device’s rows cannot be read', () => {
  const news = () => [
    answer('30_0', [{ id: 'a', text: 'new' }], 'insert'),
    answer('40_0', [{ id: 'a', text: 'newest' }], 'update'),
  ];
  /** A device that has a tag, at an offset of its own. */
  async function visited() {
    const page = await openPage([answer('10_0', [{ id: 'a', text: 'old' }], 'insert')]);
    await vi.waitFor(() => expect(saved()).toEqual({ text: 'old', offset: '10_0' }));
    await page.collection.cleanup();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  }

  it.each([
    ['rows', ROWS],
    ['position', POSITION],
  ])('takes them from the server if its %s fail to load, and saves none', async (_, query) => {
    await visited();
    broken = query;
    const page = await openPage(
      query === ROWS ? [answer('20_0', [], 'update'), ...news()] : news(),
    );
    await vi.waitFor(() => expect(page.collection.get('a')?.text).toBe('newest'));
    expect(page.collection.status).toBe('ready');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(saved()).toEqual({ text: 'old', offset: '10_0' });

    // The next page reads them and goes on from there.
    broken = null;
    await page.collection.cleanup();
    const next = await openPage([]);
    await vi.waitFor(() => expect(next.collection.get('a')?.text).toBe('old'));
    expect(next.asked[0]).toBe('10_0');
  });

  describe('for a long time', () => {
    beforeEach(async () => {
      await visited();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
      reading = new Promise(() => {});
    });

    it('takes them from the server, and saves none', async () => {
      const page = await openPage([answer('20_0', [], 'update'), ...news()]);
      await vi.advanceTimersByTimeAsync(9000);
      expect(page.asked).toEqual(['10_0']);
      await vi.advanceTimersByTimeAsync(5000);
      expect(page.collection.get('a')?.text).toBe('newest');
      expect(page.collection.status).toBe('ready');
      expect(saved()).toEqual({ text: 'old', offset: '10_0' });
    });

    it.each([
      ['a server', () => (online = false)],
      ['a proxy that lets the tables through', () => (turnedAway = true)],
      [
        'a server that speaks its protocol',
        () => updateSyncStatus({ incompatibility: 'client-too-old' }),
      ],
      ['being signed in', () => updateSyncStatus({ signedOut: true })],
    ])('waits on without %s, and shows them when they come', async (_, without) => {
      let read = () => {};
      reading = new Promise((resolve) => {
        read = resolve;
      });
      without();
      const page = await openPage([]);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(page.collection.size).toBe(0);
      read();
      await vi.advanceTimersByTimeAsync(100);
      expect(page.collection.get('a')?.text).toBe('old');
    });
  });
});

describe('whether a page hears all that a log has after a place', () => {
  const at = (offset: string, handle = 'log') => ({ handle, offset });
  type Place = ReturnType<typeof at>;
  /** Starts the stream of a page whose device saved its rows there. Returns how it reads on. */
  function start(logs: ShapeLogs, saved?: Place, hydrated = Promise.resolve()) {
    const state = (place?: Place) => place && { kind: 'resume', ...place };
    type Params = { commit: () => true; metadata: { collection: { set: SetPlace } } };
    type SetPlace = (key: string, value: unknown) => void;
    let params: Params | undefined;
    const { sync } = logs.follow({
      id: 'tags',
      sync: {
        sync: (given: Params) => {
          params = given;
        },
      },
    });
    sync.sync({
      commit: () => true,
      metadata: {
        row: { whenHydrated: () => hydrated },
        collection: { get: () => state(saved), set: () => {} },
      },
    } as never);
    return (place: Place) => params?.metadata.collection.set('electric:resume', state(place));
  }

  it('does so from where its rows were on, and not before', () => {
    const logs = new ShapeLogs();
    const read = start(logs, at('10_0'));
    read(at('20_0'));
    expect(logs.of('tags').hasAllSince(at('10_0'))).toBe(true);
    expect(logs.of('tags').hasAllSince(at('15_0'))).toBe(true);
    expect(logs.of('tags').hasAllSince(at('9_0'))).toBe(false);
    expect(logs.of('tags').hasAllSince(at('15_0', 'other'))).toBe(false);
  });

  it('cannot say before the device has told where its rows are', () => {
    const logs = new ShapeLogs();
    expect(logs.of('tags').hasAllSince(at('10_0'))).toBe(false);
    start(logs, at('20_0'));
    expect(logs.of('tags').hasAllSince(at('10_0'))).toBe(false);
  });

  it('does so for all of a log that it reads from the start', () => {
    const logs = new ShapeLogs();
    const read = start(logs);
    read(at('5_0'));
    expect(logs.of('tags').hasAllSince(at('1_0'))).toBe(true);
    // Its snapshot has all that came before.
    expect(logs.of('tags').hasAllSince(at('1_0', 'other'))).toBe(true);
    expect(logs.of('tags').hasAllSince(null)).toBe(true);
  });

  it('does not for a change without a place, on a page that began with rows', () => {
    const logs = new ShapeLogs();
    expect(logs.of('tags').hasAllSince(null)).toBe(false);
    start(logs, at('10_0'));
    expect(logs.of('tags').hasAllSince(null)).toBe(false);
  });

  it('does so in the log that took over from the one its rows were in', () => {
    const logs = new ShapeLogs();
    const read = start(logs, at('10_0'));
    read(at('0_inf', 'next'));
    read(at('3_0', 'next'));
    expect(logs.of('tags').hasAllSince(at('1_0', 'next'))).toBe(true);
    expect(logs.of('tags').hasAllSince(at('10_0'))).toBe(true);
  });

  it('gives a change no place before the rows of that place are in the collection', async () => {
    const logs = new ShapeLogs();
    let hydrate = () => {};
    start(
      logs,
      at('10_0'),
      new Promise<void>((resolve) => {
        hydrate = resolve;
      }),
    );
    expect(logs.of('tags').shownTo).toBeNull();
    hydrate();
    await vi.waitFor(() => expect(logs.of('tags').shownTo).toEqual(at('10_0')));
  });
});
