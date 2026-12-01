import { createMiddleware } from 'hono/factory';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openInTurn, shapeRoutes } from './shapes';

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
      openInTurn('user/categories', signal, async () => {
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
      'user/categories',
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
      openInTurn('user/categories', signal, () => {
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
      const answer = shapeRoutes.request(`/categories?${query}`, { signal: client.signal });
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
    expect((await shapeRoutes.request('/categories?offset=5_0&handle=h')).status).toBe(500);
  });
});
