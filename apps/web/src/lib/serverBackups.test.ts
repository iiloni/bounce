import { type BackupOverview, DEFAULT_BACKUP_SCHEDULE } from '@bounce/shared';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { compatibleFetch } from './compatibility';
import { useServerBackups } from './serverBackups';

vi.mock('./compatibility', async (actual) => ({
  ...(await actual<typeof import('./compatibility')>()),
  compatibleFetch: vi.fn(),
}));

const overview: BackupOverview = {
  backups: [],
  destination: { freeBytes: 1, sameDiskAsData: true, persistent: true },
  schedule: DEFAULT_BACKUP_SCHEDULE,
  running: null,
  lastBackup: null,
  lastRestore: null,
};
const restoring = () => Response.json({ error: 'Restoring' }, { status: 503 });
const next = () => act(() => vi.advanceTimersByTimeAsync(1500));

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(compatibleFetch).mockReset();
});
afterEach(() => vi.useRealTimers());

it('follows a restore to its end, also when the connection drops on the way', async () => {
  const onAccessDenied = vi.fn();
  vi.mocked(compatibleFetch)
    .mockResolvedValueOnce(restoring())
    .mockRejectedValueOnce(new TypeError('Failed to fetch'))
    .mockResolvedValueOnce(restoring())
    .mockResolvedValueOnce(Response.json(overview));
  const { result } = renderHook(() => useServerBackups(onAccessDenied));
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(result.current.state.status).toBe('restoring');
  await next();
  expect(result.current.state.status).toBe('restoring');
  await next();
  await next();
  expect(result.current.state).toEqual({ status: 'ready', overview });
});

it.each([
  [
    'answers with an error of its own',
    1,
    () => Response.json({ error: 'Broken' }, { status: 500 }),
  ],
  ['stays away for a minute', 41, () => new Response('Bad Gateway', { status: 502 })],
])('stops waiting for a restore when the server %s', async (_, polls, answer) => {
  const onAccessDenied = vi.fn();
  vi.mocked(compatibleFetch)
    .mockResolvedValueOnce(restoring())
    .mockImplementation(async () => answer());
  const { result } = renderHook(() => useServerBackups(onAccessDenied));
  await act(() => vi.advanceTimersByTimeAsync(0));
  for (let poll = 1; poll < polls; poll += 1) await next();
  expect(result.current.state.status).toBe('restoring');
  await next();
  expect(result.current.state.status).toBe('unavailable');
});

it('says that a server is unreachable when it was not restoring', async () => {
  vi.mocked(compatibleFetch).mockRejectedValueOnce(new TypeError('Failed to fetch'));
  const onAccessDenied = vi.fn();
  const { result } = renderHook(() => useServerBackups(onAccessDenied));
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(result.current.state.status).toBe('unavailable');
});
