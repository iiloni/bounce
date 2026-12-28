import { API_PROTOCOL_HEADER } from '@bounce/shared';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('./serverUrl', () => ({ getServerUrl: () => 'https://bounce.example' }));
const auth = vi.hoisted(() => ({ token: 'token' as string | null }));
vi.mock('./auth', () => ({ getAuthToken: () => auth.token }));
const compatibleFetch = vi.hoisted(() => vi.fn());
/** What the outbox's changes go through, and nothing else. */
const sendChange = vi.hoisted(() => vi.fn());
const observeSignedOut = vi.hoisted(() => vi.fn());
const mayBeOwnAnswer = vi.hoisted(() => vi.fn());
vi.mock('./compatibility', () => ({
  compatibleFetch,
  mayBeOwnAnswer,
  observeSignedOut,
  sendChange,
}));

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
  sendChange.mockReset();
  observeSignedOut.mockReset();
  mayBeOwnAnswer.mockReset().mockReturnValue(true);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('finds the server’s version without the protocol header, and hears a 401 as an ended session', async () => {
  const fetcher = vi.fn(async () => json({ version: '1.2.0', channel: 'stable' }));
  vi.stubGlobal('fetch', fetcher);
  expect(await api.versionInfo()).toEqual({ version: '1.2.0', channel: 'stable' });
  expect(fetcher).toHaveBeenCalledWith(
    'https://bounce.example/api/updates',
    expect.objectContaining({ credentials: 'omit', headers: { Authorization: 'Bearer token' } }),
  );
  expect(compatibleFetch).not.toHaveBeenCalled();

  fetcher.mockResolvedValueOnce(json({ error: 'Unauthorized' }, 401));
  await expect(api.versionInfo()).rejects.toMatchObject({ status: 401 });
  const [answer, headers] = observeSignedOut.mock.lastCall ?? [];
  expect(answer.status).toBe(401);
  expect(headers.get('Authorization')).toBe('Bearer token');

  observeSignedOut.mockRejectedValueOnce(new TypeError('A proxy’s'));
  fetcher.mockResolvedValueOnce(json('<html>Sign in</html>', 401));
  await expect(api.versionInfo()).rejects.toThrow('A proxy’s');
});

it('sends a write as this page’s account alone and returns its transaction', async () => {
  sendChange.mockResolvedValueOnce(json({ txid: 7 }));
  expect(await api.updateTag('id', { name: 'Kitchen' })).toEqual({ txid: 7 });
  expect(sendChange).toHaveBeenCalledExactlyOnceWith(
    'https://bounce.example/api/tags/id',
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
  ['Bounce itself', { error: 'Tag not found' }, 404, true],
  ['its validation', { error: { issues: [] } }, 400, true],
  ['a proxy without the route', 'Not Found', 404, false],
  ['a sign-in page in front of it', '<html>Sign in</html>', 403, false],
  ['something that answers JSON', { message: 'Forbidden' }, 403, false],
  ['something that answers a JSON list', [], 403, false],
  ['something that only says there was an error', { error: true }, 400, false],
])('tells a refusal by %s apart', async (_, body, status, refused) => {
  const response = typeof body === 'string' ? new Response(body, { status }) : json(body, status);
  sendChange.mockResolvedValueOnce(response);
  const error = await failure(api.deleteTag('id'));
  expect(error).toBeInstanceOf(ApiError);
  expect(error).toMatchObject({ status, refused });
});

it('takes no refusal from an answer that lacks the server’s mark, whatever it says', async () => {
  const answer = json({ error: 'Request blocked' }, 403);
  mayBeOwnAnswer.mockReturnValue(false);
  sendChange.mockResolvedValueOnce(answer);
  expect(await failure(api.deleteTag('id'))).toMatchObject({ status: 403, refused: false });
  expect(mayBeOwnAnswer).toHaveBeenCalledExactlyOnceWith(answer);
});

it.each([
  ['a refusal', { error: 'Tag not found' }, 404, true],
  ['another error', 'Not Found', 404, false],
  ['a 200 that is no word on the write', { ok: true }, 200, false],
])('tells that the server gave the answer by its mark: %s', async (_, body, status, refused) => {
  for (const isMarked of [true, false]) {
    const answer = json(body, status);
    if (isMarked) answer.headers.set(API_PROTOCOL_HEADER, '4');
    sendChange.mockResolvedValueOnce(answer);
    expect(await failure(api.deleteTag('id'))).toMatchObject({ status, refused, isMarked });
  }
});

it.each([{ ok: true }, [], null])(
  'takes a 200 with words of its own for one from something in front of the server: %j',
  async (answer) => {
    sendChange.mockResolvedValueOnce(json(answer));
    const error = await failure(api.deleteTag('id'));
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 200, refused: false });
  },
);

it.each([
  ['an HTML page', () => new Response('<html>Sign in</html>')],
  ['nothing', () => new Response(null)],
])('takes a 200 that is no word on the write for a failure to retry: %s', async (_, answer) => {
  sendChange.mockResolvedValueOnce(answer());
  const error = await failure(api.deleteTag('id'));
  expect(error).not.toBeInstanceOf(ApiError);
  expect(error).not.toHaveProperty('name', 'ZodError');
});

it('gives up on a connection that hangs, so the writes behind it are not held up', async () => {
  const timeout = vi.spyOn(AbortSignal, 'timeout');
  sendChange.mockResolvedValueOnce(json({ txid: 7 }));
  await api.deleteTag('id');
  expect(timeout).toHaveBeenCalledWith(30_000);
});

it('asks about push as the account it names, which need not be this page’s', async () => {
  compatibleFetch.mockResolvedValueOnce(json({ ok: true }));
  await api.deletePushSubscription('https://fcm.googleapis.com/fcm/send/abc', 'other-token');
  expect(compatibleFetch).toHaveBeenCalledExactlyOnceWith(
    'https://bounce.example/api/push/subscriptions',
    expect.objectContaining({
      method: 'DELETE',
      credentials: 'omit',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer other-token' },
      body: '{"endpoint":"https://fcm.googleapis.com/fcm/send/abc"}',
    }),
  );
  compatibleFetch.mockResolvedValueOnce(json({ sent: 1 }));
  expect(await api.testPush('https://fcm.googleapis.com/fcm/send/abc')).toEqual({ sent: 1 });
  expect(compatibleFetch.mock.calls[1]?.[1]?.headers).toMatchObject({
    Authorization: 'Bearer token',
  });
});

it('shows the server’s reason when push is refused', async () => {
  compatibleFetch.mockResolvedValueOnce(json({ error: 'Unknown push service.' }, 400));
  const error = await failure(api.pushKey());
  expect(error).toBeInstanceOf(ApiError);
  expect(error).toMatchObject({ status: 400, message: 'Unknown push service.', refused: true });
  compatibleFetch.mockResolvedValueOnce(new Response('<html>Bad gateway</html>', { status: 502 }));
  expect(await failure(api.pushKey())).toMatchObject({
    message: 'The server answered 502.',
    refused: false,
  });
});
