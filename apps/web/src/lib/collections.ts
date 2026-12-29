import {
  type Completion,
  completionSchema,
  DEFAULT_USER_SETTINGS,
  homeSchema,
  parseTimestamptz,
  reminderSchema,
  TAG_COLOR_CONFLICT,
  type Tag,
  type Tracker,
  type TrackerTag,
  type TxidResponse,
  tagSchema,
  trackerSchema,
  trackerTagSchema,
  type UserSettings,
  userSettingsSchema,
} from '@bounce/shared';
import { BackoffDefaults, type Row, snakeCamelMapper } from '@electric-sql/client';
import {
  type PersistedCollectionPersistence,
  type PersistedSyncWrappedOptions,
  persistedCollectionOptions,
} from '@tanstack/db-sqlite-persistence-core';
import { electricCollectionOptions } from '@tanstack/electric-db-collection';
import {
  BroadcastChannelLeader,
  NonRetriableError,
  type OfflineTransaction,
  OfflineTransactionAPI,
  startOfflineExecutor,
} from '@tanstack/offline-transactions';
import {
  createCollection,
  type PendingMutation,
  type Transaction,
  useLiveQuery,
} from '@tanstack/react-db';
import { useMemo } from 'react';
import { toast } from 'sonner';
import { z } from 'zod';
import { ApiError, api } from './api';
import { getAuthToken, resolveSignedInUser } from './auth';
import { type DiscardPlan, isRequested, type Need, planDiscard } from './blockedWrites';
import {
  ChangeHeldError,
  CompatibilityError,
  ensureCompatible,
  holdChangesWhile,
  noteFirstTry,
  onServerBack,
  watchChangesSent,
} from './compatibility';
import { FinishedWrites } from './finishedWrites';
import { StayError } from './leavePage';
import { registerLocalData } from './localData';
import { trackLocalRows } from './localRows';
import { createOnlineDetector, openLocalDatabase, openOutbox, outboxName } from './localStore';
import { keepTrying, OutboxLeader } from './outboxLeader';
import { getServerUrl } from './serverUrl';
import { shapeFetch } from './shapeFetch';
import { type LogPosition, logPositionSchema, ShapeLogs } from './shapeLog';
import { MAX_WAIT_MS, retryingShape, tryAgainSoon } from './shapeRetry';
import {
  type GoesOn,
  isHeld,
  isLeaving,
  onSignOutMark,
  tellWhenHeld,
  untilSignOutMark,
} from './signOutMark';
import {
  addPendingWrite,
  getPendingWriteIds,
  getSyncStatus,
  type Needing,
  settlePendingWrite,
  updateSyncStatus,
} from './syncStatus';
import { streamedRow, type TakenMutation, type TakenStore, TakenWrites } from './takenWrites';
import {
  appliedChanges,
  completionCreateRequest,
  completionUpdateRequest,
  homeUpdateRequest,
  reminderCreateRequest,
  reminderUpdateRequest,
  tagCreateRequest,
  tagUpdateRequest,
  trackerCreateRequest,
  trackerTagAddRequest,
  trackerUpdateRequest,
  userSettingsCreateRequest,
  userSettingsUpdateRequest,
} from './writeRequests';

// Collections read from and write to the signed-in user's store on this device, so the app
// shows and edits its data without a connection (Throw's ADR 0002).
const user = await resolveSignedInUser();
const shapeLogs = new ShapeLogs();
const [database, outbox] = await Promise.all([
  user ? openLocalDatabase(user.id, (id) => shapeLogs.of(id).startOver()) : null,
  openOutbox(user?.id ?? null),
]);

/** Keeps nothing: without a database, collections live in memory. */
const memoryOnly: PersistedCollectionPersistence = {
  adapter: {
    loadSubset: async () => [],
    applyCommittedTx: async () => {},
    ensureIndex: async () => {},
  },
};
const persistence = database?.persistence ?? memoryOnly;

/**
 * Adds the database to a synced collection's options. The wrapper swaps in a `sync` that
 * serves rows from the database first and saves synced changes to it; the rest of the
 * options, and so the collection's types, stay as they were.
 *
 * Bump `schemaVersion` whenever the columns the collection's shape syncs change (in the
 * server's `routes/shapes.ts` or the shared schema). Devices then drop their copy of the
 * collection and sync it again, rather than reading rows of the old shape. Queued writes are
 * kept apart from it and are still sent.
 */
function persisted<TOptions extends object>(options: TOptions, schemaVersion: number): TOptions {
  const wrapped = persistedCollectionOptions({
    ...shapeLogs.follow(options as PersistedSyncWrappedOptions<object, string | number>),
    persistence,
    schemaVersion,
  });
  const { id, sync, ...rest } = database ? trackLocalRows(wrapped) : wrapped;
  if (!id) throw new Error('A synced collection needs an id.');
  const start = shapeLogs.startingOver(id, (params) => {
    const running = sync.sync(params);
    return typeof running === 'object' ? running : { cleanup: running ?? undefined };
  });
  return { ...rest, id, sync: { ...sync, sync: start } } as unknown as TOptions;
}

const shapeOptions = (shape: string) => ({
  url: `${getServerUrl()}/api/shapes/${shape}`,
  // Around the retries: one that waits to be sent is no failure, and Electric can still call it off.
  fetchClient: shapeLogs.fetchFor(shape, retryingShape(shapeFetch)),
  // For the answers it still retries by itself, which say when to come back.
  backoffOptions: { ...BackoffDefaults, maxDelay: MAX_WAIT_MS },
  headers: { Authorization: () => `Bearer ${getAuthToken() ?? ''}` },
  columnMapper: snakeCamelMapper(),
  // Synced only because it is part of the key. Devices have one home and never name it.
  transformer: <T>({ homeId: _homeId, ...row }: Row<T>): Row<T> => row,
  // Server times are kept as ISO strings, which compare in order (see `timestampSchema`).
  parser: { timestamptz: parseTimestamptz },
});

/**
 * Keeps a collection syncing whether or not anything on screen reads it, so its rows are on
 * the device before the user goes offline, and a write's hand-over (`awaitTxId`) always has a
 * stream to wait on.
 */
const alwaysSynced = { startSync: true, gcTime: 0 } as const;

/** The signed-in user's home, synced from Postgres through Electric: one row. */
export const homesCollection = createCollection(
  persisted(
    electricCollectionOptions({
      ...alwaysSynced,
      id: 'homes',
      schema: homeSchema,
      getKey: (home) => home.id,
      shapeOptions: shapeOptions('homes'),
    }),
    1,
  ),
);

/** The home's tags. One that a tracker names can be gone, which reads as not having it. */
export const tagsCollection = createCollection(
  persisted(
    electricCollectionOptions({
      ...alwaysSynced,
      id: 'tags',
      schema: tagSchema,
      getKey: (tag) => tag.id,
      shapeOptions: shapeOptions('tags'),
    }),
    2,
  ),
);

/** The home's trackers, deleted ones too. Its primary tag can arrive on another stream. */
export const trackersCollection = createCollection(
  persisted(
    electricCollectionOptions({
      ...alwaysSynced,
      id: 'trackers',
      schema: trackerSchema,
      getKey: (tracker) => tracker.id,
      shapeOptions: shapeOptions('trackers'),
    }),
    2,
  ),
);

export const trackerTagKey = ({ trackerId, tagId }: TrackerTag) => `${trackerId}:${tagId}`;

export const trackerTagsCollection = createCollection(
  persisted(
    electricCollectionOptions({
      ...alwaysSynced,
      id: 'trackerTags',
      schema: trackerTagSchema,
      getKey: trackerTagKey,
      shapeOptions: shapeOptions('trackerTags'),
    }),
    1,
  ),
);

/** Every completion of the home's trackers. Change them only through `lib/completions`. */
export const completionsCollection = createCollection(
  persisted(
    electricCollectionOptions({
      ...alwaysSynced,
      id: 'completions',
      schema: completionSchema,
      getKey: (completion) => completion.id,
      shapeOptions: shapeOptions('completions'),
    }),
    // 2: each has its kind, a use or the tracker done.
    2,
  ),
);

/**
 * The signed-in user's own reminders (ADR 0007). When each rings next is the server's, which no
 * device syncs. Change them only through `lib/reminders`.
 */
export const remindersCollection = createCollection(
  persisted(
    electricCollectionOptions({
      ...alwaysSynced,
      id: 'reminders',
      schema: reminderSchema,
      getKey: (reminder) => reminder.id,
      shapeOptions: shapeOptions('reminders'),
    }),
    1,
  ),
);

/**
 * The signed-in user's own settings: one row, or none until the user first changes one, which
 * reads as the defaults (`DEFAULT_USER_SETTINGS`). Change it only through `lib/userSettings`.
 */
export const userSettingsCollection = createCollection(
  persisted(
    electricCollectionOptions({
      ...alwaysSynced,
      id: 'userSettings',
      schema: userSettingsSchema,
      getKey: (settings: UserSettings) => settings.userId,
      shapeOptions: shapeOptions('userSettings'),
    }),
    1,
  ),
);

/** Queued writes name their collection by its key here, so a key is never changed. */
const writableCollections = {
  homes: homesCollection,
  tags: tagsCollection,
  trackers: trackersCollection,
  trackerTags: trackerTagsCollection,
  completions: completionsCollection,
  reminders: remindersCollection,
  userSettings: userSettingsCollection,
};

type WritableCollection = (typeof writableCollections)[keyof typeof writableCollections];

/** Takes the writes that are done out of the outbox, in order also when the device's storage fails. */
const finished = new FinishedWrites(outboxName(user?.id ?? ''), {
  remove: (id) => executor.removeFromOutbox(id),
  store: async (ids) => {
    if (isSigningOut()) return;
    const unsent = new Set(getPendingWriteIds());
    await Promise.all(
      queuedWrites()
        .filter(({ id }) => ids.has(id) && unsent.has(id))
        // biome-ignore lint/complexity/useLiteralKeys: private.
        .map((transaction) => executor['outbox']?.add(transaction)),
    );
  },
  isDeleted: () => outbox.isDeleted(),
  untilStays: () => untilSignOutMark(() => !mayNotSave()),
});

/** Moves writes out of the outbox too, so not before the older ones that are done. */
const takenInOrder: TakenStore | null = outbox.taken && {
  ...outbox.taken,
  take: async (id, value) => {
    if (!(await finished.clear())) throw new Error('An older change is still in the outbox.');
    await outbox.taken?.take(id, value);
  },
};

/** Writes the server has taken, which stay on the device until their rows are. */
const takenWrites = new TakenWrites(
  shapeLogs,
  writableCollections,
  database && takenInOrder && { store: takenInOrder, rows: database.rows },
);

/** A collection's requests. Null when the change is none the server takes. */
type Writer = Partial<
  Record<PendingMutation['type'], (mutation: PendingMutation) => Promise<TxidResponse> | null>
>;

const keyOf = (mutation: PendingMutation) => String(mutation.key);
const underTracker = trackerTagSchema.pick({ trackerId: true });
/** The tracker a row belongs to, which its requests name in their path. */
const trackerOf = (row: object) => underTracker.parse(row).trackerId;

const writers: Record<keyof typeof writableCollections, Writer> = {
  homes: {
    update: ({ changes }) => {
      const body = homeUpdateRequest(changes);
      return body && api.updateHome(body);
    },
  },
  tags: {
    insert: ({ modified }) => api.createTag(tagCreateRequest(modified)),
    update: (mutation) => {
      const body = tagUpdateRequest(mutation.changes);
      return body && api.updateTag(keyOf(mutation), body);
    },
    delete: (mutation) => api.deleteTag(keyOf(mutation)),
  },
  trackers: {
    insert: ({ modified }) => api.createTracker(trackerCreateRequest(modified)),
    update: (mutation) => {
      const body = trackerUpdateRequest(mutation);
      return body && api.updateTracker(keyOf(mutation), body);
    },
    delete: (mutation) => api.removeTracker(keyOf(mutation)),
  },
  trackerTags: {
    insert: ({ modified }) =>
      api.addTrackerTag(trackerOf(modified), trackerTagAddRequest(modified)),
    delete: ({ original }) => {
      const { trackerId, tagId } = trackerTagSchema.parse(original);
      return api.removeTrackerTag(trackerId, tagId);
    },
  },
  completions: {
    insert: ({ modified }) =>
      api.createCompletion(trackerOf(modified), completionCreateRequest(modified)),
    update: (mutation) => {
      const body = completionUpdateRequest(mutation);
      return body && api.updateCompletion(trackerOf(mutation.modified), keyOf(mutation), body);
    },
    delete: (mutation) => api.removeCompletion(trackerOf(mutation.original), keyOf(mutation)),
  },
  reminders: {
    insert: ({ modified }) => api.createReminder(reminderCreateRequest(modified)),
    update: (mutation) => {
      const body = reminderUpdateRequest(mutation);
      return body && api.updateReminder(keyOf(mutation), body);
    },
    delete: (mutation) => api.removeReminder(keyOf(mutation)),
  },
  // The server makes the row on the first write, so a device's first change is a create.
  userSettings: {
    insert: ({ modified }) => {
      const body = userSettingsCreateRequest(modified);
      return body && api.updateUserSettings(body);
    },
    update: ({ changes }) => {
      const body = userSettingsUpdateRequest(changes);
      return body && api.updateUserSettings(body);
    },
  },
};

/** How long to wait for Electric to stream a write back before letting it settle anyway. */
const SYNC_WAIT_MS = 30_000;

/**
 * Writes that would be lost with the page: nothing has stored them yet. Each with whether the
 * outbox was already deleted as it was made (`isGivenUp`).
 */
const unstoredWrites = new Map<string, boolean>();
let onAllStored = () => {};
function noteStored(id: string) {
  unstoredWrites.delete(id);
  if (unstoredWrites.size === 0) onAllStored();
}
/** Writes this device could not keep, which were rolled back unsent. */
const lostWrites = new Set<string>();
/** Writes this tab sent without the outbox, which nothing sends again. */
const sentDirectly = new Set<string>();
/** Changes that failed for good. Their writes are rolled back only a little later. */
const undone = new WeakSet<PendingMutation>();
/** Writes whose rows were corrected while they were not in the outbox, or only on their way. */
const correctedUnstored = new Set<string>();

/**
 * How far each collection's log had been read as a write was made, which the outbox keeps with it.
 * One that an older version queued has none, and those pass over it.
 */
const placesMetadata = z.object({ places: z.record(z.string(), logPositionSchema) });

const notificationSnoozeMetadata = z.object({ ringAt: z.string() });

/**
 * An Android notification's Snooze, through the route that only moves a snooze later: the outbox
 * may send it long after the tap, over a later one from another device.
 */
function sendNotificationSnooze(mutation: PendingMutation, ringAt: string) {
  const { snoozedUntil, snoozedFor } = reminderSchema.parse(mutation.modified);
  if (snoozedUntil === null) throw reject('Nothing sends this change.');
  return api.snoozeFromNotification(keyOf(mutation), { until: snoozedUntil, snoozedFor, ringAt });
}

/**
 * Whether no change may leave now. Its user agreed to lose what waits when the account signs out,
 * and what waits here was lost if that deleted the outbox, though the account is back since. A tab
 * without the outbox goes on while the changes are counted again: its own are not among them.
 */
const mayNotSend = () =>
  executor.isOfflineEnabled ? mayNotSave() || outbox.isDeleted() : isSigningOut();
holdChangesWhile(mayNotSend);

/**
 * Whether a write was given up with the outbox, though the account is back since. A tab without the
 * outbox can still send those made after that.
 */
const isGivenUp = (madeAfter: boolean) => outbox.isDeleted() && !madeAfter;

/**
 * Sends a change once it may leave. This is the one place that keeps the changes of an account that
 * is signing out, whatever woke the outbox. Such a change waits here rather than fail, so it is sent
 * as if nothing had happened if the account stays. One that has left cannot be called back.
 */
async function sendUnlessHeld<T>(
  id: string,
  madeAfter: boolean,
  send: () => T | Promise<T>,
): Promise<T> {
  for (;;) {
    await untilSignOutMark(() => !mayNotSend() && !isGivenUp(madeAfter));
    const triedBefore = lastTried;
    // Not while it is held: a return in that time would delay the change once it may leave.
    if (executor.isOfflineEnabled && lastTried !== id) {
      lastTried = id;
      noteFirstTry();
    }
    try {
      return await send();
    } catch (error) {
      // Held only as it was about to leave. From the start again: the account may have a new token.
      if (!(error instanceof ChangeHeldError)) throw error;
      lastTried = triedBefore;
    }
  }
}

async function sendLegacyColor(
  send: (mutation: PendingMutation) => Promise<TxidResponse | null>,
  mutation: PendingMutation,
) {
  try {
    return { sent: mutation, answer: await send(mutation) };
  } catch (error) {
    if (!(error instanceof ApiError && error.isRefusal(409, TAG_COLOR_CONFLICT))) throw error;
    // Protocol 1 allowed repeated colors. The server knows about claims from other devices.
    const sent = {
      ...mutation,
      modified: { ...mutation.modified, color: null },
      changes: { ...mutation.changes, color: null },
    };
    return { sent, answer: await send(sent) };
  }
}

/**
 * Sends one queued transaction to the API, then waits until Electric streams it back so the
 * optimistic state hands over to synced rows without flicker. The outbox retries whatever
 * this throws, except `NonRetriableError`, which drops the write and rolls it back.
 */
async function pushWrites({
  transaction,
}: {
  transaction: Pick<OfflineTransaction, 'id' | 'mutations' | 'metadata'>;
}) {
  const waits: { collection: WritableCollection; txid: number }[] = [];
  const taken: TakenMutation[] = [];
  /** Changes the server makes by itself, as part of another one of their collection. */
  const implied: PendingMutation[] = [];
  /** Those taken whose transaction may be a later one than the one that made them. */
  const madeEarlier = new Set<TakenMutation>();
  /** What the server has, also when it refuses a later change of the same write. */
  const accepted = new Set<PendingMutation>();
  /** The change being sent. */
  let current: PendingMutation | undefined;
  if (!executor.isOfflineEnabled) sentDirectly.add(transaction.id);
  const madeAfter = unstoredWrites.get(transaction.id) ?? false;
  try {
    if (await discarded.get(transaction.id)) throw new NonRetriableError('Discarded');
    const branch: unknown = transaction.metadata?.deleteTagBranch;
    const legacyColors = transaction.metadata?.legacyColorKeys;
    const places = placesMetadata.safeParse(transaction.metadata).data?.places;
    const notification = notificationSnoozeMetadata.safeParse(
      transaction.metadata?.notificationSnooze,
    );
    // In the order they were made, also when a retry follows one that got halfway.
    for (const mutation of transaction.mutations) {
      current = mutation;
      hasSent = watchChangesSent();
      const [name, collection] = writableOf(mutation);
      if (
        branch &&
        !(name === 'tags' && mutation.type === 'delete' && keyOf(mutation) === branch)
      ) {
        implied.push(mutation);
        continue;
      }
      const writer =
        name === 'reminders' && mutation.type === 'update' && notification.success
          ? (snoozed: PendingMutation) => sendNotificationSnooze(snoozed, notification.data.ringAt)
          : writers[name][mutation.type];
      if (!writer) throw reject('Nothing sends this change.');
      let sentAt: LogPosition | null = null;
      const send = (change: PendingMutation) =>
        sendUnlessHeld(transaction.id, madeAfter, async () => {
          sentAt = await takenWrites.placeOf(collection.id);
          return writer(change);
        });
      const { sent, answer } =
        name === 'tags' && Array.isArray(legacyColors) && legacyColors.includes(mutation.globalKey)
          ? await sendLegacyColor(send, mutation)
          : { sent: mutation, answer: await send(mutation) };
      if (answer === null) {
        implied.push(mutation);
        continue;
      }
      accepted.add(mutation);
      if (answer.txid !== null) {
        waits.push({ collection, txid: answer.txid });
        taken.push({
          mutation: { ...sent, changes: sentFields(sent) },
          txid: answer.txid,
          sentAt,
        });
      } else if (answer.appliedTxid !== undefined) {
        // An earlier try got through and its answer was lost. What that made can have streamed since,
        // and newer rows after it, so it counts from when the change was made. If this page does not
        // know whether it has, the rows stand. Nothing waits for it, or it could hold up the rest.
        // One made before anything was read has no place, and is heard of in a log read from its start.
        const madeAt = places?.[collection.id] ?? null;
        if (shapeLogs.of(collection.id).hasAllSince(madeAt)) {
          const change = {
            mutation: { ...sent, changes: sentFields(sent) },
            txid: answer.appliedTxid,
            sentAt: madeAt,
          };
          taken.push(change);
          // A deletion has the transaction to itself. A row may have been written again.
          if (mutation.type !== 'delete') madeEarlier.add(change);
        }
      }
    }
  } catch (error) {
    // First, since asking whether the server is there can take ten seconds.
    await splitTaken(transaction, withImplied(taken, implied, madeEarlier));
    const classified = classifyWriteError(await sinceServerIsAway(error));
    const refused = classified instanceof NonRetriableError;
    // What was sent directly is undone rather than tried again, so it holds nothing up.
    if (current && classified instanceof BlockedError && !sentDirectly.has(transaction.id))
      noteBlocked(transaction, current);
    else updateSyncStatus({ blocked: null });
    // Before it leaves the outbox: a page that closes in between finds both, and sends it again.
    if (refused || sentDirectly.has(transaction.id))
      await undo(transaction.mutations.filter((mutation) => !accepted.has(mutation)));
    if (refused) settlePendingWrite(transaction.id);
    throw classified;
  }
  updateSyncStatus({ offline: false, signedOut: false, blocked: null });
  noteStored(transaction.id);
  settlePendingWrite(transaction.id);
  // Out of the outbox now rather than once it streams back: a page that closed in between would
  // send it again at its next start, over anything newer. That page shows it instead. What cannot
  // be kept leaves all the same, and the outbox removes it once more after this.
  const isKept = await keepTaken(transaction.id, withImplied(taken, implied, madeEarlier));
  if (!isKept && !sentDirectly.has(transaction.id)) await finished.finish(transaction.id);
  await Promise.all(
    waits.map(({ collection, txid }) =>
      // The server has the write; a slow stream only delays the hand-over.
      collection.utils.awaitTxId(txid, SYNC_WAIT_MS).catch(() => false),
    ),
  );
  takenWrites.show(transaction.id);
}

/**
 * With what the server did by itself as part of the changes it has taken. Not as part of one made
 * earlier than its transaction: others may have changed those rows in between.
 */
function withImplied(
  taken: readonly TakenMutation[],
  implied: readonly PendingMutation[],
  madeEarlier: ReadonlySet<TakenMutation>,
) {
  return [
    ...taken,
    ...implied.flatMap((mutation) => {
      const cause = taken.find((each) => each.mutation.collection.id === mutation.collection.id);
      return cause && !madeEarlier.has(cause) ? [{ ...cause, mutation }] : [];
    }),
  ];
}

/**
 * The fields a change set on the server's row. Of an insert, those that replace the ones of a row
 * the server has already: it merges a first settings change into another device's, and leaves any
 * other row as it is.
 */
function sentFields(mutation: PendingMutation): Record<string, unknown> {
  const { collection, type, modified } = mutation;
  if (type === 'update') return appliedChanges(mutation);
  if (type === 'insert' && collection.id === userSettingsCollection.id)
    return userSettingsCreateRequest(modified) ?? {};
  return {};
}

/**
 * Takes out of a write that failed what the server has of it, and keeps that as taken. A retry
 * would send it once more, over anything newer, and a refusal of the rest would undo it here. The
 * outbox stores the write as it is after this.
 */
async function splitTaken(
  { id, mutations }: Pick<OfflineTransaction, 'id' | 'mutations'>,
  taken: readonly TakenMutation[],
) {
  const [first] = taken;
  if (!first || isSigningOut()) return;
  // By a row, which is in one part only: one transaction can be named for several.
  const part = `${id}:${first.mutation.globalKey}`;
  const kept = takenWrites.take(part, taken);
  // Shown under the write before it is taken out of it, so that it never leaves the screen.
  takenWrites.show(part);
  takeOut(id, mutations, new Set(taken.map(({ mutation }) => mutation.globalKey)));
  await kept;
}

/** Takes these rows out of a write, where it is shown and in the outbox's own list of it. */
function takeOut(id: string, mutations: PendingMutation[], rows: ReadonlySet<string>) {
  const states = new Set(mutations.map(({ collection }) => collection._state));
  const lists = new Set([mutations]);
  // One found in the outbox shows a list of its own.
  for (const state of states) lists.add(state.transactions.get(id)?.mutations ?? mutations);
  for (const list of lists)
    list.splice(0, list.length, ...list.filter(({ globalKey }) => !rows.has(globalKey)));
  const left = new Set(mutations.map(({ collection }) => collection._state));
  for (const state of states) {
    // Nothing would tell a collection with none of the write's rows left that it is done, and the
    // rows that stream would wait for it.
    if (!left.has(state)) state.transactions.delete(id);
    state.recomputeOptimisticState(true);
    if (state.pendingSyncedTransactions.length > 0) state.commitPendingTransactions();
  }
}

/** False for a write that is not on the device now: one to a signed-out account must not be. */
async function keepTaken(id: string, taken: readonly TakenMutation[]) {
  if (taken.length === 0 || isSigningOut()) return false;
  return takenWrites.take(id, taken);
}

const isSigningOut = () => user !== null && isLeaving(user.id);
/** Also while a sign-out counts the unsent changes again, which may call it off. */
const mayNotSave = () => user !== null && isHeld(user.id);

function writableOf(mutation: PendingMutation) {
  const found = (
    Object.entries(writableCollections) as [keyof typeof writableCollections, WritableCollection][]
  ).find(([, collection]) => collection.id === mutation.collection.id);
  if (!found) throw reject('Nothing sends this change.');
  return found;
}

/** Whether something in front of the server kept a write, rather than being unable to pass it on. */
const isKeptFromServer = ({ refused, status }: ApiError) =>
  !refused && status < 500 && ![401, 408, 429].includes(status);

/**
 * Why a write failed, by whether the server is there right after. A proxy whose server is away, or a
 * network that asks for a sign-in first, keeps everything from it, and the write only has to wait.
 */
async function sinceServerIsAway(error: unknown): Promise<unknown> {
  if (!(error instanceof ApiError) || !isKeptFromServer(error) || error.isMarked) return error;
  return ensureCompatible(true).then(
    () => error,
    (reason: unknown) => reason,
  );
}

/**
 * Sorts a failed write into one to retry (the connection or the server may come back, or
 * the user may sign in again) and one that will never succeed. Retried errors get fixed
 * messages: the outbox gives up on any whose message mentions some 4xx status codes.
 */
function classifyWriteError(error: unknown): Error {
  // A protocol mismatch must never become a permanent rejection that discards local edits.
  if (error instanceof CompatibilityError) return new Error(error.message);
  // Already reported.
  if (error instanceof NonRetriableError) return error;
  if (error instanceof z.ZodError) return reject('Invalid change');
  if (error instanceof ApiError) {
    // `sendChange` has said so, unless the token was replaced: the retry sends the new one.
    if (error.status === 401) return new Error('Waiting for sign-in');
    if (error.status < 500 && error.status !== 408 && error.status !== 429) {
      updateSyncStatus({ offline: false });
      // Only the server itself can say a write will never succeed.
      if (isKeptFromServer(error)) return new BlockedError();
      // A 404 is an edit to something deleted on another device before it arrived.
      return reject(
        error.status === 404 ? 'It was deleted on another device.' : 'The server turned it down.',
      );
    }
    updateSyncStatus({ offline: true });
    return new Error('Server unavailable');
  }
  // `fetch` rejects when the server cannot be reached.
  updateSyncStatus({ offline: true });
  return new Error('Server unreachable');
}

/** Something in front of the server refused a write, which says nothing about the write itself. */
class BlockedError extends Error {
  constructor() {
    super('Refused on the way to the server');
  }
}

/**
 * Writes the user gave up on, which are dropped in place of their next try: each once it is known
 * whether the device could take it out of the outbox.
 */
const discarded = new Map<string, Promise<boolean>>();

/** What a tag or tracker is called, or was before a queued change deleted it. */
function nameOf(collection: typeof tagsCollection | typeof trackersCollection, id: unknown) {
  const shown = collection.get(String(id));
  if (shown) return shown.name;
  const named = z.object({ name: z.string() });
  const rows = queuedWrites()
    .flatMap(({ mutations }) => mutations)
    .filter((mutation) => mutation.collection.id === collection.id && mutation.key === id)
    .map(({ type, original, modified }) => (type === 'delete' ? original : modified));
  return named.safeParse(rows.at(-1)).data?.name;
}

/** What a write changes, for the user to tell which one it is. */
function changeLabel(mutation: PendingMutation) {
  const [name] = writableOf(mutation);
  const row = mutation.type === 'delete' ? mutation.original : mutation.modified;
  const named = z.object({ name: z.string() }).safeParse(row).data?.name;
  const under = underTracker.safeParse(row).data?.trackerId;
  const title = named ?? (under && nameOf(trackersCollection, under));
  const of = (noun: string, link = '') => (title ? `${noun}${link} “${title}”` : noun);
  switch (name) {
    case 'homes':
      return 'Time zone';
    case 'userSettings':
      return 'Settings';
    case 'tags':
      return of('Tag');
    case 'trackers':
      return of('Tracker');
    case 'trackerTags':
      return of('Tags', ' of');
    case 'reminders':
      return of('Reminder', ' for');
    case 'completions':
      return of('kind' in row && row.kind === 'use' ? 'Use' : 'Bounce', ' of');
  }
}

/** Notes the write that is held up, by the change that was refused and how many are left after it. */
function noteBlocked(
  { id, mutations, metadata }: Pick<OfflineTransaction, 'id' | 'mutations' | 'metadata'>,
  refused: PendingMutation,
) {
  const others = metadata?.deleteTagBranch
    ? 0
    : mutations.slice(mutations.indexOf(refused) + 1).filter(isRequested).length;
  const label = `${changeLabel(refused)}${others > 0 ? ` and ${others} more` : ''}`;
  const { blocked } = getSyncStatus();
  if (blocked?.id !== id || blocked.label !== label) updateSyncStatus({ blocked: { id, label } });
}

/** The tags as the server has them, before what is queued. */
function sentTags() {
  const { _state: state } = tagsCollection;
  const rows = new Map<string, object>();
  const streamed = state.pendingSyncedTransactions.flatMap(({ operations }) =>
    operations.map(({ key }) => key),
  );
  for (const key of new Set([...state.syncedData.keys(), ...streamed])) {
    const row = streamedRow(tagsCollection as unknown as PendingMutation['collection'], key);
    if (row) rows.set(String(key), row);
  }
  // What it has taken and has not streamed yet.
  const queued = new Set(queuedWrites().map(({ id }) => id));
  for (const transaction of state.transactions.values()) {
    if (queued.has(transaction.id) || !isActive(transaction)) continue;
    for (const mutation of transaction.mutations) {
      if (mutation.collection.id !== tagsCollection.id) continue;
      const key = String(mutation.key);
      if (mutation.type === 'delete') rows.delete(key);
      else rows.set(key, { ...(rows.get(key) ?? mutation.modified), ...mutation.changes });
    }
  }
  return [...rows.values()] as Tag[];
}

/** What discarding a write does, while it is still to be sent. */
function planFor(id: string) {
  const unsent = new Set(getPendingWriteIds());
  const queue = queuedWrites().filter((each) => unsent.has(each.id));
  const place = queue.findIndex((each) => each.id === id);
  const discarding = queue[place];
  if (!discarding) return null;
  const later = queue.slice(place + 1);
  const has = (collectionId: string, key: string) => {
    const collection = Object.values(writableCollections).find((each) => each.id === collectionId);
    return Boolean(
      collection && streamedRow(collection as unknown as PendingMutation['collection'], key),
    );
  };
  const plan = planDiscard(discarding, later, { tags: sentTags(), has });
  return { ...plan, write: discarding, later };
}

/** What a change that goes with a discarded one is called, among the others that do. */
function needLabel({ mutation, part }: Need) {
  const [name] = writableOf(mutation);
  const row = mutation.type === 'delete' ? mutation.original : mutation.modified;
  const tagOf = (tagId: unknown) => `“${nameOf(tagsCollection, tagId) ?? ''}”`;
  if (name === 'trackerTags' || part === 'tag') {
    const { trackerId = keyOf(mutation), tagId = undefined } = trackerTagSchema
      .partial()
      .parse(row);
    const tracker = nameOf(trackersCollection, trackerId) ?? '';
    return `Tag ${tagOf(tagId ?? ('primaryTagId' in row && row.primaryTagId))} on “${tracker}”`;
  }
  if (part === 'place') return `Move of tag ${tagOf(mutation.key)}`;
  if (part === 'look') return `Color of tag ${tagOf(mutation.key)}`;
  if (name === 'tags' && mutation.type === 'delete')
    return `Deletion of tag ${tagOf(mutation.key)}`;
  return changeLabel(mutation);
}

/** How many of the changes that go with a discarded one are named to the user. */
const NAMED = 3;

/** What goes with a write if it is discarded: which changes, and in words. */
export function whatNeeds(id: string): Needing {
  const plan = planFor(id);
  if (!plan) return NOTHING;
  const own = new Set(plan.write.mutations.map(({ globalKey }) => globalKey));
  const rows = new Set<string>();
  const labels = new Map<string, number>();
  for (const need of plan.needs) {
    const { globalKey } = need.mutation;
    // One of a row is enough: what was made and changed since is one thing to its user.
    if (rows.has(globalKey)) continue;
    rows.add(globalKey);
    const label = own.has(globalKey) ? 'later changes to it' : needLabel(need);
    labels.set(label, (labels.get(label) ?? 0) + 1);
  }
  const all = [...labels].map(([label, count]) => (count > 1 ? `${label} (${count})` : label));
  const named = all.length > NAMED + 1 ? all.slice(0, NAMED) : all;
  const others = [...labels.values()].slice(named.length).reduce((sum, count) => sum + count, 0);
  const parts = others > 0 ? [...named, `${others} more`] : named;
  const last = parts.length > 1 ? ` and ${parts.pop()}` : '';
  return { ids: needIds(plan), text: `${parts.join(', ')}${last}` };
}

const NOTHING: Needing = { ids: [], text: '' };
const needIds = ({ needs }: DiscardPlan) =>
  needs.map(({ writeId, mutation, part }) => `${writeId}:${mutation.globalKey}:${part}`);

/** The later writes as a plan leaves them, for the outbox to store. */
function rewritten({ later, lost, revised }: DiscardPlan & { later: OfflineTransaction[] }) {
  return later.flatMap((write) => {
    const out = lost.get(write.id);
    const mutations = write.mutations
      .filter((mutation) => !out?.has(mutation))
      .map((mutation) => ({ ...mutation, ...revised.get(mutation) }));
    const isChanged = out || write.mutations.some((mutation) => revised.has(mutation));
    if (!isChanged || mutations.length === 0) return [];
    // biome-ignore lint/complexity/useLiteralKeys: private, and the only way to store several at once.
    const value = executor['outbox']?.['serializer'].serialize({ ...write, mutations });
    return value === undefined ? [] : [{ id: write.id, value }];
  });
}

/** How long a discard waits for the changes that the device is still storing. */
const STORE_WAIT_MS = 5000;

/** Settles once every change made so far is in the queue, where one that needs another is found. */
async function untilQueued() {
  const deadline = Date.now() + STORE_WAIT_MS;
  const made = [...unstoredWrites.keys()].filter((id) => !sentDirectly.has(id));
  for (;;) {
    const queued = new Set(queuedWrites().map(({ id }) => id));
    const pending = new Set(getPendingWriteIds());
    if (made.every((id) => queued.has(id) || !pending.has(id))) return;
    if (Date.now() >= deadline) throw new Error('Changes are still being stored.');
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

/**
 * Drops a change that something in front of the server keeps refusing, and undoes it here with what
 * needs it (`planDiscard`), so that the others are sent. One that gets through after all before then
 * stays. Returns what needs it, and changes nothing, if that is more than the user has `agreed` to lose
 * (`whatNeeds`). Rejects when the device cannot take it out of the outbox, where the next page would
 * find it: then nothing changes either.
 */
export async function discardBlockedWrite(
  id: string,
  agreed: readonly string[] = [],
): Promise<Needing | null> {
  // biome-ignore lint/complexity/useLiteralKeys: private, and the only way to send before the wait is over.
  const sender = executor['executor'];
  // A try that is under way can still get it through.
  await sender?.executeAll().catch(() => {});
  await untilQueued();
  // By the outbox and not by what is shown: that try may have ended in another way.
  const plan = planFor(id);
  if (!plan) return null;
  if (needIds(plan).some((each) => !agreed.includes(each))) return whatNeeds(id);
  const { write: queued, later, lost, revised } = plan;
  const emptied = later.filter((each) => lost.get(each.id)?.size === each.mutations.length);
  const gone = [id, ...emptied.map((each) => each.id)];
  const removing = finished.takeOut(gone, () => outbox.rewrite(gone, rewritten(plan)));
  const isRemoved = removing.then(
    () => true,
    () => false,
  );
  for (const each of gone) discarded.set(each, isRemoved);
  try {
    await removing;
  } catch (error) {
    for (const each of gone) discarded.delete(each);
    throw error;
  }
  // Undoing them must not store them again (`storeAgain`), and does not wait for a connection.
  for (const each of gone) settlePendingWrite(each);
  for (const [mutation, left] of revised) Object.assign(mutation, left);
  const undoing = undo([...queued.mutations, ...[...lost.values()].flatMap((each) => [...each])]);
  for (const { id: writeId, mutations } of later) {
    const out = lost.get(writeId);
    // Taken out only now, so that what they did comes out of the rows of the others.
    if (out && !gone.includes(writeId))
      takeOut(writeId, mutations, new Set([...out].map(({ globalKey }) => globalKey)));
  }
  for (const state of new Set([...revised.keys()].map(({ collection }) => collection._state)))
    state.recomputeOptimisticState(true);
  await undoing;
  if (getSyncStatus().blocked?.id === id) updateSyncStatus({ blocked: null });
  // A try that began meanwhile finds it gone, which ends that in an error.
  await sender?.executeAll().catch(() => {});
  sender?.resetRetryDelays();
  await sender?.executeAll();
  return null;
}

/** The write that the outbox tried last. */
let lastTried: string | undefined;

/** Whether the last try has sent the change it is at. */
let hasSent = () => false;

/** Has the outbox try once more after the try under way, if that fails. */
async function tryOnceMore() {
  // biome-ignore lint/complexity/useLiteralKeys: private, as above.
  const sender = executor['executor'];
  const first = () => queuedWrites()[0]?.id;
  const trying = first();
  await sender?.executeAll();
  // The ones after it are first sent once it is through, to a server that is back.
  if (first() !== trying) return;
  sender?.resetRetryDelays();
  await sender?.executeAll();
}

function reject(reason: string) {
  reportUnsaved(reason);
  return new NonRetriableError(reason);
}

function reportUnsaved(reason: string) {
  toast.error('A change could not be saved', { description: reason });
}

// What a try has sent as the server comes back may have left before that, and fail. A change whose
// own check found the server back has yet to leave, and needs no second try. Nor does the one that
// the detector starts, so this comes before it.
function repeatTry() {
  // biome-ignore lint/complexity/useLiteralKeys: private, and the only way to learn of it.
  const isTrying = Boolean(executor['executor']?.getRunningCount());
  if (isTrying && hasSent()) tryOnceMore().catch(() => {});
}
onServerBack(repeatTry);
const onlineDetector = createOnlineDetector();
// The same when the connection or the app comes back. The library would not hear of it during a try,
// which asks whether the server is there for up to ten seconds after a refusal.
onlineDetector.onConnection(() => {
  if (onlineDetector.isConnected()) repeatTry();
});
// The account stays after all, or its sign-out failed: what was held back goes at once.
let wasHeld = mayNotSave();
onSignOutMark(() => {
  const before = wasHeld;
  wasHeld = mayNotSave();
  if (before && !wasHeld) onlineDetector.wakeOutbox();
});
const leaderName = outboxName(user?.id ?? '');
const leader =
  outbox.durable && OutboxLeader.isSupported() ? new OutboxLeader(leaderName) : undefined;

// Already durable: they came from the outbox.
const restoredWrites = new Set<string>();
/** When the newest write was queued, by the clock of `nextQueueTime`. */
let lastQueued = 0;

/**
 * The outbox: writes are stored on the device before they are sent, and sent in order,
 * retrying until the server has them. Only one tab per user keeps the outbox; the others
 * send their writes straight away and need a connection.
 */
const executor = startOfflineExecutor({
  collections: writableCollections,
  mutationFns: { push: pushWrites },
  storage: outbox.storage,
  // Browsers offer Web Locks to secure origins only. An outbox in memory is this tab's alone.
  leaderElection:
    leader ?? (outbox.durable ? new BroadcastChannelLeader(leaderName) : soleLeader()),
  onlineDetector,
  onLeadershipChange: (isLeader) => {
    updateSyncStatus({ sharedTab: !isLeader });
    // The tab that has it now sends them again, as it cannot tell.
    if (!isLeader) finished.forget();
  },
  // Called with the writes an earlier visit, or the tab that had the outbox before this one,
  // left in it. They show as pending until they sync.
  beforeRetry: (queued) => {
    for (const { id, createdAt } of queued) {
      restoredWrites.add(id);
      addPendingWrite(id);
      lastQueued = Math.max(lastQueued, createdAt.getTime());
    }
    return queued;
  },
});

/** The reading of what the outbox already held: until it is done, or tried again if it failed. */
let reading: Promise<void> | null = null;
/** Whether the last reading failed, so that what the outbox holds still waits to be sent. */
let unread = false;
/** Whether the queue itself has been read, also when reading the taken changes then failed. */
let queueRead = false;
// biome-ignore lint/complexity/useLiteralKeys: private, as below.
const readQueue = executor['loadAndReplayTransactions'].bind(executor);
function readOutbox() {
  unread = false;
  // Not twice: it is being sent by then, and what the server takes meanwhile would go again.
  const queue = queueRead
    ? Promise.resolve()
    : readQueue().then(() => {
        queueRead = true;
        showUnderNewer();
      });
  const read = queue.then(() => {
    void showThroughNewer();
    return restoreTaken();
  });
  reading = read;
  read.then(
    () => {
      if (reading === read) reading = null;
    },
    (error: unknown) => {
      if (reading === read) unread = true;
      console.error('The outbox could not be read.', error);
    },
  );
  return read;
}

/**
 * Shows what the server has taken, before anyone can edit the rows from before that. So it waits
 * for the device however long that takes to give its rows. If the server answers and the device
 * does not, the page has them from there. With neither, the page opens without rows to edit, and
 * shows these if the device answers after all.
 */
function restoreTaken() {
  const restoring = takenWrites.restore(showThroughNewer);
  return database ? database.whileAnswering(restoring) : restoring;
}

// Also when this tab takes the outbox over from another. The package sends new writes while it
// still reads the older ones then, and after it has failed to. The page opens all the same when
// it cannot be read: the rows still show, and `olderWritesRead` holds the writes back.
// biome-ignore lint/complexity/useLiteralKeys: private, and the only way to learn of both.
executor['loadAndReplayTransactions'] = () => {
  queueRead = false;
  return readOutbox().catch(() => {});
};
keepTrying(executor, finished);

/**
 * Settles once the older writes are read, so that a new one goes after them. A reading that
 * failed is tried once more, by the first of the writes that waited for it. While they cannot be
 * read a write is refused, and reported, rather than sent ahead of them.
 */
function olderWritesRead(read: Promise<void>) {
  return read.catch(() => (reading === read ? readOutbox() : reading));
}

/** What the outbox has yet to send, in order. */
const queuedWrites = (): OfflineTransaction[] =>
  // biome-ignore lint/complexity/useLiteralKeys: private, and the only way to them.
  executor['scheduler'].getAllPendingTransactions();

type State = PendingMutation['collection']['_state'];
const isActive = ({ state }: Transaction) => state === 'pending' || state === 'persisting';

/**
 * Has the older writes show where the server gets them: after what this tab sent straight away and
 * before what it queues behind them. The package restores them as if they were made now, and the
 * newest write to a row is the one that shows.
 */
function showUnderNewer() {
  // biome-ignore lint/complexity/useLiteralKeys: private, and the only way to them.
  const older: Map<string, Transaction> = executor['restorationTransactions'];
  let sentAt = 0;
  for (const { _state: state } of Object.values(writableCollections))
    for (const transaction of state.transactions.values())
      if (sentDirectly.has(transaction.id) && isActive(transaction))
        sentAt = Math.max(sentAt, transaction.createdAt.getTime());
  const touched = new Set<State>();
  for (const restored of older.values()) {
    const states = new Set(restored.mutations.map(({ collection }) => collection._state));
    // Out and in again, since they are sorted as they go in. Those of one time keep the order they
    // were restored in.
    for (const state of states) state.transactions.delete(restored.id);
    restored.createdAt = new Date(sentAt);
    for (const state of states) {
      state.transactions.set(restored.id, restored);
      touched.add(state);
    }
    // A write that fails takes all that are pending on its rows with it. This one is still queued.
    const rollback = restored.rollback.bind(restored);
    restored.rollback = (config) => (config?.isSecondaryRollback ? restored : rollback(config));
  }
  for (const state of touched) state.recomputeOptimisticState(true);
}

const isSame = (a: object, b: object) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Has a write to one field of a row leave what the older writes did to it showing. A write shows,
 * and is stored with, the whole row as it was when it was made, which may be before this page had
 * read those, or have the values of one that has failed since. `changes`, and the fields that are
 * sent with them, stay as they are, so nothing of an older write is sent with a newer one.
 */
function showThroughNewer() {
  const corrected = new Set<string>();
  for (const { _state: state } of Object.values(writableCollections)) {
    /** By row, the fields that the writes so far have set, and whether they leave it deleted. */
    const older = new Map<string, { fields: object; deleted: boolean }>();
    let changed = false;
    // In the order the server gets them, and what it has taken before all the others.
    for (const transaction of state.transactions.values()) {
      if (!isActive(transaction)) continue;
      for (const mutation of transaction.mutations) {
        // The others are not all here.
        if (mutation.collection._state !== state) continue;
        const { globalKey, type } = mutation;
        const before = older.get(globalKey);
        const failed = undone.has(mutation);
        const wasShown = mutation.optimistic;
        if (failed) mutation.optimistic = false;
        if (type === 'insert') {
          if (!failed) older.set(globalKey, { fields: mutation.modified, deleted: false });
          // There is no row to edit then.
          else if (!before && !streamedRow(mutation.collection, mutation.key)) {
            // The first of the user's settings makes their row, and so does any after it.
            const isSettings = mutation.collection.id === userSettingsCollection.id;
            older.set(globalKey, {
              fields: isSettings ? DEFAULT_USER_SETTINGS : {},
              deleted: !isSettings,
            });
          }
        } else if (type === 'delete') {
          older.set(globalKey, { fields: before?.fields ?? {}, deleted: !failed });
        } else {
          let set: object = appliedChanges(mutation);
          if (before) {
            const original = { ...mutation.original, ...before.fields };
            const modified = { ...mutation.modified, ...before.fields, ...set };
            if (!isSame(original, mutation.original) || !isSame(modified, mutation.modified)) {
              Object.assign(mutation, { original, modified });
              corrected.add(transaction.id);
              changed = true;
            }
            // An edit does not bring a deleted row back.
            if (!failed) mutation.optimistic = !before.deleted;
          }
          // The writes after one that failed get back what it replaced: what an older one set, or
          // what the server has now, which another device may have changed since.
          if (failed) {
            const row = new Map(
              Object.entries({
                ...mutation.original,
                ...streamedRow(mutation.collection, mutation.key),
                ...before?.fields,
              }),
            );
            set = Object.fromEntries(Object.keys(set).map((field) => [field, row.get(field)]));
          }
          older.set(globalKey, {
            fields: { ...before?.fields, ...set },
            deleted: before?.deleted ?? false,
          });
        }
        if (mutation.optimistic !== wasShown) changed = true;
      }
    }
    if (changed) state.recomputeOptimisticState(true);
  }
  return storeAgain(corrected);
}

/**
 * Stores queued writes with the rows they have now. Not one that the server has taken, which is
 * about to leave the outbox and would be sent again. One of this page that is still on its way to
 * the outbox is stored again once it is there.
 */
async function storeAgain(ids: ReadonlySet<string>) {
  if (ids.size === 0 || isSigningOut()) return;
  const queued = queuedWrites();
  for (const id of ids) if (!queued.some((each) => each.id === id)) correctedUnstored.add(id);
  await finished.store(ids);
}

/** Takes changes that failed for good off the screen and out of the writes made after them. */
function undo(mutations: readonly PendingMutation[]) {
  for (const mutation of mutations) undone.add(mutation);
  return showThroughNewer();
}

function soleLeader() {
  return {
    requestLeadership: async () => true,
    releaseLeadership: () => {},
    isLeader: () => true,
    onLeadershipChange: () => () => {},
  };
}

const updateConnection = () => updateSyncStatus({ offline: !onlineDetector.isConnected() });
updateConnection();
window.addEventListener('offline', updateConnection);
// When the connection returns, and when the app comes back.
onlineDetector.onConnection(() => {
  updateConnection();
  if (onlineDetector.isConnected()) tryAgainSoon();
});
// Also when the server is back, which says nothing about the connection: the device is offline until
// a change or a table gets through, and a table that does must not hurry one that keeps failing.
onlineDetector.subscribe(() => {
  if (unread) readOutbox().catch(() => {});
});

await executor.waitForInit();
// A tab without the outbox shows them too, before anyone can edit the rows from before them.
if (!executor.isOfflineEnabled)
  await restoreTaken().catch((error: unknown) =>
    console.error('The outbox could not be read.', error),
  );

/**
 * Queue times order the outbox, so they only go up: two writes in one millisecond, or a clock
 * set back between them, must not swap.
 */
function nextQueueTime() {
  lastQueued = Math.max(Date.now(), lastQueued + 1);
  return new Date(lastQueued);
}

/**
 * The outbox's transaction in the tab that keeps it, or that can have it since no tab does now;
 * a direct one in the others.
 */
function createWrite(metadata: WriteMetadata) {
  if (!executor.isOfflineEnabled && !leader?.isVacant())
    return executor.createOfflineTransaction({
      mutationFnName: 'push',
      autoCommit: false,
      metadata,
    });
  return new OfflineTransactionAPI(
    { mutationFnName: 'push', autoCommit: false, metadata },
    pushWrites,
    async (queued) => {
      // What the last tab left goes first. Sent after this write, it would undo it.
      if (!executor.isOfflineEnabled) await leader?.takeOver();
      if (!executor.isOfflineEnabled) {
        // Another tab had the outbox first.
        await pushWrites({ transaction: queued });
        executor.resolveTransaction(queued.id, undefined);
        return;
      }
      try {
        if (reading) await olderWritesRead(reading);
        const timed = { ...queued, createdAt: nextQueueTime() };
        correctedUnstored.delete(queued.id);
        // At once, and once more by the executor, which only gets to it after the change is on
        // screen: a page killed right then would lose what its user saw.
        // biome-ignore lint/complexity/useLiteralKeys: private.
        void executor['outbox']?.add(timed).catch(() => {});
        // biome-ignore lint/complexity/useLiteralKeys: private, and the only way to set the time.
        await executor['persistTransaction'](timed);
      } catch (error) {
        await undo(queued.mutations);
        // It must not be sent by the next page.
        await finished.finish(queued.id);
        throw error;
      }
      if (correctedUnstored.delete(queued.id)) await storeAgain(new Set([queued.id]));
      if (outbox.durable) noteStored(queued.id);
    },
    executor,
  );
}

/** Why this device could not keep a write that the server did not refuse. */
function unsentReason(id: string, error: unknown) {
  // Not whether another tab has the outbox now: this one may have taken it over since.
  if (!sentDirectly.has(id)) return 'It could not be stored on this device.';
  return error instanceof BlockedError
    ? 'Something between this device and your server refused it.'
    : 'Bounce is open in another tab, and only that tab can save changes offline.';
}

interface WriteMetadata {
  deleteTagBranch?: string;
  /** An Android notification's Snooze, and the ring it put off (`sendNotificationSnooze`). */
  notificationSnooze?: { ringAt: string };
}

/**
 * How far the logs had been read that the write's rows are in. None for a collection without the
 * device's rows: the phone or another device may have made the same row, and those have it already.
 */
function placesOf({ mutations }: Transaction) {
  const places: Record<string, LogPosition> = {};
  for (const { collection } of mutations) {
    const { shownTo } = shapeLogs.of(collection.id);
    if (shownTo) places[collection.id] = shownTo;
  }
  return places;
}

/**
 * Applies the changes `mutate` makes to the collections optimistically and queues them for
 * the server. The returned transaction's `isPersisted.promise` settles once the server has
 * them, which offline can be much later.
 */
export function write(mutate: () => void, metadata: WriteMetadata = {}): Transaction {
  if (mayNotSave()) {
    const reason = 'This account is signing out. Changes cannot be saved.';
    reportUnsaved(reason);
    throw new Error(reason);
  }
  // The outbox stores it only after this, with what is in it by then.
  const kept: WriteMetadata & { places?: Record<string, LogPosition> } = { ...metadata };
  const offline = createWrite(kept);
  const transaction = offline.mutate(mutate);
  kept.places = placesOf(transaction);
  addPendingWrite(transaction.id);
  unstoredWrites.set(transaction.id, outbox.isDeleted());
  const settle = () => {
    noteStored(transaction.id);
    settlePendingWrite(transaction.id);
  };
  offline.commit().then(settle, (error: unknown) => {
    if (!(error instanceof NonRetriableError)) lostWrites.add(transaction.id);
    settle();
    // `pushWrites` reports the changes the server refused. Anything else failed on the
    // device: in a tab without the outbox, a write that could not be sent straight away.
    if (!(error instanceof NonRetriableError)) reportUnsaved(unsentReason(transaction.id, error));
  });
  return transaction;
}

// A sign-out counts what waits once each tab has stored what it was saving. An outbox in memory is
// this page's alone, and only this page can count it.
if (user)
  void tellWhenHeld(user.id, async () => {
    if (!outbox.durable || unstoredWrites.size === 0) return;
    await new Promise<void>((resolve) => {
      onAllStored = resolve;
    });
  }).catch(() => {});

window.addEventListener('beforeunload', (event) => {
  // What its user agreed to lose needs no question.
  if (!isSigningOut() && ![...unstoredWrites.values()].every(isGivenUp)) event.preventDefault();
});

async function clearOutbox(goesOn: GoesOn) {
  unstoredWrites.clear();
  finished.forget();
  // Another tab may have deleted it already.
  await executor.clearOutbox().catch(() => {});
  executor.dispose();
  if (await goesOn()) await outbox.destroy();
}

if (user) {
  registerLocalData(user.id, async (goesOn) => {
    // Both are tried: what cannot be deleted must not keep the rest.
    const results = await Promise.allSettled([clearOutbox(goesOn), database?.destroy(goesOn)]);
    const failed = results.find((result) => result.status === 'rejected');
    if (failed) throw failed.reason;
  });
}

/**
 * Whether a write is past being lost with the page: in the device's outbox, or taken by the
 * server, or refused by it. A write made by this page and not yet stored is not.
 */
export function isWriteStored(id: string) {
  return !unstoredWrites.has(id);
}

/** Whether a write failed on this device and was rolled back unsent: nothing has it. */
export function isWriteLost(id: string) {
  return lostWrites.has(id);
}

/** A reload must wait for in-flight writes to reach durable storage or the server. */
export async function waitForPendingWritesStored(): Promise<void> {
  const deadline = Date.now() + 10_000;
  const unstored = () => getPendingWriteIds().filter((id) => !restoredWrites.has(id));
  const { signedOut, incompatibility } = getSyncStatus();
  if (!outbox.durable && (signedOut || incompatibility) && unstored().length) {
    // Nothing can store them, and sending them waits for what this page is left for.
    if (
      !window.confirm(
        'This browser keeps no changes for later. Those not saved yet will be lost. Continue?',
      )
    )
      throw new StayError('Some changes are only on this page.');
    unstoredWrites.clear();
    return;
  }
  while (unstored().length) {
    const queued = new Set(outbox.durable ? (await executor.peekOutbox()).map(({ id }) => id) : []);
    if (unstored().every((id) => queued.has(id))) return;
    if (Date.now() >= deadline) {
      throw new Error('Changes are still being saved. Wait a moment and try reloading again.');
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

/** The signed-in user's home, or undefined until it has synced to this device. */
export function useHome() {
  const { data, isLoading } = useLiveQuery((q) => q.from({ home: homesCollection }));
  return { home: data?.[0], isLoading };
}

const noTrackers: Tracker[] = [];

/** The home's trackers by name, deleted ones too. */
export function useTrackers() {
  const { data = noTrackers, isLoading } = useLiveQuery((q) =>
    q.from({ tracker: trackersCollection }),
  );
  const trackers = useMemo(
    () => [...data].sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1)),
    [data],
  );
  return { trackers, isLoading };
}

const noCompletions: Completion[] = [];

/** The completions of each tracker, in no order (`orderCompletions`). */
export function useCompletions() {
  const { data = noCompletions, isLoading } = useLiveQuery((q) =>
    q.from({ completion: completionsCollection }),
  );
  const byTracker = useMemo(() => {
    const groups = new Map<string, Completion[]>();
    for (const row of data) {
      const group = groups.get(row.trackerId);
      if (group) group.push(row);
      else groups.set(row.trackerId, [row]);
    }
    return groups;
  }, [data]);
  return { byTracker, isLoading };
}
