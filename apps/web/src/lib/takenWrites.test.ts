import { createCollection, type PendingMutation } from '@tanstack/react-db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type LogPosition, RESUME_KEY, ShapeLogs } from './shapeLog';
import { GIVE_UP_MS, LOOK_MS, type TakenStore, TakenWrites } from './takenWrites';

type Row = { id: string; text: string; color?: string };
type Params = {
  begin: () => void;
  write: (message: { type: 'insert' | 'update' | 'delete'; value: Row }) => void;
  commit: () => true | Promise<void>;
  markReady: () => void;
  metadata: { collection: { set: (key: string, value: unknown) => void } };
};

const at = (offset: string, handle = 'log'): LogPosition => ({ handle, offset });

/** The device: what it keeps outlives its pages. */
function device() {
  const taken = new Map<string, string>();
  const store: TakenStore = {
    take: async (id, value) => void taken.set(id, value),
    all: async () => [...taken].map(([id, value]) => ({ id, value })),
    forget: async (id) => void taken.delete(id),
  };
  const saved = {
    row: { id: 'a', text: 'old' } as Row | null,
    position: null as LogPosition | null,
  };
  let behind = false;
  let looking: Promise<unknown> = Promise.resolve();

  /** Opens a page, whose collection starts with the device's saved rows. */
  function open() {
    const logs = new ShapeLogs();
    const seen = new Set<number>();
    const waiting = new Map<number, () => void>();
    let params: Params | undefined;
    const collection = createCollection<Row, string>(
      logs.follow({
        id: 'notes',
        getKey: (row: Row) => row.id,
        startSync: true,
        gcTime: 0,
        utils: {
          awaitTxId: (txid: number) =>
            new Promise<boolean>((resolve) => {
              if (seen.has(txid)) resolve(true);
              else waiting.set(txid, () => resolve(true));
            }),
        },
        sync: {
          sync: (given: unknown) => {
            params = given as Params;
          },
        },
      }) as never,
    );
    // As the database's rows are put in before Electric's collection starts.
    const stream = (position: LogPosition, row: Row | null, ...txids: number[]) => {
      if (!params) throw new Error('The collection has not started');
      params.begin();
      const known = collection._state.syncedData.has('a');
      if (row) params.write({ type: known ? 'update' : 'insert', value: row });
      else if (known) params.write({ type: 'delete', value: { id: 'a', text: '' } });
      params.metadata.collection.set(RESUME_KEY, { kind: 'resume', ...position });
      params.commit();
      if (!behind) Object.assign(saved, { row, position });
      for (const txid of txids) {
        seen.add(txid);
        waiting.get(txid)?.();
      }
    };
    if (saved.position) stream(saved.position, saved.row);
    const writes = new TakenWrites(
      logs,
      { notes: collection as never },
      {
        store,
        rows: {
          savedPosition: () => looking.then(() => saved.position),
          isBehind: () => behind,
        },
      },
    );
    const mutation = (text: string, type = 'update') => {
      const modified = { id: 'a', text };
      return {
        type,
        key: 'a',
        globalKey: 'KEY::notes/a',
        modified,
        original: { id: 'a', text: 'old' },
        changes: { text },
        collection,
        optimistic: true,
        mutationId: '',
        createdAt: new Date(),
        updatedAt: new Date(),
      } as unknown as PendingMutation;
    };
    return {
      stream,
      writes,
      take: (id: string, text: string, txid: number, type?: string) =>
        writes.take(id, [
          { mutation: mutation(text, type), txid, sentAt: logs.of('notes').position },
        ]),
      text: () => collection.get('a')?.text,
      row: () => collection.get('a'),
    };
  }
  return {
    open,
    saved,
    taken,
    store,
    /** The database answers only once this has. */
    lookAfter: (until: Promise<unknown>) => {
      looking = until;
    },
    failSaves: () => {
      behind = true;
    },
  };
}

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const settle = () => vi.advanceTimersByTimeAsync(50);

/** A device whose app closed after the server took "mine" as 7, before that streamed back. */
async function closedInBetween() {
  const kept = device();
  kept.saved.position = at('10_0');
  expect(await kept.open().take('w', 'mine', 7)).toBe(true);
  expect(kept.taken.size).toBe(1);
  return kept;
}

describe('a page that opens after a write was taken', () => {
  it('shows it until it streams back, and then forgets it', async () => {
    const kept = await closedInBetween();
    const page = kept.open();
    expect(page.text()).toBe('old');
    await page.writes.restore();
    expect(page.text()).toBe('mine');
    // What streams before the write is older than it.
    page.stream(at('11_0'), { id: 'a', text: 'theirs, before' }, 6);
    await settle();
    expect(page.text()).toBe('mine');
    page.stream(at('12_0'), { id: 'a', text: 'mine' }, 7);
    await settle();
    expect(page.text()).toBe('mine');
    expect(kept.taken.size).toBe(0);
  });

  it('never shows it over a newer edit of another device', async () => {
    const kept = await closedInBetween();
    const page = kept.open();
    await page.writes.restore();
    page.stream(at('13_0'), { id: 'a', text: 'theirs, after' }, 7, 8);
    // Before anything is painted.
    await Promise.resolve().then(() => {});
    await vi.advanceTimersByTimeAsync(0);
    expect(page.text()).toBe('theirs, after');
    page.stream(at('14_0'), { id: 'a', text: 'theirs again' }, 9);
    expect(page.text()).toBe('theirs again');
    await settle();
    expect(kept.taken.size).toBe(0);
  });

  it.each([
    ['its own row and a newer one', { id: 'a', text: 'newer' }, at('13_0')],
    ['that the row was deleted', null, at('13_0')],
    ['rows of another log', { id: 'a', text: 'newer' }, at('3_0', 'other')],
    ['rows without a place in a log', { id: 'a', text: 'newer' }, null],
  ])('drops one that an older build left while it saved %s', async (_, row, position) => {
    const kept = await closedInBetween();
    Object.assign(kept.saved, { row, position });
    const page = kept.open();
    const shown: (string | undefined)[] = [];
    const before = page.text();
    const restored = page.writes.restore();
    shown.push(page.text());
    await restored;
    shown.push(page.text());
    await settle();
    shown.push(page.text());
    expect(new Set(shown)).toEqual(new Set([before]));
    expect(kept.taken.size).toBe(0);
  });

  it('drops it once another log takes over without it', async () => {
    const kept = await closedInBetween();
    const page = kept.open();
    await page.writes.restore();
    expect(page.text()).toBe('mine');
    page.stream(at('0_inf', 'other'), { id: 'a', text: 'restored' });
    await Promise.resolve();
    expect(page.text()).toBe('restored');
    await settle();
    expect(kept.taken.size).toBe(0);
  });

  it('gives up on one that a stream which has caught up never brings', async () => {
    const kept = await closedInBetween();
    const page = kept.open();
    await page.writes.restore();
    // However long the stream is down.
    await vi.advanceTimersByTimeAsync(10 * GIVE_UP_MS);
    page.stream(at('10_0'), { id: 'a', text: 'old' });
    await settle();
    expect(page.text()).toBe('mine');
    await vi.advanceTimersByTimeAsync(GIVE_UP_MS);
    page.stream(at('10_0'), { id: 'a', text: 'old' });
    await settle();
    expect(page.text()).toBe('old');
    expect(kept.taken.size).toBe(0);
  });

  it('shows the later of two changes to a row, in whichever order they are read', async () => {
    const kept = device();
    kept.saved.position = at('10_0');
    const first = kept.open();
    await first.take('z', 'one', 7);
    await first.take('a', 'two', 8);
    kept.store.all = async () => [...kept.taken].reverse().map(([id, value]) => ({ id, value }));
    const page = kept.open();
    await page.writes.restore();
    expect(page.text()).toBe('two');
    page.stream(at('11_0'), { id: 'a', text: 'one' }, 7);
    await settle();
    expect(page.text()).toBe('two');
  });

  it('shows a row it made, and hides one it deleted', async () => {
    for (const [type, before, after] of [
      ['insert', null, 'mine'],
      ['delete', { id: 'a', text: 'old' }, undefined],
    ] as const) {
      const kept = device();
      Object.assign(kept.saved, { row: before, position: at('10_0') });
      await kept.open().take('w', 'mine', 7, type);
      const page = kept.open();
      await page.writes.restore();
      expect(page.text()).toBe(after);
    }
  });

  it('drops what it cannot read, and shows the rest', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const kept = await closedInBetween();
    kept.taken.set('broken', '{"write":"{}"}');
    const page = kept.open();
    await page.writes.restore();
    expect(page.text()).toBe('mine');
    expect([...kept.taken.keys()]).toEqual(['w']);
  });
});

it('is still newer than what was saved while it was on its way', async () => {
  const kept = device();
  kept.saved.position = at('10_0');
  const page = kept.open();
  await page.take('w', 'mine', 7);
  // Another row's change, or the snapshot a page starts with, streams and is saved first.
  page.stream(at('15_0'), { id: 'a', text: 'old' }, 6);
  await settle();
  const next = kept.open();
  await next.writes.restore();
  expect(next.text()).toBe('mine');
});

it('covers no other field that another device changed in the meantime', async () => {
  const kept = await closedInBetween();
  Object.assign(kept.saved, { row: { id: 'a', text: 'old', color: 'blue' } });
  const page = kept.open();
  await page.writes.restore();
  expect(page.row()).toMatchObject({ text: 'mine', color: 'blue' });
  page.stream(at('11_0'), { id: 'a', text: 'old', color: 'red' }, 6);
  await settle();
  expect(page.row()).toMatchObject({ text: 'mine', color: 'red' });
});

it('shows a change to a row that is on its way back too', async () => {
  const kept = device();
  Object.assign(kept.saved, { row: null, position: at('10_0') });
  const first = kept.open();
  await first.take('made', 'one', 7, 'insert');
  await first.take('edited', 'two', 8);
  const page = kept.open();
  await page.writes.restore();
  expect(page.text()).toBe('two');
  page.stream(at('11_0'), { id: 'a', text: 'one' }, 7);
  await settle();
  expect(page.text()).toBe('two');
  page.stream(at('12_0'), null, 8, 9);
  await settle();
  expect(page.text()).toBeUndefined();
  expect(kept.taken.size).toBe(0);
});

it('waits for a slow database, and leaves it to the next page if that fails', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const kept = await closedInBetween();
  let answer = () => {};
  kept.lookAfter(
    new Promise<void>((resolve) => {
      answer = resolve;
    }),
  );
  const slow = kept.open();
  const restored = slow.writes.restore();
  await vi.advanceTimersByTimeAsync(LOOK_MS);
  await restored;
  expect(slow.text()).toBe('old');
  expect(kept.taken.size).toBe(1);
  answer();
  await settle();
  expect(slow.text()).toBe('mine');

  const broken = Promise.reject(new Error('SQLite'));
  broken.catch(() => {});
  kept.lookAfter(broken);
  const failing = kept.open();
  await failing.writes.restore();
  expect(failing.text()).toBe('old');
  expect(kept.taken.size).toBe(1);
});

it('keeps one that another log took over from until that log is saved', async () => {
  const kept = await closedInBetween();
  kept.failSaves();
  const page = kept.open();
  await page.writes.restore();
  page.stream(at('0_inf', 'other'), { id: 'a', text: 'theirs' });
  await settle();
  expect(page.text()).toBe('theirs');
  expect(kept.taken.size).toBe(1);
});

it('keeps one whose rows streamed but could not be saved, for the next page', async () => {
  const kept = await closedInBetween();
  kept.failSaves();
  const page = kept.open();
  await page.writes.restore();
  page.stream(at('12_0'), { id: 'a', text: 'mine' }, 7);
  await settle();
  expect(kept.taken.size).toBe(1);
  const next = kept.open();
  await next.writes.restore();
  expect(next.text()).toBe('mine');
});

it('says when it could not keep one, and still shows it on this page', async () => {
  const kept = device();
  kept.saved.position = at('10_0');
  kept.store.take = async () => {
    throw new DOMException('Full', 'QuotaExceededError');
  };
  const page = kept.open();
  expect(await page.take('w', 'mine', 7)).toBe(false);
  page.writes.show('w');
  expect(page.text()).toBe('mine');
});
