type Request = { mode: string; run: () => void };
type Act = (lock: object | null) => unknown;

/** The browser's Web Locks, for tests: each lock goes round in the order it was asked for. */
export function lockManager() {
  const locks = new Map<string, ReturnType<typeof oneLock>>();
  return {
    request: (name: string, options: LockOptions | Act, act = options as Act) => {
      const lock = locks.get(name) ?? oneLock();
      locks.set(name, lock);
      return lock(typeof options === 'function' ? {} : options, act);
    },
  };
}

/** Shared by some or held by one. */
function oneLock() {
  const waiting: Request[] = [];
  let sharing = 0;
  let exclusive = false;
  /** Has the one that holds it hear that it was taken away. */
  let lose = () => {};
  const grant = () => {
    const [next] = waiting;
    if (!next || exclusive || (next.mode !== 'shared' && sharing > 0)) return;
    waiting.shift();
    next.run();
    grant();
  };
  return (options: LockOptions, act: Act) =>
    new Promise((resolve, reject) => {
      const mode = options.mode ?? 'exclusive';
      if (options.ifAvailable && (exclusive || sharing > 0 || waiting.length > 0))
        return resolve(act(null));
      const entry = {
        mode,
        run: () => {
          if (mode === 'shared') sharing += 1;
          else exclusive = true;
          let isLost = false;
          lose = () => {
            isLost = true;
            exclusive = false;
            reject(new DOMException('Taken', 'AbortError'));
          };
          Promise.resolve(act({}))
            .then(resolve, reject)
            .finally(() => {
              if (isLost) return;
              if (mode === 'shared') sharing -= 1;
              else exclusive = false;
              grant();
            });
        },
      };
      options.signal?.addEventListener('abort', () => {
        const index = waiting.indexOf(entry);
        if (index < 0) return;
        waiting.splice(index, 1);
        reject(options.signal?.reason);
        grant();
      });
      if (options.steal) {
        if (exclusive) lose();
        waiting.unshift(entry);
      } else waiting.push(entry);
      grant();
    });
}

/** `AbortSignal.timeout` by the test's fake timers, which do not reach the browser's own. */
export function fakeTimeoutSignal(ms: number) {
  const abort = new AbortController();
  setTimeout(() => abort.abort(new DOMException('Too late', 'TimeoutError')), ms);
  return abort.signal;
}
