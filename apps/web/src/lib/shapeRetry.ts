/** The longest wait between two tries. Every shape of each visible tab asks a server that is away. */
const MAX_WAIT_MS = 10_000;
/**
 * The least between a stream's try and one that another stream's return brings forward, so that a
 * connection that comes and goes does not have a failing stream ask over and over.
 */
const MIN_APART_MS = 1000;

/** How many times this page has reached the server again after it could not. */
let returns = 0;
const waiting = new Set<() => void>();

function tryAgainSoon() {
  returns += 1;
  for (const hurry of [...waiting]) hurry();
}
window.addEventListener('online', tryAgainSoon);

/**
 * Waits after a failed try, but only until the server is back, which it may have been since the
 * try began. Rejects once Electric calls the request off.
 */
function waitForReturn(
  ms: number,
  tried: { at: number; returns: number },
  signal?: AbortSignal | null,
) {
  return new Promise<void>((resolve, reject) => {
    const end = performance.now() + ms;
    const finish = () => {
      clearTimeout(timer);
      waiting.delete(hurry);
      signal?.removeEventListener('abort', finish);
      if (signal?.aborted) reject(signal.reason);
      else resolve();
    };
    const finishAt = (time: number) => setTimeout(finish, Math.max(0, time - performance.now()));
    let timer = finishAt(end);
    const hurry = () => {
      clearTimeout(timer);
      timer = finishAt(Math.min(end, tried.at + MIN_APART_MS));
    };
    waiting.add(hurry);
    signal?.addEventListener('abort', finish, { once: true });
    if (signal?.aborted) finish();
    else if (returns !== tried.returns) hurry();
  });
}

/** An answer that says nothing of when to come back. Electric's client heeds one that does. */
const isUnavailable = ({ status, headers }: Response) =>
  status >= 500 && !headers.has('retry-after');

/**
 * Tries one stream's requests until they are answered. Electric's client would do so too, but each
 * of its streams waits by itself, for up to 32 seconds, and nothing ends that wait: one collection
 * could stay behind long after the others were syncing again. Here the first to get through, or
 * the browser's word that there is a connection, has all of them try again.
 */
export function retryingShape(fetchShape: typeof fetch): typeof fetch {
  /** Outlives a request: Electric calls one off and asks again after 45 seconds. */
  let away = false;
  return async (input, init) => {
    const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    for (let failures = 0; ; failures += 1) {
      const tried = { at: performance.now(), returns };
      try {
        const response = await fetchShape(input, init);
        if (!isUnavailable(response)) {
          // A stream that synced all along must not hurry one that keeps failing.
          if (away) tryAgainSoon();
          away = false;
          return response;
        }
        await response.body?.cancel();
      } catch (error) {
        if (signal?.aborted) throw error;
      }
      away = true;
      // At random, so that devices do not all return in the same instant.
      const wait = Math.random() * Math.min(1000 * 2 ** failures, MAX_WAIT_MS);
      await waitForReturn(wait, tried, signal);
    }
  };
}
