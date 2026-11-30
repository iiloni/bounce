import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('./serverUrl', () => ({ getServerUrl: () => 'https://bounce.example' }));
const auth = vi.hoisted(() => ({ token: 'token' as string | null }));
vi.mock('./auth', () => ({ getAuthToken: () => auth.token }));
const compatibleFetch = vi.hoisted(() => vi.fn());
vi.mock('./compatibility', () => ({ compatibleFetch }));

import { ApiError, api } from './api';

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
const failure = (sent: Promise<unknown>) =>
  sent.then(
    () => {
      throw new Error('Expected the write to fail');
    },
    (error: unknown) => error,
  );

beforeEach(() => {
  auth.token = 'token';
  compatibleFetch.mockReset();
});
afterEach(() => vi.useRealTimers());

it('sends a write as this page’s account alone and returns its transaction', async () => {
  compatibleFetch.mockResolvedValueOnce(json({ txid: 7 }));
  expect(await api.updateCategory('id', { name: 'Kitchen' })).toEqual({ txid: 7 });
  expect(compatibleFetch).toHaveBeenCalledExactlyOnceWith(
    'https://bounce.example/api/categories/id',
    expect.objectContaining({
      method: 'PATCH',
      credentials: 'omit',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token' },
      body: '{"name":"Kitchen"}',
      signal: expect.any(AbortSignal),
    }),
  );
});

it.each([
  ['Bounce itself', { error: 'Category not found' }, 404, true],
  ['its validation', { error: { issues: [] } }, 400, true],
  ['a proxy without the route', 'Not Found', 404, false],
  ['a sign-in page in front of it', '<html>Sign in</html>', 403, false],
  ['something that answers JSON', { message: 'Forbidden' }, 403, false],
  ['something that answers a JSON list', [], 403, false],
])('tells a refusal by %s apart', async (_, body, status, refused) => {
  const response = typeof body === 'string' ? new Response(body, { status }) : json(body, status);
  compatibleFetch.mockResolvedValueOnce(response);
  const error = await failure(api.deleteCategory('id'));
  expect(error).toBeInstanceOf(ApiError);
  expect(error).toMatchObject({ status, refused });
});

it.each([
  ['an HTML page', () => new Response('<html>Sign in</html>')],
  ['another shape', () => json({ ok: true })],
  ['nothing', () => new Response(null)],
])('takes a 200 that is no word on the write for a failure to retry: %s', async (_, answer) => {
  compatibleFetch.mockResolvedValueOnce(answer());
  const error = await failure(api.deleteCategory('id'));
  expect(error).not.toBeInstanceOf(ApiError);
  expect(error).toHaveProperty('name', 'Error');
});

it('marks a 401 for a token replaced while the write was under way', async () => {
  compatibleFetch.mockImplementationOnce(async () => {
    auth.token = 'new';
    return json({ error: 'Unauthorized' }, 401);
  });
  expect(await failure(api.deleteCategory('id'))).toMatchObject({ staleToken: true });
  compatibleFetch.mockResolvedValueOnce(json({ error: 'Unauthorized' }, 401));
  expect(await failure(api.deleteCategory('id'))).toMatchObject({ staleToken: false });
});

it('gives up on a connection that hangs, so the writes behind it are not held up', async () => {
  const timeout = vi.spyOn(AbortSignal, 'timeout');
  compatibleFetch.mockResolvedValueOnce(json({ txid: 7 }));
  await api.deleteCategory('id');
  expect(timeout).toHaveBeenCalledWith(30_000);
});
