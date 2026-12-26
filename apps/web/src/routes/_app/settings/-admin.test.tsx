import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Route } from './admin';

vi.mock('@tanstack/react-router', async (actual) => ({
  ...(await actual<typeof import('@tanstack/react-router')>()),
  Outlet: () => <p>The Backups page</p>,
  Navigate: () => <p>Another page</p>,
}));

let server: 'up' | 'restoring' | 'gone';
const fetched = vi.fn(async (_input: unknown) => {
  if (server === 'gone') throw new TypeError('Failed to fetch');
  if (server === 'restoring')
    return Response.json({ error: 'Bounce is restoring a backup.' }, { status: 503 });
  return Response.json({
    session: { id: 's', userId: 'u', token: 't', expiresAt: '2099-01-01T00:00:00.000Z' },
    user: { id: 'u', name: 'Ada', email: 'ada@example.com', role: 'admin' },
  });
});

beforeEach(() => {
  // React's `act` waits with the others.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.stubGlobal('fetch', fetched);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

it('opens an admin page that was asked for during a restore once that is done', async () => {
  server = 'restoring';
  const AdminSettings = Route.options.component!;
  // The router splits it into a file of its own.
  await AdminSettings.preload?.();
  render(<AdminSettings />);
  await pass(100);
  expect(screen.getByRole('status')).toHaveTextContent('Connect to the server');
  await pass(10_000);
  expect(screen.getByRole('status')).toBeInTheDocument();

  // A connection that drops meanwhile does not end the wait.
  server = 'gone';
  await pass(10_000);
  expect(screen.getByRole('status')).toBeInTheDocument();

  server = 'up';
  await pass(5_000);
  expect(screen.getByText('The Backups page')).toBeInTheDocument();
  // It has its answer, and stops asking.
  const asked = fetched.mock.calls.length;
  await pass(60_000);
  expect(fetched).toHaveBeenCalledTimes(asked);
});
