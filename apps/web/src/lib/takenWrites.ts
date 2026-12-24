import { type OfflineTransaction, TransactionSerializer } from '@tanstack/offline-transactions';
import {
  type Collection,
  createTransaction,
  type PendingMutation,
  type Transaction,
} from '@tanstack/react-db';
import { z } from 'zod';
import { isPast, type LogPosition, type ShapeLogs } from './shapeLog';

/**
 * Writes the server has taken, but whose rows this device has not both streamed back and saved.
 * They have left the outbox, so that no page sends them again. Without them a page that opens
 * offline would show the rows from before, and the next edit of a field that is saved whole would
 * put the older value over what the server has.
 *
 * One is never shown over anything newer. Electric's log is in the order of commits, so whatever
 * the device had read of it before it sent the write is older than the write, and so is whatever
 * streams before the write itself. A page shows a write that an earlier one left only when its
 * rows were saved no further along the log than that. If it cannot tell, the rows stand.
 */

/** One change the server has taken. */
export type TakenMutation = {
  mutation: PendingMutation;
  /** The transaction the server made of it. */
  txid: number;
  /** How far this device had read the collection's log when it sent it. */
  sentAt: LogPosition | null;
};

/** Where taken writes are kept: beside the outbox, so that one leaves it as the other gets it. */
export interface TakenStore {
  /** Keeps the write and takes it out of the outbox, both or neither. */
  take: (id: string, value: string) => Promise<void>;
  all: () => Promise<{ id: string; value: string }[]>;
  forget: (id: string) => Promise<void>;
}

/** The device's saved rows. */
export interface SavedRows {
  /** How far along the log a collection's saved rows are, or null when that is not known. */
  savedPosition: (collectionId: string) => Promise<LogPosition | null>;
  /** Whether this page has streamed rows of a collection that it could not save. */
  isBehind: (collectionId: string) => boolean;
}

type Streamed = { utils: { awaitTxId: (txid: number, timeout: number) => Promise<boolean> } };

type Held = TakenMutation & { shown: Transaction | null; over: boolean };

/** The longest a timer runs. */
const FOREVER = 2 ** 31 - 1;
/** How long a stream that has caught up may go on without the write before it is given up. */
export const GIVE_UP_MS = 30_000;
/** How long a page that opens waits to learn how far its saved rows are. */
const LOOK_MS = 5000;
/** Transaction ids as times this far back sort the writes by them, under all that is not sent. */
const LONG_AGO = -8e15;

const keptSchema = z.object({
  write: z.string(),
  sent: z.array(
    z.object({
      txid: z.number(),
      sentAt: z.object({ handle: z.string(), offset: z.string() }).nullable(),
    }),
  ),
});

const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve));

export class TakenWrites {
  private readonly held = new Map<string, Held[]>();
  private readonly serializer: TransactionSerializer;

  constructor(
    private readonly logs: ShapeLogs,
    collections: ConstructorParameters<typeof TransactionSerializer>[0],
    /** Null where rows or writes do not outlive the page: there is nothing to keep then. */
    private readonly device: { store: TakenStore; rows: SavedRows } | null,
  ) {
    this.serializer = new TransactionSerializer(collections);
  }

  /** Whether the write is now on the device, and out of the outbox. */
  async take(id: string, mutations: readonly TakenMutation[]) {
    const held = this.hold(id, mutations);
    const { device } = this;
    const kept = device
      ? // In a promise, so that what cannot be written down is only not kept.
        Promise.resolve().then(() => device.store.take(id, this.serialize(id, mutations)))
      : Promise.reject(new Error('Nothing is kept on this device.'));
    void this.release(id, held, kept);
    return kept.then(
      () => true,
      () => false,
    );
  }

  /** Shows what is still on its way back, for when the write's own transaction ends before it. */
  show(id: string) {
    this.held.get(id)?.forEach((held, index) => {
      if (!held.over && !held.shown) held.shown = display(`${id}:${index}`, held);
    });
  }

  /**
   * Shows the writes that earlier pages or other tabs left, and forgets those that the saved rows
   * may already have. Rejects when they cannot be read.
   */
  async restore() {
    const { device } = this;
    if (!device) return;
    const left = (await device.store.all()).filter(({ id }) => !this.held.has(id));
    const writes = left.flatMap(({ id, value }) => {
      const mutations = this.parse(value);
      if (mutations) return [{ id, mutations }];
      void device.store.forget(id).catch(() => {});
      return [];
    });
    if (writes.length === 0) return;
    const ids = new Set(writes.flatMap(({ mutations }) => mutations.map(collectionId)));
    const saved = new Map(
      await Promise.all(
        [...ids].map(async (id) => [id, await this.savedPosition(device.rows, id)] as const),
      ),
    );
    for (const { id, mutations } of writes) {
      // This page took it meanwhile.
      if (this.held.has(id)) continue;
      const held = this.hold(id, mutations, (mutation) => {
        const position = saved.get(collectionId(mutation));
        const { sentAt } = mutation;
        return Boolean(
          position &&
            sentAt &&
            position.handle === sentAt.handle &&
            !isPast(position.offset, sentAt.offset),
        );
      });
      void this.release(id, held, Promise.resolve());
    }
    // Those that this page has streamed already are over by then.
    await nextTask();
    for (const { id } of writes) this.show(id);
  }

  /**
   * How far the saved rows are, read after they are in the collection. Other tabs save too: read
   * before, it could fall short of the rows on screen.
   */
  private savedPosition(rows: SavedRows, id: string) {
    return Promise.race([
      this.logs.of(id).hydrated.then(() => rows.savedPosition(id)),
      new Promise<null>((resolve) => setTimeout(resolve, LOOK_MS, null)),
    ]).catch(() => null);
  }

  private hold(
    id: string,
    mutations: readonly TakenMutation[],
    isNewest: (mutation: TakenMutation) => boolean = () => true,
  ) {
    const held = mutations.map((mutation) => ({
      ...mutation,
      shown: null,
      over: !isNewest(mutation),
    }));
    this.held.set(id, held);
    return held;
  }

  /** Forgets the write once each of its changes is over and need not be shown by a later page. */
  private async release(id: string, held: Held[], kept: Promise<void>) {
    const done = await Promise.all(held.map((each) => each.over || this.follow(each)));
    if (this.held.get(id) === held) this.held.delete(id);
    if (!done.every(Boolean)) return;
    await kept.then(() => this.device?.store.forget(id)).catch(() => {});
  }

  /**
   * Follows a change until its transaction has streamed, or until nobody can tell whether it has.
   * True when the device's saved rows are to stand from then on.
   */
  private async follow(held: Held): Promise<boolean> {
    const id = collectionId(held);
    const stream = this.logs.of(id);
    let caughtUpAt: number | null = null;
    let streamed = false;
    let unfollow = () => {};
    const arrived = new Promise<void>((resolve) => {
      const { utils } = held.mutation.collection as unknown as Streamed;
      utils.awaitTxId(held.txid, FOREVER).then(
        () => {
          streamed = true;
          resolve();
        },
        // The stream has ended with the page.
        () => {},
      );
    });
    const lost = new Promise<void>((resolve) => {
      const check = () => {
        // In another log its place is not known, and this one's rows may already have it.
        if (stream.position?.handle !== held.sentAt?.handle) end(held);
        else {
          caughtUpAt ??= performance.now();
          if (performance.now() - caughtUpAt < GIVE_UP_MS) return;
        }
        // It may be among what has just streamed, of which `arrived` hears within this task.
        void nextTask().then(resolve);
      };
      unfollow = stream.onCaughtUp(check);
      // A tab that was open already may have changed logs before it read of this write.
      if (stream.position && stream.position.handle !== held.sentAt?.handle) check();
    });
    await Promise.race([arrived, lost]);
    unfollow();
    end(held);
    if (!streamed) return true;
    try {
      await stream.saved();
    } catch {
      return false;
    }
    return !this.device?.rows.isBehind(id);
  }

  private serialize(id: string, mutations: readonly TakenMutation[]) {
    const write: OfflineTransaction = {
      id,
      mutationFnName: '',
      mutations: mutations.map(({ mutation }) => mutation),
      keys: [],
      idempotencyKey: '',
      createdAt: new Date(0),
      retryCount: 0,
      nextAttemptAt: 0,
      version: 1,
    };
    const sent = mutations.map(({ txid, sentAt }) => ({ txid, sentAt }));
    return JSON.stringify({ write: this.serializer.serialize(write), sent });
  }

  private parse(value: string): TakenMutation[] | null {
    try {
      const { write, sent } = keptSchema.parse(JSON.parse(value));
      return this.serializer.deserialize(write).mutations.map((mutation, index) => {
        const place = sent[index];
        if (!place) throw new Error('A change without its transaction');
        return { mutation, ...place };
      });
    } catch (error) {
      console.warn('A change the server has could not be read.', error);
      return null;
    }
  }
}

const collectionId = ({ mutation }: TakenMutation) => mutation.collection.id;
const stateOf = ({ mutation }: TakenMutation) =>
  (mutation.collection as Collection<object, string | number>)._state;

/** Shows a change over its collection's rows, under every write that is not sent yet. */
function display(id: string, held: Held) {
  const overlay = createTransaction({ id, autoCommit: false, mutationFn: async () => {} });
  overlay.isPersisted.promise.catch(() => {});
  // A later write that the server refuses undoes all that is pending on its row. The server has
  // this one.
  overlay.rollback = () => overlay;
  overlay.createdAt = new Date(LONG_AGO + held.txid);
  // A copy: the collection remembers of a mutation whether it has been confirmed.
  overlay.applyMutations([{ ...held.mutation }]);
  const state = stateOf(held);
  state.transactions.set(overlay.id, overlay);
  state.recomputeOptimisticState(true);
  return overlay;
}

/** Leaves it to the synced rows, which may still wait their turn to be shown. */
function end(held: Held) {
  held.over = true;
  const { shown } = held;
  if (!shown) return;
  held.shown = null;
  const state = stateOf(held);
  // Recomputed first: the collection keeps showing a completed change whose row is waiting.
  shown.setState('completed');
  state.recomputeOptimisticState(true);
  state.transactions.delete(shown.id);
}
