import { API_PROTOCOL_HEADER, API_PROTOCOL_VERSION } from '@bounce/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./serverUrl', () => ({ getServerUrl: () => 'https://bounce.example' }));
const auth = vi.hoisted(() => ({ token: null as string | null }));
vi.mock('./auth', () => ({ getAuthToken: () => auth.token }));
const fetcher = vi.fn();
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
const compatible = { min: API_PROTOCOL_VERSION, max: API_PROTOCOL_VERSION };
const newer = { min: API_PROTOCOL_VERSION + 1, max: API_PROTOCOL_VERSION + 1 };
const home = 'https://bounce.example/api/home';
const shape = 'https://bounce.example/api/shapes/tags';
/** Electric's answer. */
const rows = (status = 200) =>
  new Response('[]', { status, headers: { 'electric-handle': 'handle' } });
beforeEach(() => {
  vi.resetModules();
  fetcher.mockReset();
  auth.token = null;
  vi.stubGlobal('fetch', fetcher);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('client compatibility transport', () => {
  it('hears of an ended session from version discovery, but not of an old token’s', async () => {
    auth.token = 'token';
    const { observeSignedOut } = await import('./compatibility');
    const { getSyncStatus, updateSyncStatus } = await import('./syncStatus');
    const refused = (headers: HeadersInit) =>
      observeSignedOut(
        new Response(null, { status: 401, headers: { [API_PROTOCOL_HEADER]: '1' } }),
        new Headers(headers),
      );
    updateSyncStatus({ signedOut: false });
    await refused({ Authorization: 'Bearer replaced' });
    expect(getSyncStatus().signedOut).toBe(false);
    // Sent before this sign-in, without a session, and answered after it.
    await refused({});
    expect(getSyncStatus().signedOut).toBe(false);
    await refused({ Authorization: 'Bearer token' });
    expect(getSyncStatus().signedOut).toBe(true);
  });

  it('coalesces bootstrap checks and declares its protocol without losing auth headers', async () => {
    fetcher.mockImplementation(async (url: string) =>
      json(url.endsWith('/compatibility') ? compatible : {}),
    );
    const { compatibleFetch } = await import('./compatibility');
    await Promise.all([
      compatibleFetch(home, { headers: { Authorization: 'Bearer token' } }),
      compatibleFetch('https://bounce.example/api/admin/users'),
    ]);
    expect(
      fetcher.mock.calls.filter(([url]) => String(url).endsWith('/compatibility')),
    ).toHaveLength(1);
    const headers = fetcher.mock.calls.find(([url]) => url === home)?.[1].headers as Headers;
    expect(headers.get(API_PROTOCOL_HEADER)).toBe(String(API_PROTOCOL_VERSION));
    expect(headers.get('Authorization')).toBe('Bearer token');
  });

  it('blocks a server that needs a newer app before sending data', async () => {
    fetcher.mockResolvedValueOnce(json(newer));
    const { compatibleFetch, CompatibilityError } = await import('./compatibility');
    await expect(compatibleFetch(home, { method: 'POST' })).rejects.toBeInstanceOf(
      CompatibilityError,
    );
    expect(fetcher).toHaveBeenCalledTimes(1);
    const { getSyncStatus } = await import('./syncStatus');
    expect(getSyncStatus().incompatibility).toBe('client-too-old');
  });

  it('takes a 404 for a proxy whose server is away: sends nothing, and asks again', async () => {
    fetcher
      .mockResolvedValueOnce(new Response('Not found', { status: 404 }))
      .mockImplementation(async (url: string) =>
        url.endsWith('/compatibility') ? json(compatible) : rows(),
      );
    const { compatibleFetch, CompatibilityError } = await import('./compatibility');
    const { getSyncStatus } = await import('./syncStatus');
    const refused = await compatibleFetch(home, { method: 'POST' }).catch((error) => error);
    expect(refused).toBeInstanceOf(Error);
    expect(refused).not.toBeInstanceOf(CompatibilityError);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(getSyncStatus().incompatibility).toBeNull();
    expect((await compatibleFetch(home, { method: 'POST' })).ok).toBe(true);
  });

  it('detects an upgrade that races a successful bootstrap check', async () => {
    fetcher
      .mockResolvedValueOnce(json(compatible))
      .mockResolvedValueOnce(
        json({ code: 'INCOMPATIBLE_PROTOCOL', error: 'Update', protocol: newer }, 426),
      );
    const { compatibleFetch, CompatibilityError } = await import('./compatibility');
    await expect(compatibleFetch(home)).rejects.toBeInstanceOf(CompatibilityError);
    const { getSyncStatus } = await import('./syncStatus');
    expect(getSyncStatus().incompatibility).toBe('client-too-old');
  });

  it('resumes once the server supports this client again', async () => {
    fetcher.mockResolvedValueOnce(json(newer));
    const { checkCompatibility, compatibleFetch } = await import('./compatibility');
    const { getSyncStatus } = await import('./syncStatus');
    await expect(compatibleFetch(home)).rejects.toThrow('Waiting for an app update');
    fetcher.mockResolvedValueOnce(json(compatible)).mockResolvedValueOnce(json({}));
    await checkCompatibility(true);
    expect(getSyncStatus().incompatibility).toBeNull();
    expect((await compatibleFetch(home)).status).toBe(200);
  });

  it('reports a refused session, but not one this device has since replaced', async () => {
    const { compatibleFetch } = await import('./compatibility');
    const { getSyncStatus } = await import('./syncStatus');
    auth.token = 'new';
    fetcher.mockResolvedValueOnce(json(compatible)).mockImplementation(async () => json({}, 401));
    await compatibleFetch(home, { headers: { Authorization: 'Bearer old' } });
    expect(getSyncStatus().signedOut).toBe(false);
    await compatibleFetch(home, { headers: { Authorization: 'Bearer new' } });
    expect(getSyncStatus().signedOut).toBe(true);
  });

  it.each(['storage', 'pageshow'])(
    'carries on once another tab has stored a new token (%s)',
    async (event) => {
      auth.token = 'old';
      fetcher.mockResolvedValueOnce(json(compatible)).mockResolvedValueOnce(json({}, 401));
      const { compatibleShapeFetch } = await import('./compatibility');
      const { getSyncStatus } = await import('./syncStatus');
      const pending = compatibleShapeFetch(shape, { headers: { Authorization: 'Bearer old' } });
      await vi.waitFor(() => expect(getSyncStatus().signedOut).toBe(true));
      // Something else changed, or the account was signed out.
      window.dispatchEvent(new Event(event));
      expect(getSyncStatus().signedOut).toBe(true);
      auth.token = null;
      window.dispatchEvent(new Event(event));
      expect(getSyncStatus().signedOut).toBe(true);
      auth.token = 'new';
      fetcher.mockResolvedValueOnce(rows());
      window.dispatchEvent(new Event(event));
      expect(getSyncStatus().signedOut).toBe(false);
      expect((await pending).status).toBe(200);
      const sent = fetcher.mock.calls.slice(1).map(([, init]) => init.headers.get('Authorization'));
      expect(sent).toEqual(['Bearer old', 'Bearer new']);
    },
  );

  it.each([
    ['a proxy’s 403', () => new Response('Forbidden', { status: 403 })],
    ['a route a server does not have', () => json({ error: 'Shape not found' }, 404)],
    ['a 400', () => json({}, 400)],
    ['a sign-in page', () => new Response('<html>Sign in</html>')],
    [
      'an answer cut off halfway',
      () => {
        const cut = rows();
        vi.spyOn(cut, 'text').mockRejectedValue(new TypeError('network error'));
        return cut;
      },
    ],
  ])('has Electric try again after %s, rather than end the stream', async (_, answer) => {
    const { FetchError } = await import('@electric-sql/client');
    fetcher.mockResolvedValueOnce(json(compatible)).mockResolvedValueOnce(answer());
    const { compatibleShapeFetch } = await import('./compatibility');
    const { getSyncStatus } = await import('./syncStatus');
    const error = await compatibleShapeFetch(shape).then(
      () => null,
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(Error);
    // Which it takes for final.
    expect(error).not.toBeInstanceOf(FetchError);
    // The server is not answering.
    expect(getSyncStatus().offline).toBe(true);
  });

  it('is offline while a shape gets no answer, until rows arrive again', async () => {
    fetcher
      .mockResolvedValueOnce(json(compatible))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(json(compatible))
      .mockResolvedValueOnce(rows());
    const { compatibleShapeFetch } = await import('./compatibility');
    const { getSyncStatus } = await import('./syncStatus');
    // With nothing pending, or with a write that waits for this stream before the rest are sent.
    await expect(compatibleShapeFetch(shape)).rejects.toThrow('Failed to fetch');
    expect(getSyncStatus().offline).toBe(true);
    await compatibleShapeFetch(shape);
    expect(getSyncStatus().offline).toBe(false);
  });

  it.each([
    ['gets no answer', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['is answered by a proxy', async () => new Response('Bad gateway', { status: 502 })],
  ])(
    'has the other streams try again before a held request is answered, once a server that %s is back',
    async (_, fail) => {
      vi.useFakeTimers();
      vi.spyOn(Math, 'random').mockReturnValue(1);
      try {
        let reachable = false;
        fetcher.mockImplementation((url: string) => {
          if (!reachable) return fail();
          // As the server holds a live request while there are no new rows.
          if (url.endsWith('/homes')) return new Promise(() => {});
          return Promise.resolve(url.endsWith('/compatibility') ? json(compatible) : rows());
        });
        const { compatibleShapeFetch } = await import('./compatibility');
        const { retryingShape } = await import('./shapeRetry');
        const tags = retryingShape(compatibleShapeFetch)(shape);
        // Tags are a second into a wait of eight.
        await vi.advanceTimersByTimeAsync(8000);
        void retryingShape(compatibleShapeFetch)('https://bounce.example/api/shapes/homes');
        await vi.advanceTimersByTimeAsync(10);
        reachable = true;
        await vi.advanceTimersByTimeAsync(1010);
        expect((await tags).status).toBe(200);
      } finally {
        vi.useRealTimers();
        vi.restoreAllMocks();
      }
    },
  );

  describe('says that the server is back', () => {
    const other = 'https://bounce.example/api/shapes/trackers';
    type Answer = () => Promise<Response>;
    const noAnswer: Answer = () => Promise.reject(new TypeError('Failed to fetch'));
    const serverError: Answer = async () => json({ error: 'No database' }, 500);

    /** What answers the check and each table's requests from now on, and who hears of a return. */
    async function listen() {
      const { compatibleShapeFetch, onServerBack } = await import('./compatibility');
      const answers = { check: async () => json(compatible), tags: async () => rows() } as Record<
        'check' | 'tags' | 'trackers',
        Answer
      >;
      answers.trackers = answers.tags;
      fetcher.mockImplementation((url: string) => {
        if (url.endsWith('/compatibility')) return answers.check();
        return url === other ? answers.trackers() : answers.tags();
      });
      const back = vi.fn();
      const stop = onServerBack(back);
      const ask = (url: string) => compatibleShapeFetch(url).catch(() => {});
      return { answers, back, stop, ask };
    }

    it('once it answers the check, though it holds the tables’ requests', async () => {
      const { answers, back, stop, ask } = await listen();
      await ask(shape);
      expect(back).not.toHaveBeenCalled();
      Object.assign(answers, { check: noAnswer, tags: noAnswer, trackers: noAnswer });
      for (let tries = 0; tries < 3; tries += 1) await Promise.all([ask(shape), ask(other)]);
      expect(back).not.toHaveBeenCalled();

      answers.check = async () => json(compatible);
      let answer = (_: Response) => {};
      answers.tags = () =>
        new Promise((resolve) => {
          answer = resolve;
        });
      const held = ask(shape);
      await vi.waitFor(() => expect(back).toHaveBeenCalledOnce());
      // Not again for each table that gets through after that.
      answer(rows());
      await held;
      answers.trackers = async () => rows();
      await ask(other);
      expect(back).toHaveBeenCalledOnce();

      stop();
      answers.check = noAnswer;
      answers.tags = noAnswer;
      await ask(shape);
      await ask(shape);
      answers.check = async () => json(compatible);
      await ask(shape);
      expect(back).toHaveBeenCalledOnce();
    });

    it.each([
      ['no answer', noAnswer],
      ['an error of the server', serverError],
      ['an answer of a proxy', async () => new Response('Bad gateway', { status: 502 })],
    ])('once a table gets through after %s, though the check worked', async (_, failure) => {
      const { answers, back, ask } = await listen();
      Object.assign(answers, { tags: failure, trackers: failure });
      for (let tries = 0; tries < 3; tries += 1) await Promise.all([ask(shape), ask(other)]);
      expect(back).not.toHaveBeenCalled();
      answers.tags = async () => rows();
      answers.trackers = async () => rows();
      await Promise.all([ask(shape), ask(other)]);
      await ask(shape);
      expect(back).toHaveBeenCalledOnce();
    });

    it('once its database is back, though it holds the tables’ live requests', async () => {
      vi.stubEnv('DEV', false);
      const { back } = await listen();
      const { shapeFetch } = await import('./shapeFetch');
      const live = `${shape}?cursor=7&handle=1&live=true&offset=0_1`;
      let isAway = true;
      const asked: string[] = [];
      fetcher.mockImplementation(async (input: string | URL, init?: RequestInit) => {
        const url = new URL(input);
        if (url.pathname.endsWith('/compatibility')) return json(compatible);
        // The browser's cache could say that a server is back which is away.
        expect(init?.cache).toBe('no-store');
        if (isAway) return json({ error: 'No database' }, 500);
        asked.push(url.search);
        return url.searchParams.has('live') ? new Promise<Response>(() => {}) : rows();
      });
      await shapeFetch(live);
      await shapeFetch(live);
      expect(back).not.toHaveBeenCalled();
      isAway = false;
      const answer = shapeFetch(live);
      await vi.waitFor(() => expect(back).toHaveBeenCalledOnce());
      // Electric's client takes no answer to a live request without it.
      expect((await answer).headers.get('electric-cursor')).toBe('7');
      // What follows is held again, or a table would ask without end.
      void shapeFetch(live);
      await vi.waitFor(() => expect(asked).toHaveLength(2));
      expect(asked).toEqual(['?cursor=7&handle=1&offset=0_1', new URL(live).search]);
      expect(back).toHaveBeenCalledOnce();
    });

    it('without asking over and over for a table whose live requests alone fail', async () => {
      vi.stubEnv('DEV', false);
      vi.useFakeTimers();
      vi.spyOn(Math, 'random').mockReturnValue(0.5);
      const { back } = await listen();
      (await import('./syncStatus')).addPendingWrite('queued');
      const { shapeFetch } = await import('./shapeFetch');
      const { retryingShape } = await import('./shapeRetry');
      const asked = { live: 0, now: 0 };
      fetcher.mockImplementation(async (input: string | URL) => {
        const url = new URL(input);
        if (url.pathname.endsWith('/compatibility')) return json(compatible);
        const isLive = url.searchParams.has('live');
        asked[isLive ? 'live' : 'now'] += 1;
        return isLive ? json({ error: 'Too many' }, 500) : rows();
      });
      const stopped = new AbortController();
      const table = retryingShape(shapeFetch);
      // As Electric's client does, which asks again after each answer.
      const stream = (async () => {
        for (;;) await table(`${shape}?live=true`, { signal: stopped.signal });
      })().catch(() => {});
      await vi.advanceTimersByTimeAsync(60_000);
      stopped.abort();
      await stream;
      expect(asked.now).toBe(2);
      expect(asked.live).toBeLessThan(25);
      expect(back).toHaveBeenCalledTimes(2);
    });

    it('once a proxy lets a table through, at its answer and not while it is only held', async () => {
      vi.stubEnv('DEV', false);
      vi.useFakeTimers();
      const { back } = await listen();
      const { shapeFetch } = await import('./shapeFetch');
      const { getSyncStatus } = await import('./syncStatus');
      const live = `${shape}?live=true`;
      const marked = { headers: { [API_PROTOCOL_HEADER]: String(API_PROTOCOL_VERSION) } };
      let isRefusing = true;
      let answerLive = () => {};
      fetcher.mockImplementation(async (input: string | URL) => {
        const url = new URL(input);
        if (url.pathname.endsWith('/compatibility'))
          return new Response(JSON.stringify(compatible), marked);
        // The session itself has not ended.
        if (url.pathname.endsWith('/get-session')) return json({ user: {} });
        if (isRefusing) return new Response('Sign in', { status: 401 });
        if (!url.searchParams.has('live')) return rows();
        return new Promise<Response>((resolve) => {
          answerLive = () => resolve(rows());
        });
      });
      const ask = () => shapeFetch(live).catch(() => {});
      await ask();
      expect(getSyncStatus().offline).toBe(true);
      isRefusing = false;
      // Answered at once, so it need not be held for two seconds to end "Offline".
      await ask();
      expect(getSyncStatus().offline).toBe(false);
      expect(back).toHaveBeenCalledOnce();

      // Refused again so soon, it is asked for with `live`, and held.
      isRefusing = true;
      await ask();
      expect(getSyncStatus().offline).toBe(true);
      isRefusing = false;
      const held = ask();
      await vi.advanceTimersByTimeAsync(1900);
      expect(getSyncStatus().offline).toBe(true);
      await vi.advanceTimersByTimeAsync(200);
      expect(getSyncStatus().offline).toBe(false);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(back).toHaveBeenCalledOnce();
      answerLive();
      await held;
      expect(back).toHaveBeenCalledTimes(2);
    });

    it('once 30 seconds are over when a table was back too soon and is held since', async () => {
      vi.useFakeTimers();
      const { answers, back, ask } = await listen();
      const works: Answer = async () => rows();
      (await import('./syncStatus')).addPendingWrite('queued');
      const comeBack = async () => {
        answers.tags = serverError;
        await ask(shape);
        answers.tags = works;
        await ask(shape);
      };
      await comeBack();
      await vi.advanceTimersByTimeAsync(8000);
      await comeBack();
      expect(back).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(21_000);
      expect(back).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(1000);
      expect(back).toHaveBeenCalledTimes(2);

      // Not while a table is away again, be it another, or the server.
      await comeBack();
      answers.trackers = serverError;
      await ask(other);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(back).toHaveBeenCalledTimes(2);
      answers.trackers = works;
      await ask(other);
      expect(back).toHaveBeenCalledTimes(3);
      await comeBack();
      answers.check = noAnswer;
      const { checkCompatibility } = await import('./compatibility');
      await checkCompatibility(true).catch(() => {});
      await vi.advanceTimersByTimeAsync(60_000);
      expect(back).toHaveBeenCalledTimes(3);
    });

    it('once 30 seconds are over though the server still holds the table that told of the last', async () => {
      vi.stubEnv('DEV', false);
      vi.useFakeTimers();
      const { back } = await listen();
      (await import('./syncStatus')).addPendingWrite('queued');
      const { shapeFetch } = await import('./shapeFetch');
      let isAway = true;
      fetcher.mockImplementation(async (input: string | URL) => {
        const url = new URL(input);
        if (url.pathname.endsWith('/compatibility')) return json(compatible);
        if (isAway) return json({ error: 'No database' }, 500);
        return url.searchParams.has('live') ? new Promise<Response>(() => {}) : rows();
      });
      const ask = (url: string) => shapeFetch(`${url}?live=true`);
      await ask(shape);
      isAway = false;
      await ask(shape);
      expect(back).toHaveBeenCalledOnce();
      isAway = true;
      await Promise.all([ask(shape), ask(other)]);
      await vi.advanceTimersByTimeAsync(15_000);
      isAway = false;
      // It told of a return just now, so it asks with `live`.
      void ask(shape);
      await ask(other);
      await vi.advanceTimersByTimeAsync(14_000);
      expect(back).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(1000);
      expect(back).toHaveBeenCalledTimes(2);
    });

    describe('with a change that something in front of the server had blocked', () => {
      const blocked = { id: 'queued', label: 'Tag' };
      const live = `${shape}?live=true`;
      async function block(answer: (isLive: boolean) => Response | Promise<Response>) {
        vi.stubEnv('DEV', false);
        vi.useFakeTimers();
        const { back } = await listen();
        const { addPendingWrite, getSyncStatus, updateSyncStatus } = await import('./syncStatus');
        addPendingWrite('queued');
        updateSyncStatus({ blocked });
        const { shapeFetch } = await import('./shapeFetch');
        const marked = { headers: { [API_PROTOCOL_HEADER]: String(API_PROTOCOL_VERSION) } };
        fetcher.mockImplementation(async (input: string | URL) => {
          const url = new URL(input);
          if (url.pathname.endsWith('/compatibility'))
            return new Response(JSON.stringify(compatible), marked);
          // The session itself has not ended.
          if (url.pathname.endsWith('/get-session')) return json({ user: {} });
          return answer(url.searchParams.has('live'));
        });
        return { back, getSyncStatus, updateSyncStatus, shapeFetch };
      }

      it('once a table gets through that had been back while it was blocked', async () => {
        let isAway = true;
        const { back, updateSyncStatus, shapeFetch } = await block((isLive) => {
          if (isAway) return json({ error: 'No database' }, 500);
          return isLive ? new Promise<Response>(() => {}) : rows();
        });
        await shapeFetch(live);
        isAway = false;
        await shapeFetch(live);
        expect(back).not.toHaveBeenCalled();
        // The same change reaches the server now, which fails on it.
        updateSyncStatus({ blocked: null });
        isAway = true;
        await shapeFetch(live);
        isAway = false;
        void shapeFetch(live);
        await vi.advanceTimersByTimeAsync(0);
        expect(back).toHaveBeenCalledOnce();
      });

      it('never while it is, nor asks over and over for a table whose live requests alone fail', async () => {
        vi.spyOn(Math, 'random').mockReturnValue(0.5);
        const asked = { live: 0, now: 0 };
        const { back, shapeFetch } = await block((isLive) => {
          asked[isLive ? 'live' : 'now'] += 1;
          return isLive ? json({ error: 'Too many' }, 500) : rows();
        });
        const { retryingShape } = await import('./shapeRetry');
        const stopped = new AbortController();
        const table = retryingShape(shapeFetch);
        const stream = (async () => {
          for (;;) await table(live, { signal: stopped.signal });
        })().catch(() => {});
        await vi.advanceTimersByTimeAsync(60_000);
        stopped.abort();
        await stream;
        expect(asked.now).toBe(2);
        expect(asked.live).toBeLessThan(25);
        expect(back).not.toHaveBeenCalled();
      });

      it('not, but ends "Offline" at once, as a proxy lets a table through', async () => {
        let isRefusing = true;
        const { back, getSyncStatus, shapeFetch } = await block((isLive) => {
          if (isRefusing) return new Response('Sign in', { status: 401 });
          return isLive ? new Promise<Response>(() => {}) : rows();
        });
        await shapeFetch(live).catch(() => {});
        expect(getSyncStatus().offline).toBe(true);
        isRefusing = false;
        void shapeFetch(live);
        await vi.advanceTimersByTimeAsync(0);
        expect(getSyncStatus().offline).toBe(false);
        expect(back).not.toHaveBeenCalled();
      });
    });

    it('not again later when the outbox got to another change while a table’s return was held back', async () => {
      vi.useFakeTimers();
      const { answers, back, ask } = await listen();
      (await import('./syncStatus')).addPendingWrite('queued');
      const { noteFirstTry } = await import('./compatibility');
      const comeBack = async () => {
        answers.tags = serverError;
        await ask(shape);
        answers.tags = async () => rows();
        await ask(shape);
      };
      await comeBack();
      await comeBack();
      noteFirstTry();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(back).toHaveBeenCalledOnce();
    });

    it('again when a table that failed as the check returned gets through', async () => {
      const { answers, back, ask } = await listen();
      answers.check = noAnswer;
      await ask(shape);
      await ask(shape);
      // The server answers before its database does.
      answers.check = async () => json(compatible);
      answers.tags = serverError;
      await ask(shape);
      expect(back).toHaveBeenCalledOnce();
      answers.tags = async () => rows();
      await ask(shape);
      expect(back).toHaveBeenCalledTimes(2);
    });

    it('at most every 30 seconds over tables that fail now and then, but in the end', async () => {
      vi.useFakeTimers();
      try {
        const { answers, back, ask } = await listen();
        const works: Answer = async () => rows();
        (await import('./syncStatus')).addPendingWrite('queued');
        for (let second = 0; second < 60; second += 1) {
          answers.tags = second % 2 === 0 ? serverError : works;
          answers.trackers = second % 2 === 0 ? works : serverError;
          await Promise.all([ask(shape), ask(other)]);
          await vi.advanceTimersByTimeAsync(1000);
        }
        expect(back).toHaveBeenCalledTimes(2);
        Object.assign(answers, { tags: works, trackers: works });
        await Promise.all([ask(shape), ask(other)]);
        expect(back).toHaveBeenCalledTimes(2);
        await vi.advanceTimersByTimeAsync(30_000);
        for (let tries = 0; tries < 3; tries += 1) await Promise.all([ask(shape), ask(other)]);
        expect(back).toHaveBeenCalledTimes(3);
      } finally {
        vi.useRealTimers();
      }
    });

    it('at most every 30 seconds over a check that fails now and then, but in the end', async () => {
      vi.useFakeTimers();
      try {
        const { answers, back } = await listen();
        (await import('./syncStatus')).addPendingWrite('queued');
        const { checkCompatibility } = await import('./compatibility');
        const comeAndGo = async (seconds: number) => {
          for (let second = 0; second < seconds; second += 1) {
            answers.check = second % 2 === 0 ? noAnswer : async () => json(compatible);
            await checkCompatibility(true).catch(() => {});
            await vi.advanceTimersByTimeAsync(1000);
          }
        };
        await comeAndGo(2);
        expect(back).toHaveBeenCalledOnce();
        await comeAndGo(20);
        expect(back).toHaveBeenCalledOnce();
        // The last return, which nothing else would tell of.
        await vi.advanceTimersByTimeAsync(30_000);
        expect(back).toHaveBeenCalledTimes(2);
        await vi.advanceTimersByTimeAsync(60_000);
        expect(back).toHaveBeenCalledTimes(2);

        // One held back is not told of while the server is away again.
        await comeAndGo(4);
        expect(back).toHaveBeenCalledTimes(3);
        await comeAndGo(1);
        await vi.advanceTimersByTimeAsync(60_000);
        expect(back).toHaveBeenCalledTimes(3);
        answers.check = async () => json(compatible);
        await checkCompatibility(true);
        expect(back).toHaveBeenCalledTimes(4);
      } finally {
        vi.useRealTimers();
      }
    });

    it('once, not again later, when the outbox got to another change while a return was held back', async () => {
      vi.useFakeTimers();
      try {
        const { answers, back } = await listen();
        const { addPendingWrite } = await import('./syncStatus');
        const { checkCompatibility, noteFirstTry } = await import('./compatibility');
        const comeBack = async () => {
          answers.check = noAnswer;
          await checkCompatibility(true).catch(() => {});
          answers.check = async () => json(compatible);
          await checkCompatibility(true);
        };
        addPendingWrite('first');
        addPendingWrite('second');
        await comeBack();
        await comeBack();
        expect(back).toHaveBeenCalledOnce();
        noteFirstTry();
        await vi.advanceTimersByTimeAsync(60_000);
        expect(back).toHaveBeenCalledOnce();
        // Nor does it delay the next, and one too soon after that is held back again.
        await comeBack();
        expect(back).toHaveBeenCalledTimes(2);
        await comeBack();
        expect(back).toHaveBeenCalledTimes(2);
        await vi.advanceTimersByTimeAsync(30_000);
        expect(back).toHaveBeenCalledTimes(3);
      } finally {
        vi.useRealTimers();
      }
    });

    it('again when a table that failed while the check was asked gets through', async () => {
      const { answers, back, ask } = await listen();
      const { checkCompatibility } = await import('./compatibility');
      let lose = () => {};
      answers.tags = () =>
        new Promise((_, reject) => {
          lose = () => reject(new TypeError('Failed to fetch'));
        });
      const held = ask(shape);
      await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
      answers.check = noAnswer;
      await checkCompatibility(true).catch(() => {});
      let answer = () => {};
      answers.check = () =>
        new Promise((resolve) => {
          answer = () => resolve(json(compatible));
        });
      const check = checkCompatibility(true);
      lose();
      await held;
      answer();
      await check;
      expect(back).toHaveBeenCalledOnce();
      answers.tags = async () => rows();
      await ask(shape);
      expect(back).toHaveBeenCalledTimes(2);
    });

    it('never over a table that syncs while another keeps failing', async () => {
      const { answers, back, ask } = await listen();
      answers.trackers = noAnswer;
      for (let tries = 0; tries < 5; tries += 1) {
        await ask(other);
        await ask(shape);
      }
      expect(back).not.toHaveBeenCalled();
    });
  });

  it('leaves it to Electric when the check says when to come back', async () => {
    fetcher.mockImplementation(
      async () => new Response('{}', { status: 503, headers: { 'retry-after': '3' } }),
    );
    const { compatibleShapeFetch } = await import('./compatibility');
    // Two streams share one check.
    for (const answer of await Promise.all([
      compatibleShapeFetch(shape),
      compatibleShapeFetch(shape),
    ])) {
      expect(answer.status).toBe(503);
      expect(answer.headers.get('retry-after')).toBe('3');
      expect(await answer.text()).toBe('');
    }
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('is not offline over a shape request that Electric called off', async () => {
    const controller = new AbortController();
    fetcher.mockResolvedValueOnce(json(compatible)).mockImplementationOnce(async () => {
      controller.abort();
      throw new DOMException('The operation was aborted.', 'AbortError');
    });
    const { compatibleShapeFetch } = await import('./compatibility');
    const { getSyncStatus } = await import('./syncStatus');
    await expect(compatibleShapeFetch(shape, { signal: controller.signal })).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(getSyncStatus().offline).toBe(false);
  });

  it.each([409, 429, 500, 503])('leaves a %s to Electric', async (status) => {
    fetcher.mockResolvedValueOnce(json(compatible)).mockResolvedValueOnce(rows(status));
    const { compatibleShapeFetch } = await import('./compatibility');
    expect((await compatibleShapeFetch(shape)).status).toBe(status);
  });

  it('is no longer offline once rows arrive, unless a write or the device still is', async () => {
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    fetcher.mockResolvedValueOnce(json(compatible)).mockImplementation(async () => rows());
    const { compatibleShapeFetch } = await import('./compatibility');
    const { addPendingWrite, getSyncStatus, settlePendingWrite, updateSyncStatus } = await import(
      './syncStatus'
    );
    updateSyncStatus({ offline: true });
    const answer = await compatibleShapeFetch(shape);
    expect(getSyncStatus().offline).toBe(true);
    onLine.mockReturnValue(true);
    addPendingWrite('retried');
    await compatibleShapeFetch(shape);
    expect(getSyncStatus().offline).toBe(true);
    settlePendingWrite('retried');
    await compatibleShapeFetch(shape);
    expect(getSyncStatus().offline).toBe(false);
    expect(answer.headers.get('electric-handle')).toBe('handle');
    expect(await answer.json()).toEqual([]);
    onLine.mockRestore();
  });

  it('is no longer offline once rows arrive while a change is known to be blocked', async () => {
    fetcher.mockResolvedValueOnce(json(compatible)).mockImplementation(async () => rows());
    const { compatibleShapeFetch } = await import('./compatibility');
    const { addPendingWrite, getSyncStatus, updateSyncStatus } = await import('./syncStatus');
    addPendingWrite('blocked');
    updateSyncStatus({ offline: true, blocked: { id: 'blocked', label: 'Tag' } });
    await compatibleShapeFetch(shape);
    expect(getSyncStatus().offline).toBe(false);
  });

  it('asks the server at once when told to, and then before the next request if that failed', async () => {
    fetcher.mockImplementation(async (url: string) =>
      json(url.endsWith('/compatibility') ? compatible : {}),
    );
    const { ensureCompatible, compatibleFetch } = await import('./compatibility');
    await ensureCompatible();
    await ensureCompatible();
    expect(fetcher).toHaveBeenCalledTimes(1);
    await ensureCompatible(true);
    expect(fetcher).toHaveBeenCalledTimes(2);
    fetcher.mockResolvedValueOnce(json('Not Found', 404));
    await expect(ensureCompatible(true)).rejects.toThrow('compatibility');
    fetcher.mockClear();
    await compatibleFetch(home);
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      'https://bounce.example/api/compatibility',
      home,
    ]);
    fetcher.mockResolvedValueOnce(json(newer));
    await expect(ensureCompatible(true)).rejects.toThrow('app update');
  });

  it('pauses a refused shape, keeps what is pending, and resumes after sign-in', async () => {
    fetcher.mockResolvedValueOnce(json(compatible)).mockResolvedValueOnce(json({}, 401));
    const { compatibleShapeFetch } = await import('./compatibility');
    const { addPendingWrite, getSyncStatus, updateSyncStatus } = await import('./syncStatus');
    addPendingWrite('queued');
    const pending = compatibleShapeFetch(shape);
    await vi.waitFor(() => expect(getSyncStatus().signedOut).toBe(true));
    expect(fetcher).toHaveBeenCalledTimes(2);
    fetcher.mockResolvedValueOnce(rows());
    updateSyncStatus({ signedOut: false });
    expect((await pending).status).toBe(200);
    expect(getSyncStatus().pending).toBe(1);
  });

  it('retries a shape refused for a replaced token with the current one', async () => {
    auth.token = 'old';
    fetcher.mockResolvedValueOnce(json(compatible)).mockImplementationOnce(async () => {
      auth.token = 'new';
      return json({}, 401);
    });
    fetcher.mockResolvedValueOnce(rows());
    const { compatibleShapeFetch } = await import('./compatibility');
    const { getSyncStatus } = await import('./syncStatus');
    const response = await compatibleShapeFetch(shape, {
      headers: { Authorization: 'Bearer old' },
    });
    expect(response.status).toBe(200);
    expect(getSyncStatus().signedOut).toBe(false);
    const sent = fetcher.mock.calls.slice(1).map(([, init]) => init.headers.get('Authorization'));
    expect(sent).toEqual(['Bearer old', 'Bearer new']);
  });

  it('reads a shape with the token alone, and never from the HTTP cache', async () => {
    fetcher.mockResolvedValueOnce(json(compatible)).mockResolvedValueOnce(rows());
    const { compatibleShapeFetch } = await import('./compatibility');
    await compatibleShapeFetch(shape, { credentials: 'include', cache: 'force-cache' });
    expect(fetcher).toHaveBeenLastCalledWith(
      shape,
      expect.objectContaining({ credentials: 'omit', cache: 'no-store' }),
    );
  });

  it('resumes a shape paused for a protocol once the server supports this client', async () => {
    fetcher.mockResolvedValueOnce(json(newer));
    const { compatibleShapeFetch, checkCompatibility } = await import('./compatibility');
    const { addPendingWrite, getSyncStatus } = await import('./syncStatus');
    addPendingWrite('queued');
    const pending = compatibleShapeFetch(shape);
    await vi.waitFor(() => expect(getSyncStatus().incompatibility).toBe('client-too-old'));
    expect(fetcher).toHaveBeenCalledTimes(1);
    fetcher.mockResolvedValueOnce(json(compatible)).mockResolvedValueOnce(rows());
    await checkCompatibility(true);
    expect((await pending).status).toBe(200);
    expect(getSyncStatus().pending).toBe(1);
  });

  it.each([
    ['sign-in', 'signedOut', json({}, 401)],
    ['an update', 'incompatibility', null],
  ] as const)('aborts a shape waiting for %s', async (_, field, refusal) => {
    fetcher.mockResolvedValueOnce(json(refusal ? compatible : newer));
    if (refusal) fetcher.mockResolvedValueOnce(refusal);
    const { compatibleShapeFetch } = await import('./compatibility');
    const { getSyncStatus } = await import('./syncStatus');
    const controller = new AbortController();
    const pending = compatibleShapeFetch(shape, { signal: controller.signal });
    const assertion = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await vi.waitFor(() => expect(getSyncStatus()[field]).toBeTruthy());
    controller.abort();
    await assertion;
  });

  it.each([new Error('Offline'), json({ min: 2, max: 1 }), json({}, 503)])(
    'keeps unavailable or malformed bootstrap responses retryable',
    async (response) => {
      if (response instanceof Error) fetcher.mockRejectedValueOnce(response);
      else fetcher.mockResolvedValueOnce(response);
      const { ensureCompatible } = await import('./compatibility');
      await expect(ensureCompatible()).rejects.not.toHaveProperty('name', 'ZodError');
      fetcher.mockResolvedValueOnce(json(compatible));
      await expect(ensureCompatible()).resolves.toBeUndefined();
    },
  );
});

describe('which answers can be the server’s own', () => {
  const marked = () => new Response('{}', { headers: { [API_PROTOCOL_HEADER]: '1' } });
  const check = async (answer: Response) => {
    fetcher.mockResolvedValueOnce(answer);
    const { checkCompatibility, mayBeOwnAnswer } = await import('./compatibility');
    await checkCompatibility(true);
    return mayBeOwnAnswer;
  };
  const range = (headers = {}) => new Response(JSON.stringify(compatible), { headers });

  it('are those it marks, once its check arrived marked', async () => {
    const mayBeOwn = await check(range({ [API_PROTOCOL_HEADER]: '1' }));
    expect(mayBeOwn(marked())).toBe(true);
    expect(mayBeOwn(new Response('{}'))).toBe(false);
  });

  it('are looked for again after one of something else, whose server may be away', async () => {
    await check(range({ [API_PROTOCOL_HEADER]: '1' }));
    const { compatibleFetch } = await import('./compatibility');
    fetcher.mockImplementation(async () => new Response('Not found', { status: 404 }));
    // The check from before still counts, so this one is sent.
    expect((await compatibleFetch(home, { method: 'POST' })).status).toBe(404);
    fetcher.mockClear();
    await expect(compatibleFetch(home, { method: 'POST' })).rejects.toThrow(
      'Could not check API compatibility',
    );
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('are all of them from a server that does not mark them, or no longer does', async () => {
    expect((await check(range()))(new Response('{}'))).toBe(true);
    await check(range({ [API_PROTOCOL_HEADER]: '1' }));
    expect((await check(range()))(new Response('{}'))).toBe(true);
  });
});
