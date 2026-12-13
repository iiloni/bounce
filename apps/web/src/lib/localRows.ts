import { Capacitor } from '@capacitor/core';
import { useSyncExternalStore } from 'react';

/** The part of a synced collection's options this needs. */
type Synced = {
  sync: {
    sync: (params: {
      collection: { id: string };
      commit: (...args: never[]) => true | Promise<void>;
    }) => unknown;
  };
};

const tracked = Capacitor.getPlatform() === 'android';
const loading = new Set<string>();
const listeners = new Set<() => void>();

/**
 * Follows a collection until it has shown the rows this device keeps, for the Android launch
 * screen. Its options' `sync` publishes them in its first commit, also when there are none; the
 * collection's own ready state also waits for Electric to catch up.
 */
export function trackLocalRows<T extends { id?: string }>(options: T): T {
  if (!tracked || !options.id) return options;
  const { id } = options;
  loading.add(id);
  const { sync } = options as unknown as Synced;
  const shown = () => {
    if (!loading.delete(id)) return;
    for (const listener of listeners) listener();
  };
  const follow: Synced['sync']['sync'] = (params) =>
    sync.sync({
      ...params,
      commit: (...args) => {
        const committed = params.commit(...args);
        if (committed === true) shown();
        else void committed.then(shown, () => {});
        return committed;
      },
    });
  return { ...options, sync: { ...sync, sync: follow } };
}

/** Calls back as each collection comes to show this device's rows. */
export function onLocalRowsShown(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Whether these collections show this device's rows. Always, where nothing waits for them. */
export const localRowsShown = (...collections: string[]) =>
  !collections.some((id) => loading.has(id));

export function useLocalRowsReady(...collections: string[]) {
  return useSyncExternalStore(onLocalRowsShown, () => localRowsShown(...collections));
}
