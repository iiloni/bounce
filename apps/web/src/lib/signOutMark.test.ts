import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeTimeoutSignal, lockManager } from '@/test/lockManager';

const listed = vi.hoisted(() => ({ ids: [] as string[] }));
vi.mock('./auth', () => ({
  removedKey: (userId: string) => `mark:${userId}`,
  getAccounts: () => listed.ids.map((id) => ({ user: { id }, token: 'token' })),
}));

let countHeld: typeof import('./signOutMark').countHeld;
let isHeld: typeof import('./signOutMark').isHeld;
let isLeaving: typeof import('./signOutMark').isLeaving;
let tellWhenHeld: typeof import('./signOutMark').tellWhenHeld;
let stillMarked: typeof import('./signOutMark').stillMarked;
let storeSession: typeof import('./signOutMark').storeSession;
let useFinishingSignOut: typeof import('./signOutMark').useFinishingSignOut;
let withLock: typeof import('./signOutMark').withLock;
let SETTLE_MS: number;
let STUCK_MS: number;

const count = vi.fn(async () => 0);

beforeEach(async () => {
  localStorage.clear();
  // A page that has counted nothing yet.
  vi.resetModules();
  ({
    countHeld,
    isHeld,
    isLeaving,
    SETTLE_MS,
    STUCK_MS,
    stillMarked,
    storeSession,
    tellWhenHeld,
    useFinishingSignOut,
    withLock,
  } = await import('./signOutMark'));
  // Until its sign-out is done.
  listed.ids = ['ada'];
  count.mockReset().mockResolvedValue(0);
  vi.stubGlobal('navigator', { locks: lockManager() });
});
afterEach(() => vi.unstubAllGlobals());

describe('counting the changes of an account that is to be signed out', () => {
  it('waits for a tab that is still storing one', async () => {
    let store = () => {};
    const stored = new Promise<void>((resolve) => {
      store = resolve;
    });
    void tellWhenHeld('ada', () => stored);
    await Promise.resolve();
    const counted = countHeld('ada', 0, count);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(isHeld('ada')).toBe(true);
    expect(isLeaving('ada')).toBe(false);
    expect(count).not.toHaveBeenCalled();
    count.mockResolvedValue(1);
    store();
    expect(await counted).toEqual({ pending: 1 });
    expect(isHeld('ada')).toBe(false);
  });

  it('takes no time when each tab has heard of it', async () => {
    for (let tab = 0; tab < 3; tab += 1) void tellWhenHeld('ada', async () => {});
    await Promise.resolve();
    const start = performance.now();
    expect(await countHeld('ada', 0, count)).toBeNull();
    expect(performance.now() - start).toBeLessThan(SETTLE_MS / 4);
    expect(isLeaving('ada')).toBe(true);
  });

  it('leaves tabs the time to hear that the last count is over', async () => {
    count.mockResolvedValueOnce(1);
    expect(await countHeld('ada', 0, count)).toEqual({ pending: 1 });
    // A tab that is late to hear of that says only then that it may save again.
    let store = () => {};
    const stored = new Promise<void>((resolve) => {
      store = resolve;
    });
    setTimeout(() => void tellLate(), SETTLE_MS / 2);
    const tellLate = () =>
      navigator.locks.request('mark:ada:saving', { mode: 'shared' }, () => stored);
    setTimeout(() => {
      count.mockResolvedValue(2);
      store();
    }, SETTLE_MS * 1.2);
    expect(await countHeld('ada', 1, count)).toEqual({ pending: 2 });
  });

  it('goes on without a tab that does not answer', async () => {
    void tellWhenHeld('ada', () => new Promise(() => {}));
    await Promise.resolve();
    const start = performance.now();
    expect(await countHeld('ada', 0, count)).toBeNull();
    expect(performance.now() - start).toBeGreaterThan(SETTLE_MS * 0.9);
    expect(performance.now() - start).toBeLessThan(SETTLE_MS * 2);
  });

  it('works without Web Locks', async () => {
    vi.stubGlobal('navigator', {});
    await tellWhenHeld('ada', async () => {});
    count.mockResolvedValueOnce(2);
    expect(await countHeld('ada', 1, count)).toEqual({ pending: 2 });
    expect(await countHeld('ada', 2, count)).toBeNull();
    expect(isLeaving('ada')).toBe(true);
  });
});

describe('signing in to an account', () => {
  const mark = (value = 'true') => localStorage.setItem('mark:ada', value);
  const store = vi.fn(() => {});
  /** Another tab holds what the device keeps of the account until the result is called. */
  function holdStorage() {
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    // Rejects as the lock is taken away.
    navigator.locks.request('mark:ada', () => held).catch(() => {});
    return release;
  }
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

  beforeEach(() => {
    store.mockReset();
    vi.useFakeTimers();
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(fakeTimeoutSignal);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('takes no time when nobody is signing it out', async () => {
    await storeSession('ada', store);
    expect(store).toHaveBeenCalledOnce();
    vi.stubGlobal('navigator', {});
    void storeSession('ada', store);
    expect(store).toHaveBeenCalledTimes(2);
  });

  it('takes no time after a sign-out that is done, whose mark stays', async () => {
    const { result } = renderHook(() => useFinishingSignOut());
    mark();
    listed.ids = [];
    let said = false;
    store.mockImplementation(() => {
      said = result.current;
    });
    const stored = storeSession('ada', store);
    await pass(0);
    expect(store).toHaveBeenCalledOnce();
    await stored;
    expect(said).toBe(false);
  });

  it.each([
    ['a tab is still signing it out', () => {}, true],
    ['nothing says whether a tab still deletes', () => vi.stubGlobal('navigator', {}), false],
  ])('gives other tabs a moment to hear of it when %s', async (_, prepare, running) => {
    if (running)
      void navigator.locks.request(
        'mark:ada:running',
        { mode: 'shared' },
        () => new Promise(() => {}),
      );
    prepare();
    mark();
    listed.ids = [];
    void storeSession('ada', store);
    await pass(SETTLE_MS * 0.9);
    expect(isHeld('ada')).toBe(false);
    expect(store).not.toHaveBeenCalled();
    await pass(SETTLE_MS * 0.2);
    expect(store).toHaveBeenCalledOnce();
  });

  it('waits for the tab that deletes its data, and says so only meanwhile', async () => {
    const { result } = renderHook(() => useFinishingSignOut());
    mark();
    const release = holdStorage();
    expect(result.current).toBe(false);
    void storeSession('ada', store);
    await pass(10_000);
    expect(store).not.toHaveBeenCalled();
    expect(result.current).toBe(true);
    release();
    await pass(SETTLE_MS * 0.9);
    expect(store).not.toHaveBeenCalled();
    await pass(SETTLE_MS * 0.2);
    expect(store).toHaveBeenCalledOnce();
    expect(result.current).toBe(false);
  });

  it('does not wait for good, and is no longer signing out by the time it is stored', async () => {
    mark();
    holdStorage();
    const seen: boolean[] = [];
    store.mockImplementation(() => void seen.push(isHeld('ada')));
    void storeSession('ada', store);
    await pass(STUCK_MS - 100);
    expect(isLeaving('ada')).toBe(true);
    await pass(200);
    // For the stuck tab to see before there is anything new to delete.
    expect(isHeld('ada')).toBe(false);
    expect(store).not.toHaveBeenCalled();
    await pass(SETTLE_MS);
    expect(seen).toEqual([false]);
  });

  it('calls off a sign-out that has yet to delete anything, with or without locks', async () => {
    for (const navigator of [{ locks: lockManager() }, {}]) {
      vi.stubGlobal('navigator', navigator);
      store.mockClear();
      mark();
      const goesOn = stillMarked('ada');
      expect(await goesOn()).toBe(true);
      void storeSession('ada', store);
      await pass(SETTLE_MS / 2);
      expect(await goesOn()).toBe(false);
      expect(store).not.toHaveBeenCalled();
      await pass(SETTLE_MS);
      expect(store).toHaveBeenCalledOnce();
    }
  });

  it('lets others at its data again when it could not be stored', async () => {
    const { result } = renderHook(() => useFinishingSignOut());
    for (const waits of [false, true]) {
      if (waits) mark();
      store.mockImplementationOnce(() => {
        throw new Error('Full');
      });
      const failed = expect(storeSession('ada', store)).rejects.toThrow('Full');
      await pass(SETTLE_MS);
      await failed;
      expect(result.current).toBe(false);
      await navigator.locks.request('mark:ada', store);
    }
    expect(store).toHaveBeenCalledTimes(4);
  });

  it.each([60_000, 10_000])(
    'is seen by a tab that was asleep for %i ms, though it hears of it late',
    async (ms) => {
      mark();
      const goesOn = stillMarked('ada');
      vi.setSystemTime(Date.now() + ms);
      const asked = goesOn();
      await pass(SETTLE_MS / 2);
      localStorage.removeItem('mark:ada');
      await pass(SETTLE_MS);
      expect(await asked).toBe(false);
    },
  );

  it('is waited for only once by a slow sign-out, however many steps are left', async () => {
    mark();
    const goesOn = stillMarked('ada');
    vi.setSystemTime(Date.now() + 60_000);
    const woke = Date.now();
    const asked = (async () => {
      for (let step = 0; step < 9; step += 1) await goesOn();
      return Date.now() - woke;
    })();
    await pass(20_000);
    expect(await asked).toBe(SETTLE_MS);
  });

  it('is seen by all steps of a tab that was asleep, which share one wait', async () => {
    mark();
    const goesOn = stillMarked('ada');
    vi.setSystemTime(Date.now() + 10_000);
    const answered = vi.fn();
    void goesOn().then(answered);
    await pass(SETTLE_MS / 2);
    void goesOn().then(answered);
    await pass(SETTLE_MS / 2 - 1);
    expect(answered).not.toHaveBeenCalled();
    localStorage.removeItem('mark:ada');
    await pass(1);
    expect(answered.mock.calls).toEqual([[false], [false]]);
  });

  it.each([true, false])(
    'does not hold up for good a tab that gets its timers late, marked: %s',
    async (isMarked) => {
      mark();
      const goesOn = stillMarked('ada');
      vi.setSystemTime(Date.now() + 60_000);
      // As in a tab that has been hidden for a while.
      const start = globalThis.setTimeout;
      vi.stubGlobal('setTimeout', (run: () => void) => start(run, 60_000));
      const asked = vi.fn();
      void goesOn().then(asked);
      await pass(150_000);
      // As late as in the last wait.
      if (!isMarked) localStorage.removeItem('mark:ada');
      await pass(40_000);
      expect(asked).toHaveBeenCalledExactlyOnceWith(isMarked);
    },
  );

  describe('while a tab sleeps, which hears of it only after its overdue timers', () => {
    let hear: ReturnType<typeof vi.fn<() => void>>;
    let start: typeof setTimeout;
    beforeEach(() => {
      hear = vi.fn<() => void>();
      start = globalThis.setTimeout;
      // As Chromium does when a tab wakes: what other tabs did arrives right before the answer.
      const { locks } = navigator;
      const request = async (name: string, options: LockOptions, act: () => void) => {
        if (name === 'mark:ada:hear') {
          hear();
          await new Promise<void>((resolve) => start(resolve, 1));
          localStorage.removeItem('mark:ada');
        }
        return locks.request(name, options, act);
      };
      vi.stubGlobal('navigator', { locks: { request } });
    });
    const haveTimersLate = () =>
      vi.stubGlobal('setTimeout', (run: () => void) => start(run, 60_000));

    it('is seen by its sign-out after the last wait', async () => {
      mark();
      const goesOn = stillMarked('ada');
      vi.setSystemTime(Date.now() + 60_000);
      haveTimersLate();
      const asked = vi.fn();
      void goesOn().then(asked);
      await pass(170_000);
      expect(hear).not.toHaveBeenCalled();
      await pass(20_000);
      expect(asked).toHaveBeenCalledExactlyOnceWith(false);
    });

    it('is seen by its sign-out after a sleep too short to wait for', async () => {
      mark();
      const goesOn = stillMarked('ada');
      expect(await goesOn()).toBe(true);
      expect(hear).not.toHaveBeenCalled();
      // Long enough for a new session to be stored.
      vi.setSystemTime(Date.now() + SETTLE_MS * 1.9);
      const asked = goesOn();
      await pass(1);
      expect(await asked).toBe(false);
    });

    it('is seen by its count, which then signs nobody out', async () => {
      haveTimersLate();
      count.mockImplementation(async () => {
        vi.setSystemTime(Date.now() + 60_000);
        return 0;
      });
      const counted = vi.fn();
      void countHeld('ada', 5, count).then(counted);
      await pass(170_000);
      expect(hear).not.toHaveBeenCalled();
      await pass(20_000);
      expect(counted).toHaveBeenCalledExactlyOnceWith({ pending: null });
      expect(isHeld('ada')).toBe(false);
    });

    it('stores its session with what the others stored meanwhile', async () => {
      localStorage.setItem('accounts', 'old');
      hear.mockImplementation(() => localStorage.setItem('accounts', 'new'));
      mark();
      let list: string | null = null;
      store.mockImplementation(() => {
        list = localStorage.getItem('accounts');
      });
      haveTimersLate();
      void storeSession('ada', store);
      await pass(60_000);
      await pass(1);
      expect(store).toHaveBeenCalledOnce();
      expect(list).toBe('new');
    });
  });

  it('leaves no stuck tab in the way of what comes after it', async () => {
    mark();
    holdStorage();
    void storeSession('ada', store);
    await pass(STUCK_MS + SETTLE_MS);
    expect(store).toHaveBeenCalledOnce();
    // At once: neither a sign-in nor a sign-out waits for that tab again.
    void storeSession('ada', store);
    const work = vi.fn(async () => 'done');
    const worked = withLock('mark:ada', work);
    await pass(0);
    expect(store).toHaveBeenCalledTimes(2);
    expect(await worked).toBe('done');
  });

  it('is not signed out by a count that was stuck', async () => {
    let answer = (_: number) => {};
    count.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const counted = withLock('mark:ada', () => countHeld('ada', 5, count));
    void storeSession('ada', store);
    await pass(STUCK_MS + SETTLE_MS);
    expect(store).toHaveBeenCalledOnce();
    answer(0);
    await pass(SETTLE_MS);
    expect(await counted).toEqual({ pending: null });
    expect(isHeld('ada')).toBe(false);
  });

  it('keeps the mark of a later sign-out from a count that was stuck', async () => {
    let answer = (_: number) => {};
    count.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const counted = countHeld('ada', 5, count);
    await pass(100);
    mark();
    answer(9);
    await pass(100);
    expect(await counted).toEqual({ pending: null });
    expect(isLeaving('ada')).toBe(true);
  });
});

describe('a lock that a tab has for too long', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(fakeTimeoutSignal);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('goes to the next, and the first still ends as its own work does', async () => {
    let finish = (_: string) => {};
    const first = withLock('lock', () => new Promise<string>((resolve) => (finish = resolve)));
    const ended = vi.fn();
    void first.then(ended, ended);
    const second = vi.fn(async () => 'second');
    const next = withLock('lock', second);
    await vi.advanceTimersByTimeAsync(STUCK_MS - 100);
    expect(second).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(await next).toBe('second');
    expect(ended).not.toHaveBeenCalled();
    finish('first');
    expect(await first).toBe('first');
  });

  it('passes on what goes wrong in the work', async () => {
    const fails = () => Promise.reject(new Error('Broken'));
    await expect(withLock('lock', fails)).rejects.toThrow('Broken');
    expect(await withLock('lock', () => 1)).toBe(1);
  });
});
