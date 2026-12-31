import { execFileSync } from 'node:child_process';
import { type APIRequestContext, expect, type Page, test } from './fixtures';
import {
  APP_LOAD_TIMEOUT,
  type Collection,
  createAccount,
  expectAgreement,
  openTags,
  SYNC_TIMEOUT,
  serverRows,
  shownRows,
  signUp,
  type TestAccount,
  tag,
} from './helpers';

// A page starts with the rows an earlier one saved, and asks the server only for what has changed since
// (docs/sync.md). Here nothing of the app is open while it changes.

/** Those whose rows the server chooses by the homes a user belongs to. */
const TABLES = [
  'homes',
  'tags',
  'trackers',
  'trackerTags',
  'completions',
  'reminders',
] as const satisfies readonly Collection[];

const keyOf = ({ id, trackerId, tagId }: Record<string, unknown>) =>
  String(id ?? `${trackerId}:${tagId}`);

const serverKeys = async (request: APIRequestContext, account: TestAccount, table: Collection) =>
  (await serverRows(request, account, table)).map(keyOf).sort();

type Keys = Record<(typeof TABLES)[number], string[]>;

/** Writes a row in each table of an account's home, and returns their keys and the home's. */
async function fill(request: APIRequestContext, account: TestAccount, name: string): Promise<Keys> {
  const { headers } = account;
  const post = async (path: string, data: object) =>
    expect((await request.post(`/api/${path}`, { headers, data })).status(), path).toBe(201);
  const [tagId, trackerId] = [crypto.randomUUID(), crypto.randomUUID()];
  const [completionId, reminderId] = [crypto.randomUUID(), crypto.randomUUID()];
  await post('tags', { id: tagId, name, icon: null, color: null, position: 'a0' });
  await post('trackers', {
    id: trackerId,
    name,
    notes: null,
    primaryTagId: null,
    scheduleType: 'relative',
    schedule: { every: 14, unit: 'day' },
    leadDays: null,
    escalation: 'standard',
    priority: 'normal',
    durationMinutes: null,
    energy: null,
  });
  await post(`trackers/${trackerId}/tags`, { tagId });
  await post(`trackers/${trackerId}/completions`, {
    id: completionId,
    completedAt: '2026-11-01T12:00:00.000Z',
    timeKnown: true,
    completedOn: '2026-11-01',
    zone: 'UTC',
    initial: false,
    note: name,
  });
  await post('reminders', {
    id: reminderId,
    trackerId,
    kind: 'once',
    localAt: '2030-01-01T09:00',
    timeZone: 'UTC',
    setOn: '2026-11-01',
  });
  let homes: string[] = [];
  await expect
    .poll(async () => (homes = await serverKeys(request, account, 'homes')), {
      message: 'homes',
      timeout: SYNC_TIMEOUT,
    })
    .toHaveLength(1);
  return {
    homes,
    tags: [tagId],
    trackers: [trackerId],
    trackerTags: [keyOf({ trackerId, tagId })],
    completions: [completionId],
    reminders: [reminderId],
  };
}

const rename = async (
  request: APIRequestContext,
  { headers }: TestAccount,
  id: string,
  name: string,
) =>
  expect((await request.patch(`/api/tags/${id}`, { headers, data: { name } })).status()).toBe(200);

/** The keys of the rows in the page and in the device's database, by table. */
async function rows(page: Page) {
  const found: Record<string, { shown: string[]; saved: string[] }> = {};
  for (const table of TABLES) {
    const saved = await page.evaluate(async (id) => {
      const collections = await import(/* @vite-ignore */ '/src/lib/collections.ts');
      const { adapter } = collections[`${id}Collection`].config.persistence;
      return ((await adapter.scanRows(id)) as { key: string }[]).map(({ key }) => String(key));
    }, table);
    found[table] = { shown: (await shownRows(page, table)).map(keyOf).sort(), saved: saved.sort() };
  }
  return found;
}

/**
 * What `rows` finds once the page and the device have what the server gives the account. The server
 * streams a row a moment after it was written, so this waits until it gives all those `written`.
 */
async function rowsOf(request: APIRequestContext, account: TestAccount, written: Keys) {
  const found: Awaited<ReturnType<typeof rows>> = {};
  for (const table of TABLES) {
    let keys: string[] = [];
    await expect
      .poll(async () => (keys = await serverKeys(request, account, table)), {
        message: table,
        timeout: SYNC_TIMEOUT,
      })
      .toEqual(expect.arrayContaining(written[table]));
    found[table] = { shown: keys, saved: keys };
  }
  return found;
}

/** Notes from where on the page asks for each table. The first answer to `-1` is the whole table. */
function askedFrom(page: Page) {
  const asked: Record<string, string[]> = {};
  page.on('request', (request) => {
    const url = new URL(request.url());
    const table = url.pathname.match(/^\/api\/shapes\/(.+)$/)?.[1];
    if (table) asked[table] = [...(asked[table] ?? []), url.searchParams.get('offset') ?? ''];
  });
  return asked;
}

async function expectAllAsked(asked: Record<string, string[]>) {
  for (const table of TABLES)
    await expect
      .poll(() => asked[table]?.length ?? 0, { message: table, timeout: APP_LOAD_TIMEOUT })
      .toBeGreaterThan(1);
}

/**
 * Waits until all that the server has, with the rows `written`, is on the device, and leaves the
 * app, as closing it does.
 */
async function leave(page: Page, account: TestAccount, written: Keys) {
  const all = await rowsOf(page.request, account, written);
  await expect.poll(() => rows(page), { timeout: SYNC_TIMEOUT }).toEqual(all);
  await page.goto('about:blank');
}

test('a start asks only for what has changed since the last', async ({ page }) => {
  const account = await signUp(page);
  const written = await fill(page.request, account, 'Kitchen');
  await leave(page, account, written);
  // The second start goes on from what the first saved, though little of it had changed.
  for (const name of ['Pantry', 'Larder']) {
    await rename(page.request, account, written.tags[0]!, name);
    const asked = askedFrom(page);
    await page.goto('/');
    await openTags(page);
    await expect(tag(page, name)).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expectAllAsked(asked);
    await expectAgreement(page, account, [...TABLES]);
    await leave(page, account, written);
    for (const table of TABLES) expect(asked[table], `${name}: ${table}`).not.toContain('-1');
  }
});

/**
 * Runs SQL on this checkout's database: nothing in the app takes a user out of a home. Postgres can
 * hold back the last commit on a quiet server, so another follows, as `db/walNudge.ts` does.
 */
const sql = (statement: string) =>
  execFileSync(
    './scripts/dev.sh',
    [
      ...['psql', '-v', 'ON_ERROR_STOP=1', '-c', statement],
      ...['-c', "SELECT pg_logical_emit_message(true, 'bounce_nudge', '')"],
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );

/** Takes the page to the background or brings it back, as Electric's client is told of it. */
const setHidden = (page: Page, hidden: boolean) =>
  page.evaluate((hidden) => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: hidden });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);

test.describe('the rows of a home the user no longer belongs to', () => {
  test.skip(({ isMobile }) => isMobile, 'What the device keeps does not depend on the layout.');
  test.slow();

  /** A device with the rows of two homes. */
  async function visited(page: Page) {
    const account = await signUp(page);
    const kitchen = await fill(page.request, account, 'Kitchen');
    // From before: `serverRows` does not follow rows that move out.
    const own = await rowsOf(page.request, account, kitchen);
    const other = await createAccount(page.request);
    const boathouse = await fill(page.request, other, 'Boathouse');
    const [homeId] = boathouse.homes;
    const membership = `home_id = '${homeId}' AND user_id = '${account.user.id}'`;
    sql(`INSERT INTO home_members (home_id, user_id) VALUES ('${homeId}', '${account.user.id}')`);
    await expect
      .poll(async () => (await rows(page)).tags?.saved.length, { timeout: SYNC_TIMEOUT })
      .toBe(2);
    const both = { ...kitchen };
    // A reminder is its user's own, so the other user's stays out.
    for (const table of TABLES)
      if (table !== 'reminders') both[table] = [...kitchen[table], ...boathouse[table]];
    await leave(page, account, both);
    return { own, removeFromHome: () => sql(`DELETE FROM home_members WHERE ${membership}`) };
  }

  /** Opens the app in a tab that has gone on from the device's rows, those of both homes. */
  async function open(page: Page) {
    const asked = askedFrom(page);
    await page.goto('/');
    await openTags(page);
    await expect(tag(page, 'Boathouse')).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expectAllAsked(asked);
    for (const table of TABLES) expect(asked[table], table).not.toContain('-1');
  }

  async function expectGone(page: Page, own: Awaited<ReturnType<typeof rowsOf>>) {
    await expect.poll(() => rows(page), { timeout: SYNC_TIMEOUT }).toEqual(own);
    await expect(tag(page, 'Boathouse')).toHaveCount(0);
  }

  test('are gone at the next start, when that happened with the app closed', async ({ page }) => {
    const { own, removeFromHome } = await visited(page);
    removeFromHome();
    await page.goto('/');
    await openTags(page);
    await expect(tag(page, 'Kitchen')).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expectGone(page, own);

    // And that start left the device with rows to go on from.
    await page.goto('about:blank');
    const asked = askedFrom(page);
    await page.goto('/');
    await expectAllAsked(asked);
    await expect.poll(() => rows(page), { timeout: SYNC_TIMEOUT }).toEqual(own);
    for (const table of TABLES) expect(asked[table], table).not.toContain('-1');
  });

  test('go from a page that had gone on from saved rows', async ({ page }) => {
    const { own, removeFromHome } = await visited(page);
    await open(page);
    removeFromHome();
    await expect(tag(page, 'Boathouse')).toHaveCount(0, { timeout: SYNC_TIMEOUT });
    await expectGone(page, own);
  });

  test('go from a tab that is hidden just as it hears of that', async ({ page }) => {
    const { own, removeFromHome } = await visited(page);
    // Electric calls off its requests then, also the one whose answer is in and not yet used.
    await page.addInitScript(() => {
      const read = Response.prototype.text;
      Response.prototype.text = async function () {
        const body = await read.call(this);
        if (this.url.includes('/api/shapes/tags') && /"event":\s*"move-out"/.test(body)) {
          Response.prototype.text = read;
          Object.defineProperty(document, 'hidden', { configurable: true, value: true });
          document.dispatchEvent(new Event('visibilitychange'));
        }
        return body;
      };
    });
    await open(page);
    removeFromHome();
    await page.waitForFunction(() => document.hidden, undefined, { timeout: SYNC_TIMEOUT });
    // Time for the tab to use the answer, if it does.
    await page.waitForTimeout(500);
    await setHidden(page, false);
    await expectGone(page, own);
  });

  test('go from a hidden tab too, after another tab has saved that they are gone', async ({
    page,
    context,
  }) => {
    const { own, removeFromHome } = await visited(page);
    await open(page);
    const second = await context.newPage();
    await open(second);
    await setHidden(page, true);
    removeFromHome();
    await expectGone(second, own);
    expect((await rows(page)).tags?.shown).not.toEqual(own.tags?.shown);
    await setHidden(page, false);
    await expectGone(page, own);
    await expectGone(second, own);
  });
});
