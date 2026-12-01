import { act, renderHook } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ platform: 'android' }));
vi.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: () => mocks.platform } }));

async function load(platform: string) {
  mocks.platform = platform;
  vi.resetModules();
  return import('./localRows');
}

/** What persistence does: begin, write the device's rows, commit, then follow the server. */
function collection(id: string, committed: true | Promise<void> = true) {
  return {
    id,
    sync: {
      rowUpdateMode: 'full',
      sync: (params: { collection: { id: string }; commit: () => true | Promise<void> }) =>
        params.commit(),
    },
    start(options: { sync: { sync: (params: never) => unknown } }) {
      options.sync.sync({ collection: { id }, commit: () => committed } as never);
    },
  };
}

beforeEach(() => vi.clearAllMocks());

it('is ready once each collection has published its rows, even when it has none', async () => {
  const { trackLocalRows, useLocalRowsReady } = await load('android');
  let finish = () => {};
  const homes = collection('homes');
  const categories = collection(
    'categories',
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  const trackedHomes = trackLocalRows(homes);
  const trackedCategories = trackLocalRows(categories);
  expect(trackedHomes.sync.rowUpdateMode).toBe('full');
  const { result } = renderHook(() => useLocalRowsReady('homes', 'categories'));
  expect(result.current).toBe(false);
  act(() => homes.start(trackedHomes));
  expect(result.current).toBe(false);
  act(() => categories.start(trackedCategories));
  expect(result.current).toBe(false);
  await act(async () => finish());
  expect(result.current).toBe(true);
});

it('waits for nothing in a browser, or without a database', async () => {
  const web = await load('web');
  const homes = collection('homes');
  expect(web.trackLocalRows(homes)).toBe(homes);
  expect(renderHook(() => web.useLocalRowsReady('homes')).result.current).toBe(true);
  const android = await load('android');
  expect(renderHook(() => android.useLocalRowsReady('homes')).result.current).toBe(true);
});
