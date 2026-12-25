import { createServer } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { createMiddleware } from 'hono/factory';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchShape, openInTurn, shapeRoutes } from './shapes';

vi.mock('../lib/requireUser', () => ({
  requireUser: createMiddleware(async (c, next) => {
    c.set('user', { id: 'user' });
    await next();
  }),
}));

describe('openInTurn', () => {
  const { signal } = new AbortController();
  afterEach(() => vi.useRealTimers());

  it('runs calls with the same key one at a time, in order, past a failure', async () => {
    const events: string[] = [];
    const open = (name: string, fails = false) =>
      openInTurn('user/tags', signal, async () => {
        events.push(`${name} starts`);
        await Promise.resolve();
        events.push(`${name} ends`);
        if (fails) throw new Error(name);
        return name;
      });
    const results = await Promise.allSettled([open('a'), open('b', true), open('c')]);
    expect(results.map(({ status }) => status)).toEqual(['fulfilled', 'rejected', 'fulfilled']);
    expect(events).toEqual(['a starts', 'a ends', 'b starts', 'b ends', 'c starts', 'c ends']);
  });

  it('does not hold one key back for another', async () => {
    let release = () => {};
    const held = openInTurn(
      'user/tags',
      signal,
      () => new Promise<void>((resolve) => (release = resolve)),
    );
    expect(await openInTurn('user/homes', signal, async () => 'open')).toBe('open');
    release();
    await held;
  });

  it('goes ahead of a call that hangs, and leaves out those nobody waits for', async () => {
    vi.useFakeTimers();
    const started: string[] = [];
    const open = (name: string, { signal }: AbortController) =>
      openInTurn('user/tags', signal, () => {
        started.push(name);
        return name === 'first' ? new Promise<string>(() => {}) : Promise.resolve(name);
      });
    void open('first', new AbortController());
    const closed = new AbortController();
    const abandoned = [open('second', closed), open('third', closed)].map((call) =>
      expect(call).rejects.toMatchObject({ name: 'AbortError' }),
    );
    const last = open('last', new AbortController());
    closed.abort();
    await vi.advanceTimersByTimeAsync(4000);
    expect(started).toEqual(['first']);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await last).toBe('last');
    await Promise.all(abandoned);
    expect(started).toEqual(['first', 'last']);
  });
});

describe('a client that goes away', () => {
  afterEach(() => vi.unstubAllGlobals());

  /** Electric, which answers once it is let go of. */
  function electric() {
    const asked = vi.fn(
      (_: URL, init?: RequestInit) =>
        new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
        }),
    );
    vi.stubGlobal('fetch', asked);
    return asked;
  }

  it.each(['offset=5_0&handle=h', 'offset=5_0&handle=h&live=true'])(
    'takes its request to Electric with it: %s',
    async (query) => {
      const asked = electric();
      const client = new AbortController();
      const answer = shapeRoutes.request(`/tags?${query}`, { signal: client.signal });
      await vi.waitFor(() => expect(asked).toHaveBeenCalledOnce());
      client.abort();
      expect((await answer).status).toBe(499);
    },
  );

  it('leaves Electric to build the shape it asked for', async () => {
    const asked = electric();
    const client = new AbortController();
    void shapeRoutes.request('/homes?offset=-1', { signal: client.signal });
    await vi.waitFor(() => expect(asked).toHaveBeenCalledOnce());
    expect(asked.mock.lastCall?.[1]?.signal).toBeUndefined();
  });

  it('is told apart from an Electric that cannot be reached', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')));
    expect((await shapeRoutes.request('/tags?offset=5_0&handle=h')).status).toBe(500);
  });
});

// A server set up wrong must not look like the end of the user's session.
it.each([401, 403])('does not pass on that Electric refused the server with %i', async (status) => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('Unauthorized', { status })));
  const answer = await shapeRoutes.request('/tags?offset=5_0&handle=h');
  expect(answer.status).toBe(502);
  expect(answer.headers.get('cache-control')).toBe('no-store');
  expect(log).toHaveBeenCalledWith(expect.stringContaining('ELECTRIC_SECRET'));
  vi.unstubAllGlobals();
  log.mockRestore();
});

describe('fetchShape', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const url = new URL('http://electric:3000/v1/shape?table=tags&offset=-1');
  const { signal } = new AbortController();
  const failed = (code: string, nested = false) => {
    const socket = Object.assign(new Error(`read ${code}`), { code });
    return new TypeError('fetch failed', {
      cause: nested ? new Error('other side closed', { cause: socket }) : socket,
    });
  };
  function fetches() {
    const fetcher = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetcher);
    return fetcher;
  }

  it.each([
    ['ECONNRESET', false],
    ['UND_ERR_SOCKET', false],
    ['EPIPE', false],
    ['ECONNRESET', true],
  ])('reads again after %s (nested: %s)', async (code, nested) => {
    const answer = new Response('[]');
    const fetcher = fetches()
      .mockRejectedValueOnce(failed(code, nested))
      .mockResolvedValueOnce(answer);
    expect(await fetchShape(url, signal, { signal })).toBe(answer);
    expect(fetcher.mock.calls).toEqual([
      [url, { signal }],
      [url, { signal }],
    ]);
  });

  it('reads again only once', async () => {
    const second = failed('ECONNRESET');
    const fetcher = fetches()
      .mockRejectedValueOnce(failed('ECONNRESET'))
      .mockRejectedValueOnce(second);
    await expect(fetchShape(url, signal)).rejects.toBe(second);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['a refused connection', failed('ECONNREFUSED')],
    ['an abort', new DOMException('This operation was aborted', 'AbortError')],
    ['an error with no cause', new TypeError('fetch failed')],
  ])('does not read again after %s', async (_, error) => {
    const fetcher = fetches().mockRejectedValue(error);
    await expect(fetchShape(url, signal)).rejects.toBe(error);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('does not read again once Electric has been at it for a while', async () => {
    vi.useFakeTimers();
    const error = failed('UND_ERR_SOCKET');
    const fetcher = fetches().mockImplementation(
      () => new Promise((_, reject) => setTimeout(() => reject(error), 1000)),
    );
    const read = expect(fetchShape(url, signal)).rejects.toBe(error);
    await vi.advanceTimersByTimeAsync(1000);
    await read;
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("passes on Electric's own error without reading again", async () => {
    const answer = new Response('{}', { status: 500 });
    const fetcher = fetches().mockResolvedValue(answer);
    expect(await fetchShape(url, signal)).toBe(answer);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each(['offset=-1', 'offset=5_0&handle=h'])(
    'does not read again for a client that is gone: %s',
    async (query) => {
      const client = new AbortController();
      const fetcher = fetches().mockImplementation(async () => {
        client.abort();
        throw failed('ECONNRESET');
      });
      const answer = await shapeRoutes.request(`/tags?${query}`, { signal: client.signal });
      expect(answer.status).toBe(499);
      expect(fetcher).toHaveBeenCalledTimes(1);
    },
  );

  it('reads again before the next in turn', async () => {
    const events: string[] = [];
    fetches().mockImplementation(async () => {
      events.push('read');
      if (events.length === 1) throw failed('ECONNRESET');
      return new Response('[]');
    });
    await Promise.all([
      openInTurn('user/tags', signal, () => fetchShape(url, signal)),
      openInTurn('user/tags', signal, async () => events.push('next')),
    ]);
    expect(events).toEqual(['read', 'read', 'next']);
  });
});

describe('an idle connection Electric has just closed', () => {
  afterEach(() => vi.unstubAllGlobals());

  /** Electric, which closes each connection as a second read reaches it. */
  async function closingElectric() {
    const used = new Set<Socket>();
    let closed = 0;
    const server = createServer(({ socket }, response) => {
      if (used.has(socket)) {
        closed++;
        socket.resetAndDestroy();
        return;
      }
      used.add(socket);
      response.end('[]');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const real = fetch;
    vi.stubGlobal('fetch', (url: URL, init?: RequestInit) =>
      real(new URL(url.pathname + url.search, `http://127.0.0.1:${port}`), init),
    );
    return {
      closed: () => closed,
      stop: () => {
        server.closeAllConnections();
        server.close();
      },
    };
  }

  it.each(['offset=-1', 'offset=5_0&handle=h'])('does not fail the read: %s', async (query) => {
    const electric = await closingElectric();
    try {
      const read = async () => {
        const answer = await shapeRoutes.request(`/tags?${query}`);
        return { status: answer.status, body: await answer.text() };
      };
      expect(await read()).toEqual({ status: 200, body: '[]' });
      // Until undici has put the connection back in its pool.
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(await read()).toEqual({ status: 200, body: '[]' });
      expect(electric.closed()).toBe(1);
    } finally {
      electric.stop();
    }
  });
});
