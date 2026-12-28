import { API_PROTOCOL_HEADER, API_PROTOCOL_VERSION } from '@bounce/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./serverUrl', () => ({ getServerUrl: () => 'https://bounce.example' }));
const auth = vi.hoisted(() => ({ token: 'token' }));
vi.mock('./auth', () => ({ getAuthToken: () => auth.token }));

const SHAPE = 'https://bounce.example/api/shapes/tags';
const mark = { [API_PROTOCOL_HEADER]: String(API_PROTOCOL_VERSION) };
const range = { min: API_PROTOCOL_VERSION, max: API_PROTOCOL_VERSION };

/** What answers each kind of request. */
let checked: () => Response | Promise<Response>;
let session: () => Response | Promise<Response>;
let data: (path: string) => Response | Promise<Response>;
const fetcher = vi.fn(async (input: string | URL | Request, _init?: RequestInit) => {
  const { pathname } = new URL(input instanceof Request ? input.url : input);
  if (pathname === '/api/compatibility') return checked();
  if (pathname === '/api/auth/get-session') return session();
  return data(pathname);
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
    const response = await data('/api/admin/backups/upload');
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
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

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

describe('once the server holds the request of a table that was refused, as while nothing changes', () => {
  const held = () => new Promise<Response>(() => {});
  const lost = () => Promise.reject(new TypeError('Failed to fetch'));
  const OTHER = 'https://bounce.example/api/shapes/homes';

  /** Two tables, the first of which a proxy has refused. */
  async function refused() {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const { compatibleShapeFetch, getSyncStatus } = await app();
    const { areTablesTurnedAway } = await import('./compatibility');
    const stop = new AbortController();
    const ask = (url = SHAPE) => {
      const answer = compatibleShapeFetch(url, { signal: stop.signal });
      answer.catch(() => {});
      return answer;
    };
    await expect(ask()).rejects.toBeInstanceOf(TypeError);
    expect(getSyncStatus().offline).toBe(true);
    expect(areTablesTurnedAway()).toBe(true);
    return { ask, stop, getSyncStatus, areTablesTurnedAway };
  }

  it('is no longer offline', async () => {
    const { ask, getSyncStatus, areTablesTurnedAway } = await refused();
    data = held;
    void ask();
    await vi.advanceTimersByTimeAsync(1900);
    expect(getSyncStatus().offline).toBe(true);
    await vi.advanceTimersByTimeAsync(200);
    expect(getSyncStatus().offline).toBe(false);
    expect(areTablesTurnedAway()).toBe(false);
  });

  it('stays offline until the last table that was refused is let through', async () => {
    const { ask, getSyncStatus, areTablesTurnedAway } = await refused();
    await expect(ask(OTHER)).rejects.toBeInstanceOf(TypeError);
    data = (path) => (path.endsWith('/tags') ? held() : proxys());
    void ask();
    await vi.advanceTimersByTimeAsync(3000);
    await expect(ask(OTHER)).rejects.toBeInstanceOf(TypeError);
    await vi.advanceTimersByTimeAsync(3000);
    expect(getSyncStatus().offline).toBe(true);
    expect(areTablesTurnedAway()).toBe(true);
    data = held;
    void ask(OTHER);
    await vi.advanceTimersByTimeAsync(2100);
    expect(getSyncStatus().offline).toBe(false);
    expect(areTablesTurnedAway()).toBe(false);
  });

  it('leaves it to a change that waits to say that the app is online', async () => {
    const { ask, getSyncStatus } = await refused();
    const { addPendingWrite } = await import('./syncStatus');
    const { onServerBack } = await import('./compatibility');
    const back = vi.fn();
    onServerBack(back);
    addPendingWrite('queued');
    data = held;
    void ask();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(getSyncStatus().offline).toBe(true);
    // Nor is this a return, which would have the outbox send that change.
    expect(back).not.toHaveBeenCalled();
  });

  it('stays offline without a connection', async () => {
    const { ask, getSyncStatus } = await refused();
    data = held;
    void ask();
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(getSyncStatus().offline).toBe(true);
  });

  it('stays offline while the server is slow to say whether the session stands', async () => {
    const { ask, stop, getSyncStatus, areTablesTurnedAway } = await refused();
    session = held;
    const again = ask();
    await vi.advanceTimersByTimeAsync(9000);
    expect(getSyncStatus().offline).toBe(true);
    expect(areTablesTurnedAway()).toBe(true);
    stop.abort(new Error('Called off'));
    await expect(again).rejects.toThrow('Called off');
  });

  it('counts a table that is let through while the server is asked about the session for another', async () => {
    const { ask, getSyncStatus, areTablesTurnedAway } = await refused();
    data = (path) => (path.endsWith('/tags') ? held() : proxys());
    void ask();
    await vi.advanceTimersByTimeAsync(1900);
    let answerSession = () => {};
    session = () =>
      new Promise((resolve) => {
        answerSession = () => resolve(standing());
      });
    const other = ask(OTHER);
    await vi.advanceTimersByTimeAsync(200);
    answerSession();
    await expect(other).rejects.toBeInstanceOf(TypeError);
    expect(getSyncStatus().offline).toBe(true);
    data = held;
    void ask(OTHER);
    await vi.advanceTimersByTimeAsync(2100);
    expect(getSyncStatus().offline).toBe(false);
    expect(areTablesTurnedAway()).toBe(false);
  });

  it('stays offline until an answer when a table failed for another reason', async () => {
    const { ask, getSyncStatus, areTablesTurnedAway } = await refused();
    data = lost;
    await expect(ask(OTHER)).rejects.toBeInstanceOf(TypeError);
    data = held;
    void ask();
    void ask(OTHER);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(getSyncStatus().offline).toBe(true);
    expect(areTablesTurnedAway()).toBe(false);
  });

  it('stays offline until an answer when the same table failed for another reason since', async () => {
    const { ask, getSyncStatus, areTablesTurnedAway } = await refused();
    data = lost;
    await expect(ask()).rejects.toBeInstanceOf(TypeError);
    expect(areTablesTurnedAway()).toBe(false);
    data = held;
    void ask();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(getSyncStatus().offline).toBe(true);
  });

  it('does not count the time that the check before the request takes', async () => {
    const { ask, getSyncStatus } = await refused();
    let answerCheck = () => {};
    checked = () =>
      new Promise((resolve) => {
        answerCheck = () => resolve(Response.json(range, { headers: mark }));
      });
    data = held;
    void ask();
    await vi.advanceTimersByTimeAsync(9000);
    expect(getSyncStatus().offline).toBe(true);
    answerCheck();
    await vi.advanceTimersByTimeAsync(1900);
    expect(getSyncStatus().offline).toBe(true);
    await vi.advanceTimersByTimeAsync(200);
    expect(getSyncStatus().offline).toBe(false);
  });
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

describe('asking whether the server gives a table’s rows, for a page whose device is silent', () => {
  const rows = () => new Response('[]', { headers: { ...mark, 'electric-handle': '1' } });
  const lost = () => Promise.reject(new TypeError('Failed to fetch'));

  async function silentPage() {
    const { compatibleShapeFetch, getSyncStatus } = await app();
    const { onServerBack, serverGivesRows } = await import('./compatibility');
    const back = vi.fn();
    onServerBack(back);
    return {
      back,
      getSyncStatus,
      ask: () => serverGivesRows('tags'),
      sync: () => compatibleShapeFetch(SHAPE),
    };
  }

  it('asks for that table as this account, and leaves the rows unread', async () => {
    const answer = rows();
    data = () => answer;
    const { ask, back, getSyncStatus } = await silentPage();
    expect(await ask()).toBe(true);
    const [[input, init] = []] = requestsTo('/api/shapes/tags?offset=-1');
    expect(input).toBe(`${SHAPE}?offset=-1`);
    expect(init).toMatchObject({ credentials: 'omit', cache: 'no-store' });
    const headers = new Headers(init?.headers);
    expect(headers.get('Authorization')).toBe('Bearer token');
    expect(headers.get(API_PROTOCOL_HEADER)).toBe(String(API_PROTOCOL_VERSION));
    // Called off: nobody read it, and nothing more of it is to come.
    expect(answer.bodyUsed).toBe(true);
    expect(await answer.body?.getReader().read()).toEqual({ done: true, value: undefined });
    expect(getSyncStatus().offline).toBe(false);
    expect(back).not.toHaveBeenCalled();
  });

  it('leaves it to the table’s own request to end “Offline” and to tell of a return', async () => {
    data = lost;
    const { ask, sync, back, getSyncStatus } = await silentPage();
    await expect(sync()).rejects.toBeInstanceOf(TypeError);
    data = rows;
    expect(await ask()).toBe(true);
    expect(getSyncStatus().offline).toBe(true);
    expect(back).not.toHaveBeenCalled();
    await sync();
    expect(getSyncStatus().offline).toBe(false);
    expect(back).toHaveBeenCalledOnce();
  });

  it('says “Offline” over a proxy’s refusal until the table itself gets through', async () => {
    const { ask, sync, back, getSyncStatus } = await silentPage();
    expect(await ask()).toBe(false);
    expect(getSyncStatus()).toMatchObject({ offline: true, signedOut: false });
    data = rows;
    expect(await ask()).toBe(true);
    expect(getSyncStatus().offline).toBe(true);
    expect(back).not.toHaveBeenCalled();
    // A change that the proxy refused too is waiting for this.
    await sync();
    expect(getSyncStatus().offline).toBe(false);
    expect(back).toHaveBeenCalledOnce();
  });

  it('has “Offline” end once the server holds the table’s request, as after any refusal', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const { ask, sync, back, getSyncStatus } = await silentPage();
    await ask();
    data = () => new Promise(() => {});
    void sync();
    await vi.advanceTimersByTimeAsync(1900);
    expect(getSyncStatus().offline).toBe(true);
    await vi.advanceTimersByTimeAsync(200);
    expect(getSyncStatus().offline).toBe(false);
    expect(back).not.toHaveBeenCalled();
  });

  it('notes no refusal once the table was asked for, whose held request would look like a return', async () => {
    let answerTable = () => {};
    data = () =>
      new Promise((resolve) => {
        answerTable = () => resolve(rows());
      });
    const { ask, sync, back, getSyncStatus } = await silentPage();
    const held = sync();
    await vi.waitFor(() => expect(asked('/api/shapes/tags')).toBe(1));
    data = proxys;
    expect(await ask()).toBe(false);
    expect(getSyncStatus().offline).toBe(false);
    answerTable();
    await held;
    expect(back).not.toHaveBeenCalled();
  });

  const answers = (status: number) => () =>
    new Response('[]', { status, headers: { ...mark, 'electric-handle': '1' } });
  it.each([
    { what: 'nothing', answer: lost, offline: true, away: true },
    {
      what: 'a sign-in page',
      answer: () => new Response('<html></html>'),
      offline: true,
      away: true,
    },
    {
      what: 'a proxy’s 403',
      answer: () => new Response(null, { status: 403 }),
      offline: true,
      away: true,
    },
    { what: 'a 500', answer: answers(500), offline: false, away: true },
    { what: 'a 503', answer: answers(503), offline: false, away: true },
    { what: 'a 409', answer: answers(409), offline: false, away: false },
    { what: 'a 429', answer: answers(429), offline: false, away: false },
  ])('takes $what for a no, and notes it as the table’s own request does', async (each) => {
    data = each.answer;
    const { ask, sync, back, getSyncStatus } = await silentPage();
    expect(await ask()).toBe(false);
    expect(getSyncStatus()).toMatchObject({ offline: each.offline, signedOut: false });
    const noted = getSyncStatus().offline;
    // Forgets what the question noted, and has the table find out by itself.
    vi.resetModules();
    const other = await silentPage();
    await other.sync().catch(() => {});
    expect(other.getSyncStatus().offline).toBe(noted);
    data = rows;
    for (const page of [{ sync, back, getSyncStatus }, other]) {
      await page.sync();
      expect(page.getSyncStatus().offline).toBe(false);
      expect(page.back).toHaveBeenCalledTimes(each.away ? 1 : 0);
    }
  });

  it('takes a server that is too slow for a no, and not for one that is away', async () => {
    const stop = new AbortController();
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(stop.signal);
    data = () => {
      stop.abort(new DOMException('Timed out', 'TimeoutError'));
      return Promise.reject(stop.signal.reason);
    };
    const { ask, sync, back, getSyncStatus } = await silentPage();
    expect(await ask()).toBe(false);
    expect(getSyncStatus().offline).toBe(false);
    data = rows;
    await sync();
    expect(back).not.toHaveBeenCalled();
  });

  it('asks for no table without a server, with sync paused or signed out', async () => {
    data = rows;
    const { ask } = await silentPage();
    const { updateSyncStatus } = await import('./syncStatus');
    checked = lost;
    expect(await ask()).toBe(false);
    checked = () => Response.json({ min: 90, max: 90 }, { headers: mark });
    expect(await ask()).toBe(false);
    checked = () => Response.json(range, { headers: mark });
    updateSyncStatus({ signedOut: true });
    expect(await ask()).toBe(false);
    expect(asked('/api/shapes/tags?offset=-1')).toBe(0);
  });

  it('notices by the server’s own 401 that the session has ended', async () => {
    data = servers;
    const { ask, getSyncStatus } = await silentPage();
    expect(await ask()).toBe(false);
    expect(getSyncStatus()).toMatchObject({ offline: false, signedOut: true });
  });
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
