import {
  API_PROTOCOL_HEADER,
  API_PROTOCOL_VERSION,
  type CompatibilityIssue,
  protocolCompatibility,
  protocolErrorSchema,
  protocolRangeSchema,
} from '@bounce/shared';
import { getAuthToken } from './auth';
import { getServerUrl } from './serverUrl';
import { tryAgainSoon } from './shapeRetry';
import { getSyncStatus, subscribeToSyncStatus, updateSyncStatus } from './syncStatus';

export class CompatibilityError extends Error {
  constructor(readonly issue: CompatibilityIssue) {
    super(issue === 'client-too-old' ? 'Waiting for an app update' : 'Waiting for a server update');
  }
}

/** The server, or something in front of it, answered the check with an error. */
class CheckError extends Error {
  constructor(readonly response: Response) {
    super('Could not check API compatibility');
  }
}

/**
 * Whether the server marks its answers, going by whether that of the last check arrived marked. A
 * server from before the mark does not, and a proxy may take it off. Null before the first check.
 */
let marksAnswers: boolean | null = null;

/** Whether Bounce's server may have given this answer, rather than something in front of it. */
export function mayBeOwnAnswer(response: Response) {
  return !marksAnswers || response.headers.has(API_PROTOCOL_HEADER);
}

let checkedUntil = 0;
let checking: Promise<void> | null = null;
/** The last check got no answer it could use. */
let unreachable = false;
/**
 * The tables whose last request failed, by path, unless the server has come back since. True for one
 * that got through too soon after another return, and is yet to tell of its own.
 */
const awayTables = new Map<string, boolean>();
/**
 * The tables whose last request a proxy answered with a 401, by path. True for one that is let
 * through again, and is yet to be answered.
 */
const refusedTables = new Map<string, boolean>();
/** The tables that this page has asked for to sync them, by path. Their own requests tell how they fare. */
const askedTables = new Set<string>();
/**
 * How long a table's request may go unanswered before it counts as let through. A proxy refuses one
 * at once, and the server holds a live one for some 20 seconds while nothing changes.
 */
const LET_THROUGH_MS = 2000;
/**
 * The least between two returns that tables tell of, and between two that the check does. A change
 * that cannot get through would otherwise be sent again each time that a server which comes and goes
 * is back, or that one of the tables loses a request.
 */
const RETURNS_APART_MS = 30_000;
/** When each last told of one while changes waited. Without any, nothing was sent again. */
let tableReturnedAt = Number.NEGATIVE_INFINITY;
let checkReturnedAt = Number.NEGATIVE_INFINITY;
/** Tells of a return by the check that came too soon after the last. */
let heldBack: ReturnType<typeof setTimeout> | undefined;
/** The same for a return that a table told of too soon. */
let tableHeldBack: ReturnType<typeof setTimeout> | undefined;
/** A table has failed since that return. One whose request the server only holds has not. */
let awaySinceHeldBack = false;
/**
 * When each table last got through after a failure, by path, since the outbox last went on, and whether
 * a change was blocked then.
 */
const gotThrough = new Map<string, { at: number; whileBlocked: boolean }>();
/** The changes that have left, past the check before them. */
let changesSent = 0;
const backListeners = new Set<() => void>();

/**
 * Calls `listener` once the server is back: it answers the check after it had not, or else a table
 * gets through that had failed, unless a change is blocked. One that synced all along says nothing
 * new, or it would keep saying so for as long as another fails.
 */
export function onServerBack(listener: () => void) {
  backListeners.add(listener);
  return () => void backListeners.delete(listener);
}

/** A change was about to leave, and may not now. It has not been sent, and has not failed. */
export class ChangeHeldError extends Error {}

let isHeldNow = () => false;

/** Has a change that is about to leave throw `ChangeHeldError` instead for as long as this is true. */
export function holdChangesWhile(isHeld: () => boolean) {
  isHeldNow = isHeld;
}

/** Tells whether a change has left since, also one that is answered by now. */
export function watchChangesSent() {
  const before = changesSent;
  return () => changesSent > before;
}

/**
 * The outbox gets to another change, which has not been sent again yet and waits for no time. What
 * came back before this is of no more use to it. Not told as the one before it is done, since the
 * outbox can stop there, and what waits then needs a return that was held back.
 */
export function noteFirstTry() {
  clearTimeout(heldBack);
  clearTimeout(tableHeldBack);
  gotThrough.clear();
  tableReturnedAt = checkReturnedAt = Number.NEGATIVE_INFINITY;
  for (const [table, isBack] of awayTables) if (isBack) awayTables.delete(table);
}

/**
 * A table gets through. If it had failed, the server is back: the check can work while the database
 * is away, so it does not always tell. A blocked change was refused by something that answers, and
 * tables that fail now and then must not hurry it.
 */
function tableIsBack(table: string) {
  const isBlocked = getSyncStatus().blocked !== null;
  if (canTellOfReturn(table))
    gotThrough.set(table, { at: performance.now(), whileBlocked: isBlocked });
  if (isBlocked) awayTables.delete(table);
  if (!awayTables.has(table)) return;
  awayTables.set(table, true);
  awaySinceHeldBack = false;
  clearTimeout(tableHeldBack);
  const wait = tableReturnedAt + RETURNS_APART_MS - performance.now();
  if (wait <= 0) return tellOfTables();
  // Told of once the time is over, as the table's next request can be held for long.
  tableHeldBack = setTimeout(() => {
    // If any is away again, the next return tells.
    const isAway = unreachable || awaySinceHeldBack;
    if (!isAway && awayTables.size > 0 && !getSyncStatus().blocked) tellOfTables();
  }, wait);
}

/** A table's request has failed. */
function noteAway(table: string) {
  awayTables.set(table, false);
  awaySinceHeldBack = true;
}

function tellOfTables() {
  if (getSyncStatus().pending > 0) tableReturnedAt = performance.now();
  awayTables.clear();
  serverIsBack();
}

/**
 * Whether the next answer to a table can tell of a return: its last request failed, and it has not just
 * been back. Otherwise one whose live requests alone fail would be asked for its rows over and over.
 * While a change is blocked the outbox is told of nothing, so what a table said then no longer counts
 * once none is. It is asked like this all the same, as its answer ends "Offline".
 */
export function canTellOfReturn(table: string) {
  if (!awayTables.has(table)) return false;
  const last = gotThrough.get(table);
  if (!last || (last.whileBlocked && !getSyncStatus().blocked)) return true;
  return performance.now() >= last.at + RETURNS_APART_MS;
}

/** The check works after it had not. It may never fail again, so one too soon is told of later. */
function checkIsBack() {
  clearTimeout(heldBack);
  const wait = checkReturnedAt + RETURNS_APART_MS - performance.now();
  if (wait > 0) {
    heldBack = setTimeout(() => {
      // Away again, the next return tells.
      if (!unreachable) checkIsBack();
    }, wait);
    return;
  }
  if (getSyncStatus().pending > 0) checkReturnedAt = performance.now();
  serverIsBack();
}

function serverIsBack() {
  for (const listener of backListeners) listener();
}

/** Whether a proxy turns tables away with a 401, of those that were asked for so far. */
export function areTablesTurnedAway() {
  return [...refusedTables.values()].includes(false);
}

/**
 * The server holds the request of a table that a proxy had refused, which ends "Offline" unless there
 * is more to it than that. It is no return (`onServerBack`): the table's answer tells of that.
 */
function noteLetThrough(table: string) {
  refusedTables.set(table, true);
  const failsOtherwise = [...awayTables].some(
    ([other, isBack]) => !isBack && !refusedTables.has(other),
  );
  if (areTablesTurnedAway() || failsOtherwise) return;
  if (navigator.onLine && getSyncStatus().pending === 0) updateSyncStatus({ offline: false });
}

/** The bootstrap endpoint is stable and public, including when data requests are blocked. */
export function checkCompatibility(force = false): Promise<void> {
  if (!force && Date.now() < checkedUntil) return Promise.resolve();
  checking ??= (async () => {
    // Not one that fails while this is asked: the server can answer before its database is back.
    const awayBefore = [...awayTables.keys()];
    const response = await fetch(`${getServerUrl()}/api/compatibility`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });
    // Every Bounce server has this route. Without it, this is a proxy whose server is restarting,
    // or something else. Nothing is sent, and it is asked again.
    if (!response.ok) throw new CheckError(response);
    const range = protocolRangeSchema.safeParse(await response.json());
    // A malformed bootstrap response is retryable, never a Zod write-validation failure.
    if (!range.success) throw new Error('Could not verify API compatibility');
    marksAnswers = response.headers.has(API_PROTOCOL_HEADER);
    updateSyncStatus({
      incompatibility: protocolCompatibility(API_PROTOCOL_VERSION, range.data),
    });
    checkedUntil = Date.now() + 60_000;
    if (unreachable) {
      unreachable = false;
      for (const table of awayBefore) awayTables.delete(table);
      tryAgainSoon();
      checkIsBack();
    }
  })()
    .catch((error: unknown) => {
      unreachable = true;
      throw error;
    })
    .finally(() => {
      checking = null;
    });
  return checking;
}

/** Rejects unless the server answers and speaks this protocol. `now` asks it, however recent the last check. */
export async function ensureCompatible(now = false) {
  // Without an answer the next request asks again, before it sends anything.
  if (now) checkedUntil = 0;
  await checkCompatibility(now);
  const { incompatibility } = getSyncStatus();
  if (incompatibility) throw new CompatibilityError(incompatibility);
}

/** Also handles a server upgrade between the bootstrap check and an actual request. */
export async function observeProtocolResponse(response: Response) {
  if (response.status !== 426) return;
  const error = protocolErrorSchema.safeParse(await response.clone().json());
  if (!error.success) throw new Error('Could not verify API compatibility');
  const issue = protocolCompatibility(API_PROTOCOL_VERSION, error.data.protocol);
  if (!issue) throw new Error('The server rejected a supported API protocol');
  updateSyncStatus({ incompatibility: issue });
  checkedUntil = Date.now() + 60_000;
  throw new CompatibilityError(issue);
}

/** The token the server last turned down. */
let refusedToken: string | null = null;

/**
 * Says the session has ended, unless the request went with a token this device has since
 * replaced, as a password change does, or with none: its 401 is about that old session.
 */
function noteRefusal(headers: Headers) {
  const sent = headers.get('authorization');
  const token = getAuthToken();
  if (token !== null && sent !== `Bearer ${token}`) return;
  refusedToken = token;
  updateSyncStatus({ signedOut: true });
}

/**
 * Carries on once another tab has signed this account in again or changed its password. The
 * server can turn the old token down here before that tab has stored the new one.
 */
function noticeNewToken() {
  const token = getAuthToken();
  if (getSyncStatus().signedOut && token && token !== refusedToken)
    updateSyncStatus({ signedOut: false });
}
window.addEventListener('storage', noticeNewToken);
// A page kept in the back/forward cache hears of nothing meanwhile.
window.addEventListener('pageshow', noticeNewToken);

function headersOf(input: Parameters<typeof fetch>[0], init?: RequestInit) {
  const headers = new Headers(input instanceof Request ? input.headers : undefined);
  new Headers(init?.headers).forEach((value, key) => {
    headers.set(key, value);
  });
  return headers;
}

/** Something in front of the server asked for a sign-in, so the request never reached it. */
class ProxySignInError extends TypeError {}

/** The sessions the server is being asked about, by the credential of each. */
const sessionQuestions = new Map<string | null, Promise<boolean>>();

/**
 * Whether the server says that a session has ended. It answers this question with a 200 either way,
 * so a proxy that puts a page of its own in place of the server's 401s lets the answer through.
 */
function hasSessionEnded(authorization: string | null) {
  let question = sessionQuestions.get(authorization);
  if (!question) {
    question = fetch(`${getServerUrl()}/api/auth/get-session`, {
      cache: 'no-store',
      // The cookie can be another account's.
      credentials: 'omit',
      headers: new Headers(authorization ? { Authorization: authorization } : undefined),
      signal: AbortSignal.timeout(10_000),
    })
      .then(async (response) => {
        if (response.ok) return (await response.json()) === null;
        await response.body?.cancel();
        return false;
      })
      .catch(() => false)
      .finally(() => sessionQuestions.delete(authorization));
    sessionQuestions.set(authorization, question);
  }
  return question;
}

/** The answer, unless the request that waits for it is called off first. */
function unlessCalledOff<T>(answer: Promise<T>, signal?: AbortSignal | null) {
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal?.reason);
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    answer.then(resolve, reject).finally(() => signal?.removeEventListener('abort', abort));
  });
}

/**
 * Notices that the session a request went with has ended, by its 401. Something in front of the
 * server can answer one too, which says nothing about the session (docs/sync.md, "Whose answer it
 * is"): that rejects as `fetch` does when the server cannot be reached. For every request, also one
 * that goes around `compatibleFetch`: an app the server has outgrown hears of an ended session only
 * from version discovery, since the protocol gate answers its other requests first.
 */
export async function observeSignedOut(
  response: Response,
  headers: Headers,
  signal?: AbortSignal | null,
) {
  if (response.status !== 401) return;
  // Asked too before the first check has told whose it can be: any server answers the question.
  const isOwn = marksAnswers === false || response.headers.has(API_PROTOCOL_HEADER);
  if (!isOwn && !(await unlessCalledOff(hasSessionEnded(headers.get('authorization')), signal))) {
    // The next request asks first whether the server is there.
    checkedUntil = 0;
    // Left unread, it could keep one of the browser's few connections to the server busy.
    await response.body?.cancel();
    throw new ProxySignInError('Something in front of the server asks for a sign-in');
  }
  noteRefusal(headers);
}

export const compatibleFetch: typeof fetch = (input, init) => gatedFetch(input, init);

/** Sends a change of the user's, which the outbox may have to send again (`watchChangesSent`). */
export const sendChange: typeof fetch = (input, init) =>
  gatedFetch(input, init, (...request) => {
    // Only here: the check before this can take ten seconds.
    if (isHeldNow()) throw new ChangeHeldError();
    changesSent += 1;
    return fetch(...request);
  });

async function gatedFetch(
  input: Parameters<typeof fetch>[0],
  init?: RequestInit,
  send: typeof fetch = (...request) => fetch(...request),
) {
  await ensureCompatible();
  const headers = headersOf(input, init);
  headers.set(API_PROTOCOL_HEADER, String(API_PROTOCOL_VERSION));
  const response = await send(input, { ...init, headers });
  const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
  await observeSignedOut(response, headers, signal);
  // Something else answered, as a proxy does while the server restarts. The next request asks first
  // whether the server is there: if not, it is offline, and nothing blocks its changes.
  if (!response.ok && !mayBeOwnAnswer(response)) checkedUntil = 0;
  await observeProtocolResponse(response);
  return response;
}

/**
 * Each attempt carries the token this device holds when it is sent: Electric works its headers
 * out once per call, and a retry with a replaced token would only be refused again. Never the
 * browser's cookie: that is whichever account signed in last, whose rows would end up in this
 * account's copy.
 */
function asThisAccount(input: Parameters<typeof fetch>[0], init?: RequestInit): RequestInit {
  const headers = headersOf(input, init);
  const token = getAuthToken();
  if (token && headers.has('authorization')) headers.set('authorization', `Bearer ${token}`);
  return { ...init, headers, credentials: 'omit' };
}

function pause(ms: number, signal?: AbortSignal | null) {
  return new Promise<void>((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', abort, { once: true });
  });
}

function waitForSync(ready: () => boolean, signal?: AbortSignal | null) {
  return new Promise<void>((resolve, reject) => {
    const finish = () => {
      unsubscribe();
      signal?.removeEventListener('abort', finish);
      if (signal?.aborted) reject(signal.reason);
      else resolve();
    };
    const unsubscribe = subscribeToSyncStatus(() => {
      if (ready()) finish();
    });
    signal?.addEventListener('abort', finish, { once: true });
    if (ready() || signal?.aborted) finish();
  });
}

/** Sends a table's request, and notices one that is held after a proxy had refused the last. */
const tableFetch = (table: string, input: Parameters<typeof fetch>[0], init: RequestInit) =>
  gatedFetch(input, init, async (...request) => {
    askedTables.add(table);
    if (!refusedTables.has(table)) return fetch(...request);
    // For the request alone: the check before it and the question about the session take a while too.
    const timer = setTimeout(() => noteLetThrough(table), LET_THROUGH_MS);
    try {
      return await fetch(...request);
    } finally {
      clearTimeout(timer);
    }
  });

/** An error that says when to come back, as the server's own does while it restores a backup. */
const saysWhen = ({ status, headers }: Response) =>
  (status === 429 || status >= 500) && headers.has('retry-after');

/** What Electric's client handles without giving up: a new log (409), and what it tries again. */
const recoverable = (status: number) => status === 409 || status === 429 || status >= 500;

/**
 * The whole answer, once it is clear that Electric gave it and that all of it arrived. Electric's
 * client ends the stream for good over another 4xx, an answer without its headers or one cut off
 * halfway, and a proxy, a captive portal or a lost connection gives those. It tries again after
 * an error.
 */
async function shapeAnswer(response: Response, table: string) {
  if (!response.ok) {
    if (recoverable(response.status)) return response;
    throw new Error(`A shape was answered with ${response.status}`);
  }
  if (!response.headers.has('electric-handle')) throw new Error('Not an answer from Electric');
  const body = await response.text();
  // The server answers again. A write still waiting says so itself once it has tried, unless it is
  // known to be blocked, and an event says when the device has a connection.
  const { pending, blocked } = getSyncStatus();
  if (navigator.onLine && (pending === 0 || blocked)) updateSyncStatus({ offline: false });
  tableIsBack(table);
  return new Response(body || null, response);
}

/**
 * Keep Electric's stream alive but idle; its default handling terminates on a 426.
 *
 * After a failure compatibility is checked again before the next request (`checkedUntil`). The
 * server answers that at once, which tells the other streams that it is back. A live shape request is
 * answered only when there are rows, or after 20 seconds, so `shapeFetch` makes the first after a
 * failure another one.
 */
export const compatibleShapeFetch: typeof fetch = async (input, init) => {
  const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
  const table = new URL(input instanceof Request ? input.url : input, location.href).pathname;
  for (;;) {
    signal?.throwIfAborted();
    await waitForSync(() => !getSyncStatus().signedOut, signal);
    try {
      // Never from the HTTP cache, whatever headers a server or proxy sent: a cached snapshot
      // counts as caught up and shows old rows as current (see `routes/shapes.ts`).
      const response = await tableFetch(table, input, {
        ...asThisAccount(input, init),
        cache: 'no-store',
      });
      refusedTables.delete(table);
      // Electric makes a 401 terminal. Keep its local collection alive until reauthentication:
      // a refused current token waits for sign-in above, and a token replaced meanwhile is
      // retried with the new one after a breath.
      if (response.status === 401) {
        await pause(1000, signal);
        continue;
      }
      if (response.status >= 500) noteAway(table);
      if (response.status >= 500 && !saysWhen(response)) checkedUntil = 0;
      return await shapeAnswer(response, table);
    } catch (error) {
      if (error instanceof CheckError && saysWhen(error.response))
        // Electric's client waits that long. Its body is not needed, and other streams share it.
        return new Response(null, error.response);
      if (!(error instanceof CompatibilityError)) {
        // The server could not be reached, or something else answered for it. Writes cannot say
        // so while the one ahead of them waits for this stream to bring it back (`pushWrites`).
        if (!signal?.aborted) {
          noteAway(table);
          if (error instanceof ProxySignInError) refusedTables.set(table, false);
          else refusedTables.delete(table);
          updateSyncStatus({ offline: true });
          checkedUntil = 0;
        }
        throw error;
      }
      await waitForSync(() => !getSyncStatus().incompatibility, signal);
    }
  }
};

/** How long the server may take over a table for `serverGivesRows`, after the check. */
const GIVES_ROWS_MS = 10_000;

/**
 * Whether the server would give this page the rows of a table now, for one whose own database is
 * silent. The check does not say so: a proxy can let it through and refuse the tables. Nor do the
 * tables, as a page asks for none before the device has said how far it has its rows. So this asks for
 * the table as a page without rows does, and leaves the answer unread.
 *
 * Rows end no "Offline" and tell of no return (`onServerBack`): the table's own request follows, and
 * does. A failure is noted as that request would (`noteFailedQuestion`).
 */
export async function serverGivesRows(shape: string) {
  const url = `${getServerUrl()}/api/shapes/${shape}?offset=-1`;
  const table = new URL(url, location.href).pathname;
  try {
    await checkCompatibility(true);
  } catch {
    return false;
  }
  const { incompatibility, signedOut } = getSyncStatus();
  if (incompatibility || signedOut) return false;
  const signal = AbortSignal.timeout(GIVES_ROWS_MS);
  try {
    const response = await compatibleFetch(url, {
      cache: 'no-store',
      credentials: 'omit',
      headers: { Authorization: `Bearer ${getAuthToken() ?? ''}` },
      signal,
    });
    await response.body?.cancel();
    if (response.ok && response.headers.has('electric-handle')) return true;
    if (response.status !== 401) noteFailedQuestion(table, response);
  } catch (error) {
    // One that is only slow has not failed.
    if (!signal.aborted && !(error instanceof CompatibilityError)) noteFailedQuestion(table, error);
  }
  return false;
}

/**
 * Notes that `serverGivesRows` was refused a table, or got something else than its rows. Nothing else
 * would say so for as long as the device is silent. Not once the table was asked for itself: that
 * tells, and a request that the server still holds from before would look like a return.
 */
function noteFailedQuestion(table: string, answer: unknown) {
  if (askedTables.has(table)) return;
  const status = answer instanceof Response ? answer.status : 0;
  if (status === 409 || status === 429) return;
  noteAway(table);
  if (status >= 500) return;
  if (answer instanceof ProxySignInError) refusedTables.set(table, false);
  updateSyncStatus({ offline: true });
}
