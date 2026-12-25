import { Hono } from 'hono';
import type { AppEnv } from '../context';
import { env } from '../env';
import { requireUser } from '../lib/requireUser';

/** The homes the signed-in user belongs to, as a subquery on `$1`, their id. */
const MEMBER_HOMES = 'SELECT home_id FROM home_members WHERE user_id = $1';

/**
 * What clients may sync: an explicit column list per table, and the filter that keeps a
 * shape to rows in the user's homes (ADR 0002), and a reminder or settings row to its user's
 * own. Server-only columns, such as a reminder's `fire_at`, stay out. Electric needs the key
 * columns, so `home_id` is synced where it is one; devices drop it.
 */
export const SHAPES: Record<string, { table: string; columns: string[]; where: string }> = {
  homes: {
    table: 'homes',
    columns: ['id', 'time_zone', 'created_at', 'updated_at'],
    where: `id IN (${MEMBER_HOMES})`,
  },
  tags: {
    table: 'tags',
    columns: [
      'home_id',
      'id',
      'name',
      'parent_id',
      'icon',
      'color',
      'position',
      'created_at',
      'updated_at',
    ],
    where: `home_id IN (${MEMBER_HOMES})`,
  },
  trackers: {
    table: 'trackers',
    columns: [
      'home_id',
      'id',
      'name',
      'notes',
      'primary_tag_id',
      'schedule_type',
      'schedule',
      'lead_days',
      'escalation',
      'priority',
      'duration_minutes',
      'energy',
      'deleted_at',
      'created_at',
      'updated_at',
    ],
    where: `home_id IN (${MEMBER_HOMES})`,
  },
  trackerTags: {
    table: 'tracker_tags',
    columns: ['home_id', 'tracker_id', 'tag_id'],
    where: `home_id IN (${MEMBER_HOMES})`,
  },
  completions: {
    table: 'completions',
    columns: [
      'home_id',
      'id',
      'tracker_id',
      'completed_at',
      'time_known',
      'completed_on',
      'zone',
      'due_on',
      'outside_window',
      'initial',
      'kind',
      'note',
      'completed_by',
      'created_at',
    ],
    where: `home_id IN (${MEMBER_HOMES})`,
  },
  reminders: {
    table: 'reminders',
    columns: [
      'home_id',
      'id',
      'tracker_id',
      'user_id',
      'kind',
      'days_before',
      'time',
      'repeat_daily',
      'local_at',
      'time_zone',
      'set_on',
      'set_at',
      'snoozed_until',
      'snoozed_for',
      'fired_at',
      'created_at',
      'updated_at',
    ],
    where: `home_id IN (${MEMBER_HOMES}) AND user_id = $1`,
  },
  // The user's own row, which belongs to no home. Keyed by `user_id` alone.
  userSettings: {
    table: 'user_settings',
    columns: [
      'user_id',
      'show_home_freshness',
      'sound',
      'snooze_minutes',
      'reminder_times',
      'created_at',
      'updated_at',
    ],
    where: 'user_id = $1',
  },
};

/**
 * What a client may ask of its shape: where to resume it and how to wait for changes.
 * Electric's other parameters choose rows (`where`, `subset__*`), which is the server's call.
 */
const CLIENT_PARAMS = [
  'offset',
  'handle',
  'cursor',
  'live',
  'live_sse',
  'experimental_live_sse',
  'expired_handle',
  'log',
  'cache-buster',
];

const opening = new Map<string, Promise<unknown>>();

/** Much longer than a shape takes to build, and much shorter than Electric's 45 s. */
const TURN_WAIT_MS = 5000;

function settledWithin(promise: Promise<unknown>, ms: number) {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    promise
      .catch(() => {})
      .finally(() => {
        clearTimeout(timer);
        resolve();
      });
  });
}

/**
 * Runs `open` once earlier calls with the same key are done. Electric can miss a request that
 * reaches a shape another request is still building: it leaves it waiting for the snapshot to
 * start and answers 500 after 45 s. A call waits only so long for one that hangs, and one whose
 * client is gone by its turn is not made.
 */
export async function openInTurn<T>(key: string, signal: AbortSignal, open: () => Promise<T>) {
  const earlier = opening.get(key);
  const turn = earlier
    ? settledWithin(earlier, TURN_WAIT_MS).then(() => {
        signal.throwIfAborted();
        return open();
      })
    : open();
  opening.set(key, turn);
  try {
    return await turn;
  } finally {
    if (opening.get(key) === turn) opening.delete(key);
  }
}

/** What a pooled connection that Electric already closed fails with. */
const STALE_SOCKET_CODES = new Set(['ECONNRESET', 'EPIPE', 'UND_ERR_SOCKET']);

/** Longer than a closed connection takes to fail, and well within a turn (`TURN_WAIT_MS`). */
const STALE_WITHIN_MS = 1000;

function isStaleSocket(error: unknown) {
  // fetch's own error keeps the socket's in its cause, sometimes one level down.
  for (let cause = error, depth = 0; cause instanceof Error && depth < 4; depth++) {
    if ('code' in cause && STALE_SOCKET_CODES.has(String(cause.code))) return true;
    cause = cause.cause;
  }
  return false;
}

/**
 * Reads a shape from Electric, once more if the connection it went out on had been closed.
 * Electric closes idle connections on its own schedule, and a read sent as it does fails at
 * once. A shape read changes nothing, so it is safe to send again, unless its `client` is gone.
 * One that fails later had reached Electric, and the next in turn may be building the shape by
 * then, so it is not.
 */
export async function fetchShape(url: URL, client: AbortSignal, init?: RequestInit) {
  const sent = performance.now();
  try {
    return await fetch(url, init);
  } catch (error) {
    const atOnce = performance.now() - sent < STALE_WITHIN_MS;
    if (client.aborted || !atOnce || !isStaleSocket(error)) throw error;
    return fetch(url, init);
  }
}

/**
 * Auth proxy in front of Electric. Clients never talk to Electric directly;
 * the server decides which table and rows each user can sync.
 */
export const shapeRoutes = new Hono<AppEnv>()
  .use(async (c, next) => {
    await next();
    // Electric answers as if for a CDN, and a browser would keep its responses too. A reload
    // then restarts the shape from a snapshot cached days ago, which counts as caught up until
    // the log replays, so the app shows old rows as current. They are one user's rows besides.
    // Devices keep their own copy (Throw's ADR 0002); the HTTP cache adds nothing.
    c.res.headers.set('cache-control', 'no-store');
    // For a cache in front of the server that is set to ignore `no-store`.
    c.res.headers.set('vary', 'cookie, authorization');
  })
  .use(requireUser)
  .get('/:shape', async (c) => {
    const name = c.req.param('shape');
    const shape = Object.hasOwn(SHAPES, name) ? SHAPES[name] : null;
    if (!shape) return c.json({ error: 'Shape not found' }, 404);
    const user = c.get('user')!;
    const incoming = new URL(c.req.url);
    const upstream = new URL('/v1/shape', env.ELECTRIC_URL);

    for (const [key, value] of incoming.searchParams) {
      if (CLIENT_PARAMS.includes(key)) upstream.searchParams.set(key, value);
    }
    upstream.searchParams.set('table', shape.table);
    upstream.searchParams.set('columns', shape.columns.join(','));
    upstream.searchParams.set('where', shape.where);
    upstream.searchParams.set('params[1]', user.id);
    if (env.ELECTRIC_SECRET) upstream.searchParams.set('secret', env.ELECTRIC_SECRET);

    // Only a read from the start can build a shape, for the first of the user's devices and
    // tabs to open it. One that has started runs to its end, or the next would reach the shape
    // it left half built.
    const { signal } = c.req.raw;
    let response: Response;
    try {
      response = await (upstream.searchParams.get('offset') === '-1'
        ? openInTurn(`${user.id}/${name}`, signal, () => fetchShape(upstream, signal))
        : fetchShape(upstream, signal, { signal }));
    } catch (error) {
      // Nobody is left to answer: the tab closed, or stopped waiting.
      if (signal.aborted) return new Response(null, { status: 499 });
      throw error;
    }
    // Electric refuses the server, not the user, whose device would take its 401 for the end of
    // the session.
    if (response.status === 401 || response.status === 403) {
      await response.body?.cancel();
      console.error(
        `Electric refused the server with ${response.status}. Is ELECTRIC_SECRET its own?`,
      );
      return c.json({ error: 'The server cannot read from Electric' }, 502);
    }
    const headers = new Headers(response.headers);
    // fetch already decoded the body, so these no longer describe it.
    headers.delete('content-encoding');
    headers.delete('content-length');
    return new Response(response.body, { status: response.status, headers });
  });
