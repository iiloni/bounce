// The waits of the production smoke test. Each one ends: with its answer, at its time limit, or
// when the run is stopped. Playwright gives `page.evaluate` and others no limit of their own.

/** Aborted when the run is told to stop, which ends every wait here and closes the browser. */
export const interruption = new AbortController();

/** What `promise` gives, unless it takes too long. It may never settle. */
export async function within<T>(what: string, promise: Promise<T>, timeout = 45_000): Promise<T> {
  const { signal } = interruption;
  let timer: NodeJS.Timeout | undefined;
  let stop = () => {};
  const cutOff = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`Timed out after ${Math.round(timeout / 1000)} s: ${what}`)),
      timeout,
    );
    stop = () => reject(signal.reason);
    if (signal.aborted) stop();
    else signal.addEventListener('abort', stop);
  });
  try {
    return await Promise.race([cutOff, promise]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
  }
}

/** Asks again until the answer is yes. An error is a no, and the last one is told at the limit. */
export async function until<T>(
  what: string,
  check: () => Promise<T>,
  timeout = 45_000,
): Promise<NonNullable<T>> {
  let ended = false;
  let last: unknown;
  const ask = async () => {
    for (;;) {
      try {
        const result = await check();
        if (result) return result;
        last = undefined;
      } catch (error) {
        last = error;
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
      if (ended) throw new Error(`No longer waiting: ${what}`);
    }
  };
  try {
    return await within(what, ask(), timeout);
  } catch (error) {
    if (interruption.signal.aborted || !(last instanceof Error)) throw error;
    throw new Error(`Timed out after ${Math.round(timeout / 1000)} s: ${what} (${last.message})`);
  } finally {
    ended = true;
  }
}

/** For a request from Node, which otherwise waits five minutes for an answer. */
export const requestLimit = () =>
  AbortSignal.any([interruption.signal, AbortSignal.timeout(30_000)]);
