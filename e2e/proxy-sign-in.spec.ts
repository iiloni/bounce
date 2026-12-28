import { expect, type Page, type Route, test } from './fixtures';
import {
  APP_LOAD_TIMEOUT,
  addTag,
  type Collection,
  expectAgreement,
  expectTags,
  openTags,
  queuedCount,
  SYNC_TIMEOUT,
  serverRows,
  signedOut,
  signUp,
  syncStatus,
  tag,
} from './helpers';

// Something in front of the server can answer 401, which says nothing about the session
// (docs/sync.md, "Whose answer it is").

const signInPage = {
  status: 401,
  contentType: 'text/html',
  headers: { 'WWW-Authenticate': 'Bearer' },
  body: '<html><h1>401 Authorization Required</h1>nginx</html>',
};

const rename = (page: Page, id: string, name: string) =>
  page.evaluate(
    async ({ id, name }) => {
      const { updateTag } = await import(/* @vite-ignore */ '/src/lib/tags.ts');
      updateTag(id, { name });
    },
    { id, name },
  );

/** Has the outbox try again now, as returning to the app does, rather than after its wait. */
const retry = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('online')));

/** An account with a tag on the server and the device, and the tag's id. */
async function withTag(page: Page) {
  const account = await signUp(page);
  await addTag(page, 'Kitchen');
  await expectAgreement(page, account, ['tags']);
  const [row] = await serverRows(page.request, account, 'tags');
  return { account, id: String(row?.id) };
}

test('a proxy that asks for a sign-in reads as offline until it lets the app through', async ({
  page,
}) => {
  const { account, id } = await withTag(page);
  let refusing = true;
  let sent = 0;
  await page.route('**/api/**', (route) => {
    if (!refusing) return route.fallback();
    if (route.request().method() === 'PATCH') sent += 1;
    return route.fulfill(signInPage);
  });
  await rename(page, id, 'Pantry');
  await expect(syncStatus(page)).toHaveText('Offline · 1 unsaved');
  // Each try ends at the check before it, so the change is not sent over and over.
  for (let tries = 0; tries < 3; tries += 1) {
    const check = page.waitForResponse('**/api/compatibility');
    await retry(page);
    await check;
  }
  expect(sent).toBeLessThanOrEqual(1);
  await expect(syncStatus(page)).toHaveText('Offline · 1 unsaved');
  await expect(tag(page, 'Pantry')).toBeVisible();

  // By itself, as soon as the app hears that the server is back.
  refusing = false;
  await expectTags(page, account, ['Pantry']);
  await expect(syncStatus(page)).toHaveCount(0, { timeout: SYNC_TIMEOUT });
});

test('a change that a proxy answers with a 401 is kept and sent later', async ({ page }) => {
  const { account, id } = await withTag(page);
  let refusing = true;
  let sent = 0;
  await page.route(`**/api/tags/${id}`, (route) => {
    if (!refusing) return route.fallback();
    sent += 1;
    return route.fulfill(signInPage);
  });
  await rename(page, id, 'Pantry');
  await expect.poll(() => sent).toBeGreaterThanOrEqual(1);
  // Neither signed out nor blocked.
  await expect(syncStatus(page)).toHaveText('Offline · 1 unsaved');
  await retry(page);
  await expect.poll(() => sent).toBeGreaterThanOrEqual(2);
  await expect(syncStatus(page)).toHaveText('Offline · 1 unsaved');
  expect(await queuedCount(page)).toBe(1);
  await expect(tag(page, 'Pantry')).toBeVisible();

  refusing = false;
  await retry(page);
  await expectTags(page, account, ['Pantry']);
  await expect(syncStatus(page)).toHaveCount(0, { timeout: SYNC_TIMEOUT });
});

for (const [what, url] of [
  ['the tables, though the check gets through,', '**/api/shapes/**'],
  // Version discovery is then answered before the app knows that the server marks its answers.
  ['everything', '**/api/**'],
] as const) {
  test(`an app that opens while a proxy refuses ${what} is offline with its rows`, async ({
    page,
  }) => {
    test.slow();
    const { account, id } = await withTag(page);
    let refusing = true;
    let refused = 0;
    await page.route(url, (route) => {
      if (!refusing) return route.fallback();
      refused += 1;
      return route.fulfill(signInPage);
    });
    await page.reload();
    await expect(syncStatus(page)).toHaveText('Offline', { timeout: APP_LOAD_TIMEOUT });
    await openTags(page);
    await expect(tag(page, 'Kitchen')).toBeVisible();
    // It goes on asking, and stays so.
    const before = refused;
    await expect.poll(() => refused, { timeout: 30_000 }).toBeGreaterThan(before + 5);
    await expect(syncStatus(page)).toHaveText('Offline');

    refusing = false;
    await expect(syncStatus(page)).toHaveCount(0, { timeout: SYNC_TIMEOUT });
    await rename(page, id, 'Pantry');
    await expectTags(page, account, ['Pantry']);
  });
}

/**
 * Keeps the device from saying how far it has any of the account's rows, as a very slow one does, until
 * released: another page holds the locks that this takes (`saveInOrder` in `lib/localStore.ts`).
 */
async function silenceDevice(page: Page, userId: string) {
  const holder = await page.context().newPage();
  await holder.route('**/holder', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }),
  );
  await holder.goto(new URL('/holder', page.url()).href);
  const tables: Collection[] = [
    'homes',
    'tags',
    'trackers',
    'trackerTags',
    'completions',
    'reminders',
    'userSettings',
  ];
  await holder.evaluate(
    (names) =>
      Promise.all(
        names.map(
          (name) =>
            new Promise<void>((held) => {
              void navigator.locks.request(name, () => {
                held();
                return new Promise(() => {});
              });
            }),
        ),
      ),
    tables.map((table) => `bounce-${userId}:${table}:save`),
  );
  // Closing the page lets go of the locks.
  return () => holder.close();
}

test('a slow device shows its own rows in the end while a proxy refuses the tables', async ({
  page,
}) => {
  test.slow();
  const { account, id } = await withTag(page);
  let refusing = true;
  await page.route('**/api/shapes/**', (route) =>
    refusing ? route.fulfill(signInPage) : route.fallback(),
  );
  const release = await silenceDevice(page, account.user.id);
  await page.reload();
  // Ten seconds in, the page asks whether the server gives the rows instead.
  await expect(syncStatus(page)).toHaveText('Offline', { timeout: APP_LOAD_TIMEOUT });
  await expect(tag(page, 'Kitchen')).toHaveCount(0);
  await release();
  await expect(tag(page, 'Kitchen')).toBeVisible();
  await expect(syncStatus(page)).toHaveText('Offline');

  refusing = false;
  await expect(syncStatus(page)).toHaveCount(0, { timeout: SYNC_TIMEOUT });
  await rename(page, id, 'Pantry');
  await expectTags(page, account, ['Pantry']);
});

test('a slow device’s page takes its rows from the server where no proxy refuses them', async ({
  page,
}) => {
  test.slow();
  const { account } = await withTag(page);
  const release = await silenceDevice(page, account.user.id);
  await page.reload();
  await expect(tag(page, 'Kitchen')).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
  await expect(syncStatus(page)).toHaveCount(0);
  await release();
});

test('an app is online again soon after a proxy lets its tables through, though nothing changes', async ({
  page,
}) => {
  test.slow();
  await withTag(page);
  let passing: 'none' | 'all but tags' | 'all' = 'none';
  let tagsRefused = 0;
  await page.route('**/api/shapes/**', (route) => {
    const isTags = new URL(route.request().url()).pathname.endsWith('/tags');
    // The server answers no request for a table in which nothing changes, for some 20 seconds. In
    // development it is not asked to hold one, so here none is ever answered.
    if (passing === 'all' || (passing === 'all but tags' && !isTags)) return;
    if (isTags) tagsRefused += 1;
    return route.fulfill(signInPage);
  });
  await expect(syncStatus(page)).toHaveText('Offline', { timeout: SYNC_TIMEOUT });
  await expect.poll(() => tagsRefused, { timeout: 30_000 }).toBeGreaterThan(0);

  passing = 'all but tags';
  const before = tagsRefused;
  await expect.poll(() => tagsRefused, { timeout: 60_000 }).toBeGreaterThan(before + 2);
  await expect(syncStatus(page)).toHaveText('Offline');

  // The tables wait at most ten seconds between tries, and two more tell that one is held.
  passing = 'all';
  await expect(syncStatus(page)).toHaveCount(0, { timeout: 18_000 });
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('a session that has ended is noticed behind a proxy with a 401 page of its own', async ({
  page,
}) => {
  const { account, id } = await withTag(page);
  const putPageOver = async (route: Route) => {
    const response = await route.fetch();
    await (response.status() === 401 ? route.fulfill(signInPage) : route.fulfill({ response }));
  };
  await page.route('**/api/**', putPageOver);
  const ended = await page.request.post('/api/auth/sign-out', {
    headers: { ...account.headers, Origin: new URL(page.url()).origin },
    data: {},
  });
  expect(ended.ok()).toBeTruthy();
  await rename(page, id, 'Pantry');
  await expect(signedOut(page)).toBeVisible();
  await expect(syncStatus(page)).toHaveText('Signed out · 1 unsaved');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('the admin pages wait for a proxy that asks for a sign-in, rather than close', async ({
  page,
}) => {
  await page.goto('/login');
  await page.getByLabel('Email').fill('admin@example.com');
  await page.getByLabel('Password').fill('adminadmin');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).not.toHaveURL(/login/, { timeout: APP_LOAD_TIMEOUT });
  let refusing = true;
  await page.route(/\/api\/(admin|auth)\//, (route) =>
    refusing ? route.fulfill(signInPage) : route.fallback(),
  );
  await page.goto('/settings/admin/users');
  await expect(page.getByText('Connect to the server to open the admin pages.')).toBeVisible({
    timeout: APP_LOAD_TIMEOUT,
  });
  refusing = false;
  const users = page.getByRole('list', { name: 'Users' });
  await expect(users.getByRole('listitem').first()).toBeVisible({ timeout: APP_LOAD_TIMEOUT });

  // Once open, they stay so.
  refusing = true;
  const asked = page.waitForResponse('**/api/auth/get-session**');
  await page.evaluate(async () => {
    const { authClient } = await import(/* @vite-ignore */ '/src/lib/auth.ts');
    authClient.$store.notify('$sessionSignal');
  });
  expect((await asked).status()).toBe(401);
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(/\/settings\/admin\/users$/);
  await expect(users).toBeVisible();
});
