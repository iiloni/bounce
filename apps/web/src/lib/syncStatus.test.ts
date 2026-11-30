import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  addPendingWrite,
  getSyncStatus,
  settlePendingWrite,
  updateSyncStatus,
  useAwaitingSync,
} from './syncStatus';

describe('pending writes', () => {
  it('counts each write until it settles', () => {
    addPendingWrite('a');
    addPendingWrite('b');
    addPendingWrite('a');
    expect(getSyncStatus().pending).toBe(2);
    settlePendingWrite('a');
    expect(getSyncStatus().pending).toBe(1);
    settlePendingWrite('b');
    expect(getSyncStatus().pending).toBe(0);
  });

  it('never counts a write that settled before it was added', () => {
    settlePendingWrite('early');
    addPendingWrite('early');
    expect(getSyncStatus().pending).toBe(0);
  });
});

describe('updateSyncStatus', () => {
  it('keeps the same snapshot when nothing changes', () => {
    const before = getSyncStatus();
    updateSyncStatus({ offline: before.offline });
    expect(getSyncStatus()).toBe(before);
    updateSyncStatus({ offline: !before.offline });
    expect(getSyncStatus()).not.toBe(before);
    updateSyncStatus({ offline: before.offline });
  });
});

describe('useAwaitingSync', () => {
  it.each(['offline', 'signedOut', 'incompatibility'] as const)(
    'stops waiting for a first sync that cannot come: %s',
    (reason) => {
      const { result } = renderHook(() => useAwaitingSync(true, 0));
      expect(result.current).toBe(true);
      const blocked = {
        offline: true,
        signedOut: true,
        incompatibility: 'client-too-old',
      } as const;
      act(() => updateSyncStatus({ [reason]: blocked[reason] }));
      expect(result.current).toBe(false);
      act(() => updateSyncStatus({ offline: false, signedOut: false, incompatibility: null }));
    },
  );

  it('waits only while there is nothing on the device to show', () => {
    expect(renderHook(() => useAwaitingSync(true, 1)).result.current).toBe(false);
    expect(renderHook(() => useAwaitingSync(false, 0)).result.current).toBe(false);
  });
});
