import type { CompatibilityIssue } from '@bounce/shared';
import { createStore } from './store';

export type SyncStatus = {
  /** Writes made on this device that the server does not have yet. */
  pending: number;
  /** The device has no connection, or the server did not answer the last write or shape request. */
  offline: boolean;
  /** The server turned the saved token down, so writes wait for the user to sign in again. */
  signedOut: boolean;
  /** Sync waits for an app or server update; local data and queued writes stay intact. */
  incompatibility: CompatibilityIssue | null;
  /**
   * Another tab keeps this user's outbox, so writes from this one are not queued and need a
   * connection.
   */
  sharedTab: boolean;
  /**
   * The change that something in front of the server refuses, though the server never saw it. It
   * stays first in the queue and is tried again, and the ones after it wait.
   */
  blocked: BlockedChange | null;
};

export type BlockedChange = {
  /** Its write in the outbox. */
  id: string;
  /** What it is a change to, such as `Tracker “Bed sheets”`. */
  label: string;
};

/** The changes that go with a blocked one if it is discarded, since the server refuses them without. */
export type Needing = {
  /** Which they are, to tell whether there are more by the time it is discarded. */
  ids: readonly string[];
  /** What they are, as the end of a sentence. Empty when nothing goes with it. */
  text: string;
};

const status = createStore<SyncStatus>({
  pending: 0,
  offline: false,
  signedOut: false,
  incompatibility: null,
  sharedTab: false,
  blocked: null,
});

export const getSyncStatus = status.get;
export const useSyncStatus = status.use;
export const subscribeToSyncStatus = status.subscribe;

export function updateSyncStatus(changes: Partial<SyncStatus>) {
  const current = status.get();
  const next = { ...current, ...changes };
  if ((Object.keys(next) as (keyof SyncStatus)[]).some((key) => next[key] !== current[key])) {
    status.set(next);
  }
}

const pendingIds = new Set<string>();
// Remembered so a write that settles before it is counted is never counted.
const settledIds = new Set<string>();

export function getPendingWriteIds() {
  return [...pendingIds];
}

/** Counts the write with this transaction id as pending until `settlePendingWrite`. */
export function addPendingWrite(id: string) {
  if (settledIds.has(id) || pendingIds.has(id)) return;
  pendingIds.add(id);
  updateSyncStatus({ pending: pendingIds.size });
}

export function settlePendingWrite(id: string) {
  settledIds.add(id);
  if (pendingIds.delete(id)) updateSyncStatus({ pending: pendingIds.size });
}

/**
 * Whether a page should hold off showing its rows, or that it has none, while collections
 * load. Collections only finish loading once they reach the server, so a page stops waiting
 * as soon as the device's copy has something to show, or when there is no connection.
 */
export function useAwaitingSync(isLoading: boolean, shown: number) {
  const { offline, signedOut, incompatibility } = useSyncStatus();
  return isLoading && shown === 0 && !offline && !signedOut && !incompatibility;
}
