import type { CompatibilityIssue } from '@bounce/shared';
import { createStore } from './store';

export type SyncStatus = {
  /** The server turned the saved token down, so the user has to sign in again. */
  signedOut: boolean;
  /** Requests wait for an app or server update. */
  incompatibility: CompatibilityIssue | null;
};

const status = createStore<SyncStatus>({ signedOut: false, incompatibility: null });

export const getSyncStatus = status.get;
export const useSyncStatus = status.use;

export function updateSyncStatus(changes: Partial<SyncStatus>) {
  const current = status.get();
  const next = { ...current, ...changes };
  if (next.signedOut !== current.signedOut || next.incompatibility !== current.incompatibility) {
    status.set(next);
  }
}
