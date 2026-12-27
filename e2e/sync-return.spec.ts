import { expect, type Page, test } from './fixtures';
import {
  APP_LOAD_TIMEOUT,
  addTag,
  disconnect,
  expectTags,
  newSession,
  OWN_ANSWER,
  openTags,
  queuedCount,
  SYNC_TIMEOUT,
  signUp,
  syncStatus,
  watchWrites,
} from './helpers';

// The server goes away and comes back while the device keeps its connection, as when the server or
// its proxy restarts: no `online` event ends the outbox's wait (docs/sync.md, "Up").

/** How often the outbox has tried the first change in it. */
const tries = (page: Page, userId: string) =>
  page.evaluate(async (name) => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(name);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const values = await new Promise<string[]>((resolve, reject) => {
        const request = database.transaction('transactions').objectStore('transactions').getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const counts = values.map((value) => Number(JSON.parse(value).retryCount));
      return Math.max(0, ...counts);
    } finally {
      database.close();
    }
  }, `bounce-outbox-${userId}`);

test('changes are sent soon after the server is back, in the order they were made', async ({
  page,
  context,
}) => {
  test.slow();
  const account = await signUp(page);
  await openTags(page);
  const reconnect = await disconnect(context);
  await addTag(page, 'Kitchen');
  await addTag(page, 'Garden');
  await expect(syncStatus(page)).toHaveText('Offline · 2 unsaved');
  // By itself the outbox now waits another 16 seconds or more.
  await expect.poll(() => tries(page, account.user.id), { timeout: 60_000 }).toBe(5);

  const writes = watchWrites(context);
  await reconnect();
  // The tables wait at most ten seconds between tries, and here each is refused at once.
  await expect.poll(() => writes.length, { timeout: 13_000, intervals: [50] }).toBeGreaterThan(0);
  await expectTags(page, account, ['Garden', 'Kitchen']);
  expect(writes.map(({ what }) => what)).toEqual(['POST Kitchen', 'POST Garden']);
  await expect(syncStatus(page)).toHaveCount(0, { timeout: SYNC_TIMEOUT });
});

test('a change that the server fails on is not sent over and over while a table fails', async ({
  page,
  context,
  isMobile,
}) => {
  test.skip(isMobile, 'The outbox does not depend on the layout.');
  test.slow();
  const account = await signUp(page);
  await openTags(page);
  let asked = 0;
  // Every other time, so that it also gets through now and then.
  await context.route(/\/api\/shapes\/homes\b/, (route) => {
    asked += 1;
    return asked % 2 === 1 ? route.abort('connectionrefused') : route.fallback();
  });
  let fails = true;
  await context.route('**/api/tags', (route) =>
    fails
      ? route.fulfill({ status: 500, headers: OWN_ANSWER, json: { error: 'No database' } })
      : route.fallback(),
  );
  const writes = watchWrites(context);
  await addTag(page, 'Kitchen');
  await expect.poll(() => asked, { timeout: 60_000 }).toBeGreaterThanOrEqual(30);
  // By itself the outbox tries after 0, 1, 3, 7, 15 and 31 seconds, or a little later. The table
  // may add one for each half minute.
  expect(writes.length).toBeLessThanOrEqual(9);
  fails = false;
  await expectTags(page, account, ['Kitchen']);
});

test('a change that the server fails on is not sent over and over while it comes and goes', async ({
  page,
  context,
  isMobile,
}) => {
  test.skip(isMobile, 'The outbox does not depend on the layout.');
  test.slow();
  const account = await signUp(page);
  await openTags(page);
  let fails = true;
  const start = Date.now();
  await context.route('**/api/**', (route) => {
    // Away for every other second, for the check too.
    const isAway = fails && Math.floor((Date.now() - start) / 1000) % 2 === 1;
    if (isAway) return route.abort('connectionrefused');
    return fails && new URL(route.request().url()).pathname === '/api/tags'
      ? route.fulfill({ status: 500, headers: OWN_ANSWER, json: { error: 'No database' } })
      : route.fallback();
  });
  const writes = watchWrites(context);
  await addTag(page, 'Kitchen');
  await page.waitForTimeout(40_000);
  // By itself the outbox tries after 0, 1, 3, 7, 15 and 31 seconds, or a little later. The check and
  // the tables may each add one for each half minute.
  expect(writes.length).toBeLessThanOrEqual(10);
  fails = false;
  await expectTags(page, account, ['Kitchen']);
});

test('nothing is sent for an account that is signing out as the server comes back', async ({
  page,
  context,
  isMobile,
}) => {
  test.skip(isMobile, 'Signing out does not depend on the layout.');
  test.slow();
  const account = await signUp(page);
  await openTags(page);
  const reconnect = await disconnect(context);
  await addTag(page, 'Kitchen');
  // The outbox's own next try is far off.
  await expect.poll(() => tries(page, account.user.id), { timeout: 60_000 }).toBe(5);
  let finish = () => {};
  const held = new Promise<void>((resolve) => {
    finish = resolve;
  });
  await context.route('**/api/auth/sign-out', async (route) => {
    await held;
    await route.fallback();
  });
  const signingOut = page.waitForRequest('**/api/auth/sign-out');
  await page.evaluate(async () => {
    const { signOutCurrentAccount } = await import(/* @vite-ignore */ '/src/lib/accounts.ts');
    void signOutCurrentAccount();
  });
  await signingOut;
  const writes = watchWrites(context);
  await reconnect();
  await page.evaluate(async () => {
    const { checkCompatibility } = await import(/* @vite-ignore */ '/src/lib/compatibility.ts');
    await checkCompatibility(true);
  });
  await page.waitForTimeout(1500);
  finish();
  await expect(page.getByLabel('Email')).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
  expect(writes).toEqual([]);
  await expectTags(page, await newSession(page.request, account), []);
});

test('what waits is not sent while the account signs out, and goes at once if it stays', async ({
  page,
  context,
  isMobile,
}) => {
  test.skip(isMobile, 'Signing out does not depend on the layout.');
  const account = await signUp(page);
  await openTags(page);
  const other = await context.newPage();
  await other.goto('/login');
  // The first change is on its way, with the second behind it.
  let answer = () => {};
  const answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await context.route('**/api/tags', async (route) => {
    await answered;
    await route.fallback();
  });
  const writes = watchWrites(context);
  await addTag(page, 'Kitchen');
  await addTag(page, 'Garden');
  await expect.poll(() => queuedCount(page)).toBe(2);
  let end = () => {};
  const ended = new Promise<void>((resolve) => {
    end = resolve;
  });
  await context.route('**/api/auth/sign-out', async (route) => {
    await ended;
    await route.abort();
  });
  const signingOut = page.waitForRequest('**/api/auth/sign-out');
  await page.evaluate(async () => {
    const { signOutCurrentAccount } = await import(/* @vite-ignore */ '/src/lib/accounts.ts');
    void signOutCurrentAccount();
  });
  await signingOut;
  answer();
  await expectTags(other, account, ['Kitchen']);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForTimeout(1500);
  expect(writes.map(({ what }) => what)).toEqual(['POST Kitchen']);
  // What signing in again does in another tab.
  await other.evaluate((id) => {
    localStorage.removeItem(`bounce-account-removed:${id}`);
  }, account.user.id);
  await expect.poll(() => writes.map(({ what }) => what)).toEqual(['POST Kitchen', 'POST Garden']);
  await expectTags(other, account, ['Garden', 'Kitchen']);
  end();
});
