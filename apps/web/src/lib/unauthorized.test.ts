import { API_PROTOCOL_HEADER, API_PROTOCOL_VERSION } from '@bounce/shared';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('./serverUrl', () => ({ getServerUrl: () => 'https://bounce.example' }));
const auth = vi.hoisted(() => ({ token: 'token' }));
vi.mock('./auth', () => ({ getAuthToken: () => auth.token }));

const SHAPE = 'https://bounce.example/api/shapes/tags';
const mark = { [API_PROTOCOL_HEADER]: String(API_PROTOCOL_VERSION) };
const range = { min: API_PROTOCOL_VERSION, max: API_PROTOCOL_VERSION };

/** What answers each kind of request. */
let checked: () => Response;
let session: () => Response | Promise<Response>;
let data: () => Response;
const fetcher = vi.fn(async (input: string | URL | Request, _init?: RequestInit) => {
  const { pathname } = new URL(input instanceof Request ? input.url : input);
  if (pathname === '/api/compatibility') return checked();
  if (pathname === '/api/auth/get-session') return session();
  return data();
});
const requestsTo = (path: string) =>
  fetcher.mock.calls.filter(([input]) => String(input).endsWith(path));
const asked = (path: string) => requestsTo(path).length;

/** The same answer for a backup's upload, which does not go through `fetch`. */
class FakeUpload {
  status = 0;
  responseText = '';
  headers = new Headers();
  upload = {};
  onload = () => {};
  open() {}
  setRequestHeader() {}
  getResponseHeader(name: string) {
    return this.headers.get(name);
  }
  async send() {
    const response = data();
    this.status = response.status;
    this.responseText = await response.text();
    this.headers = response.headers;
    this.onload();
  }
}

const proxys = () => new Response('<html><h1>401</h1></html>', { status: 401 });
const servers = () => Response.json({ error: 'Unauthorized' }, { status: 401, headers: mark });
const oldServers = () => Response.json({ error: 'Unauthorized' }, { status: 401 });
const standing = () => Response.json({ user: { id: 'ann' }, session: {} }, { headers: mark });
const ended = () => Response.json(null, { headers: mark });

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  auth.token = 'token';
  fetcher.mockClear();
  vi.stubGlobal('fetch', fetcher);
  vi.stubGlobal('XMLHttpRequest', FakeUpload);
  checked = () => Response.json(range, { headers: mark });
  session = standing;
  data = proxys;
});
afterEach(() => vi.unstubAllGlobals());

async function app() {
  const { api, ApiError } = await import('./api');
  const { adminApi } = await import('./admin');
  const { serverBackups } = await import('./serverBackups');
  const { checkCompatibility, compatibleShapeFetch } = await import('./compatibility');
  const { getSyncStatus } = await import('./syncStatus');
  const headers = { Authorization: 'Bearer token' };
  const requests = {
    'a synced table': () => {
      const stop = new AbortController();
      // One that waits for a sign-in does not settle by itself.
      setTimeout(() => stop.abort(new Error('Waits for a sign-in')), 200);
      return compatibleShapeFetch(SHAPE, { headers, signal: stop.signal });
    },
    'a change': () => api.updateTag('1', { name: 'Kitchen' }),
    'version discovery': async () => {
      await checkCompatibility();
      return api.versionInfo();
    },
    'a backup that is uploaded': () => serverBackups.upload(new Blob(['a']), () => {}),
    'an admin page': () => adminApi.invites(),
  };
  const fails = (kind: keyof typeof requests): Promise<unknown> =>
    requests[kind]().then(
      () => expect.unreachable(),
      (error: unknown) => error,
    );
  return { api, fails, ApiError, compatibleShapeFetch, getSyncStatus };
}

const kinds = [
  'a synced table',
  'a change',
  'version discovery',
  'a backup that is uploaded',
  'an admin page',
] as const;

it.each(kinds)('takes a proxy’s 401 to %s for a server out of reach', async (kind) => {
  const { fails, getSyncStatus } = await app();
  const error = await fails(kind);
  // As `fetch` fails without a connection, which every caller tries again or says so.
  if (kind === 'an admin page') expect(error).toMatchObject({ status: 0, accessDenied: false });
  else expect(error).toBeInstanceOf(TypeError);
  expect(getSyncStatus().signedOut).toBe(false);
});

it.each(kinds)('ends the session at once over the server’s own 401 to %s', async (kind) => {
  data = servers;
  const { fails, getSyncStatus } = await app();
  await fails(kind);
  expect(getSyncStatus().signedOut).toBe(true);
  expect(asked('/get-session')).toBe(0);
});

it.each(kinds)('ends the session at once over an older server’s 401 to %s', async (kind) => {
  checked = () => Response.json(range);
  data = oldServers;
  const { fails, getSyncStatus } = await app();
  await fails(kind);
  expect(getSyncStatus().signedOut).toBe(true);
  expect(asked('/get-session')).toBe(0);
});

it.each(kinds)('finds an ended session behind a proxy’s own 401 page to %s', async (kind) => {
  session = ended;
  const { fails, getSyncStatus } = await app();
  await fails(kind);
  expect(getSyncStatus().signedOut).toBe(true);
});

it('asks as this account alone, never as whichever the browser’s cookie is for', async () => {
  const { fails } = await app();
  await fails('a change');
  const [[, init] = []] = requestsTo('/get-session');
  expect(init).toMatchObject({ credentials: 'omit', cache: 'no-store' });
  expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer token');
});

it('asks before the first check too, which version discovery does not wait for', async () => {
  checked = proxys;
  const { api, getSyncStatus } = await app();
  await expect(api.versionInfo()).rejects.toBeInstanceOf(TypeError);
  expect(getSyncStatus().signedOut).toBe(false);
  // Nor does it take an older server for a proxy.
  data = oldServers;
  session = () => Response.json(null);
  await expect(api.versionInfo()).rejects.toMatchObject({ status: 401 });
  expect(getSyncStatus().signedOut).toBe(true);
});

it('stays offline while a proxy refuses the tables but lets the check through', async () => {
  const { fails, compatibleShapeFetch, getSyncStatus } = await app();
  await fails('a synced table');
  expect(getSyncStatus().offline).toBe(true);
  // The next try asks the check first, which works.
  await fails('a synced table');
  expect(getSyncStatus().offline).toBe(true);
  data = () => new Response('[]', { headers: { ...mark, 'electric-handle': '1' } });
  expect((await compatibleShapeFetch(SHAPE)).status).toBe(200);
  expect(getSyncStatus()).toMatchObject({ offline: false, signedOut: false });
});

it('tells the outbox once when a table that a proxy refused gets through', async () => {
  const { fails, compatibleShapeFetch } = await app();
  const { onServerBack } = await import('./compatibility');
  const back = vi.fn();
  onServerBack(back);
  await fails('a synced table');
  await fails('a synced table');
  expect(back).not.toHaveBeenCalled();
  data = () => new Response('[]', { headers: { ...mark, 'electric-handle': '1' } });
  await compatibleShapeFetch(SHAPE);
  await compatibleShapeFetch(SHAPE);
  expect(back).toHaveBeenCalledOnce();
});

it.each([
  ['the proxy too', proxys],
  ['a sign-in page', () => new Response('<html></html>')],
  ['nothing', () => Promise.reject(new TypeError('Failed to fetch'))],
  ['a server without its database', () => Response.json(null, { status: 500, headers: mark })],
])('keeps the session when asking about it is answered by %s', async (_name, answer) => {
  session = answer;
  const { fails, getSyncStatus } = await app();
  expect(await fails('a change')).toBeInstanceOf(TypeError);
  expect(getSyncStatus().signedOut).toBe(false);
});

it('asks once for all requests that a proxy refuses together, and each time anew', async () => {
  const { fails } = await app();
  await Promise.all([fails('a change'), fails('a synced table'), fails('an admin page')]);
  expect(asked('/get-session')).toBe(1);
  await fails('a change');
  expect(asked('/get-session')).toBe(2);
});

it('does not keep a request waiting for the answer once that is called off', async () => {
  session = () => new Promise(() => {});
  const { compatibleShapeFetch, getSyncStatus } = await app();
  const stop = new AbortController();
  const table = compatibleShapeFetch(SHAPE, { signal: stop.signal });
  await vi.waitFor(() => expect(asked('/get-session')).toBe(1));
  stop.abort(new Error('Called off'));
  await expect(table).rejects.toThrow('Called off');
  expect(getSyncStatus()).toMatchObject({ offline: false, signedOut: false });
});

it('checks whether the server is there before it sends more', async () => {
  const { fails } = await app();
  await fails('a change');
  checked = proxys;
  await fails('a change');
  expect(asked('/api/tags/1')).toBe(1);
});

it('believes a server that was put back to an older version since the last check', async () => {
  const { fails, getSyncStatus } = await app();
  data = oldServers;
  await fails('a change');
  expect(getSyncStatus().signedOut).toBe(false);
  checked = () => Response.json(range);
  await fails('a change');
  expect(getSyncStatus().signedOut).toBe(true);
});

it('leaves the session alone when its token was replaced while the server was asked', async () => {
  session = () => {
    auth.token = 'new';
    return ended();
  };
  const { fails, ApiError, getSyncStatus } = await app();
  const error = await fails('a change');
  expect(error).toBeInstanceOf(ApiError);
  expect(error).toMatchObject({ status: 401 });
  expect(getSyncStatus().signedOut).toBe(false);
});
