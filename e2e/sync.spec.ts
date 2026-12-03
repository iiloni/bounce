import { expect, type Page, test } from '@playwright/test';
import { API_PROTOCOL_VERSION } from '../packages/shared/src/protocol.ts';
import {
  APP_LOAD_TIMEOUT,
  addCategory,
  category,
  deleteCategory,
  disconnect,
  endSession,
  expectCategories,
  expectStored,
  newSession,
  openCategories,
  openHomeOf,
  renameCategory,
  SYNC_TIMEOUT,
  shapeRows,
  signIn,
  signUp,
  syncStatus,
  watchWrites,
} from './helpers';

test('what was synced is read offline, and what is written there arrives once', async ({
  page,
  context,
}) => {
  const account = await signUp(page, 'Europe/Lisbon');
  await addCategory(page, 'Kitchen');
  await expectCategories(page, account, ['Kitchen']);
  await expect(syncStatus(page)).toHaveCount(0);
  await expectStored(page, 'homes', 1);
  await expectStored(page, 'categories', 1);

  const reconnect = await disconnect(context);
  await page.reload();
  await openHomeOf(page, account);
  await expect(category(page, 'Kitchen')).toBeVisible();

  await addCategory(page, 'Garden');
  await expect(syncStatus(page)).toHaveText('Offline · 1 unsaved');
  // The queue is on the device, not in the page.
  await page.reload();
  await expect(category(page, 'Kitchen')).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
  await expect(category(page, 'Garden')).toBeVisible();
  await expect(syncStatus(page)).toHaveText('Offline · 1 unsaved');

  await reconnect();
  await expectCategories(page, account, ['Garden', 'Kitchen']);
  await expect(syncStatus(page)).toHaveCount(0);
  await page.reload();
  await expect(category(page, 'Garden')).toHaveCount(1, { timeout: APP_LOAD_TIMEOUT });
  await expect(category(page, 'Kitchen')).toHaveCount(1);
  await expectCategories(page, account, ['Garden', 'Kitchen']);
});

test('a change is the device’s to keep before it is on screen', async ({ page, context }) => {
  const account = await signUp(page);
  const reconnect = await disconnect(context);
  // A page killed right after this has nothing left to do.
  const asked = await page.evaluate(async () => {
    const { createCategory } = await import(/* @vite-ignore */ '/src/lib/categories.ts');
    const put = IDBObjectStore.prototype.put;
    let puts = 0;
    IDBObjectStore.prototype.put = function (...values) {
      puts += 1;
      return put.apply(this, values);
    };
    createCategory('Kitchen');
    return { puts, shown: document.body.innerText.includes('Kitchen') };
  });
  expect(asked).toEqual({ puts: 1, shown: false });
  await page.close();

  const next = await context.newPage();
  await next.goto('/settings/categories');
  await expect(category(next, 'Kitchen')).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
  await reconnect();
  await expectCategories(next, account, ['Kitchen']);
});

test('creating, renaming and deleting a category offline arrive in that order', async ({
  page,
  context,
}) => {
  const account = await signUp(page);
  const reconnect = await disconnect(context, '**/api/categories**');
  await addCategory(page, 'Draft');
  await renameCategory(page, 'Draft', 'Better draft');
  await deleteCategory(page, 'Better draft');
  await addCategory(page, 'Garage');
  await renameCategory(page, 'Garage', 'Workshop');
  await expect(syncStatus(page)).toHaveText('Offline · 5 unsaved');
  await page.reload();
  await expect(category(page, 'Workshop')).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
  await expect(category(page, 'Better draft')).toHaveCount(0);

  await expect(syncStatus(page)).toHaveText('Offline · 5 unsaved');
  const writes = watchWrites(context);
  await reconnect();
  await expectCategories(page, account, ['Workshop']);
  await expect(syncStatus(page)).toHaveCount(0);
  const order = writes.map(({ what }) => what);
  // The first may have been tried once more while it was cut off.
  expect(order.slice(order.lastIndexOf('POST Draft'))).toEqual([
    'POST Draft',
    'PATCH Better draft',
    'DELETE',
    'POST Garage',
    'PATCH Workshop',
  ]);
});

test('a write whose answer was lost is sent again, and lands once', async ({ page, context }) => {
  const account = await signUp(page);
  const writes = watchWrites(context);
  // Every kind of write reaches the server, which commits it, and its answer never comes back.
  const lost = new Set<string>();
  await context.route('**/api/categories**', async (route) => {
    const method = route.request().method();
    if (lost.has(method)) return route.continue();
    lost.add(method);
    await route.fetch();
    await route.abort('connectionreset');
  });
  await addCategory(page, 'Kitchen');
  await addCategory(page, 'Garden');
  await renameCategory(page, 'Kitchen', 'Pantry');
  await deleteCategory(page, 'Garden');
  await expectCategories(page, account, ['Pantry']);
  // The last answer lost is retried after the server already has the change.
  await expect
    .poll(() => writes.map(({ what }) => what), { timeout: SYNC_TIMEOUT })
    .toEqual([
      'POST Kitchen',
      'POST Kitchen',
      'POST Garden',
      'PATCH Pantry',
      'PATCH Pantry',
      'DELETE',
      'DELETE',
    ]);
  await expect(syncStatus(page)).toHaveCount(0);
  await expect(category(page, 'Pantry')).toHaveCount(1);
  await expect(category(page, 'Garden')).toHaveCount(0);
});

test('a write the server refuses is reported and undone, without holding up the rest', async ({
  page,
  context,
}) => {
  const account = await signUp(page);
  await addCategory(page, 'Kitchen');
  await expectCategories(page, account, ['Kitchen']);
  const [kitchen] = await shapeRows(page.request, 'categories', account);

  const reconnect = await disconnect(context);
  await addCategory(page, 'Garden');
  await renameCategory(page, 'Kitchen', 'Pantry');
  await addCategory(page, 'Attic');
  // Another device deletes the category this one is renaming.
  const deleted = await page.request.delete(`/api/categories/${kitchen?.id}`, {
    headers: account.headers,
  });
  expect(deleted.ok()).toBeTruthy();

  await reconnect();
  await expect(page.getByText('A change could not be saved')).toBeVisible({
    timeout: SYNC_TIMEOUT,
  });
  await expect(page.getByText('It was deleted on another device.')).toBeVisible();
  await expectCategories(page, account, ['Attic', 'Garden']);
  await expect(syncStatus(page)).toHaveCount(0);
  for (const name of ['Pantry', 'Kitchen']) await expect(category(page, name)).toHaveCount(0);
  for (const name of ['Garden', 'Attic']) await expect(category(page, name)).toBeVisible();
});

test('a connection that drops under an open page resumes without a reload', async ({
  page,
  context,
}) => {
  const account = await signUp(page);
  await expectStored(page, 'homes', 1);
  // The development server sends each page's code as it is opened.
  await openCategories(page);
  await context.setOffline(true);
  await expect(syncStatus(page)).toHaveText('Offline');
  await addCategory(page, 'Kitchen');
  await addCategory(page, 'Garden');
  await expect(syncStatus(page)).toHaveText('Offline · 2 unsaved');
  await context.setOffline(false);
  await expectCategories(page, account, ['Garden', 'Kitchen']);
  await expect(syncStatus(page)).toHaveCount(0);
});

test('rows keep arriving after something else answered for the server', async ({ page }) => {
  const account = await signUp(page);
  await openCategories(page);
  let answered = 0;
  // What a proxy in front of it says during a deploy, and then a captive portal.
  await page.route('**/api/shapes/**', async (route) => {
    answered += 1;
    if (answered % 2) await route.fulfill({ status: 403, body: 'Forbidden' });
    else await route.fulfill({ contentType: 'text/html', body: '<html>Sign in</html>' });
  });
  await expect.poll(() => answered, { timeout: SYNC_TIMEOUT }).toBeGreaterThan(5);
  await page.unroute('**/api/shapes/**');
  const added = await page.request.post('/api/categories', {
    headers: account.headers,
    data: { id: crypto.randomUUID(), name: 'Kitchen', icon: null, color: null, position: 'a0' },
  });
  expect(added.ok()).toBeTruthy();
  await expect(category(page, 'Kitchen')).toBeVisible({ timeout: SYNC_TIMEOUT });
});

const newer = { min: API_PROTOCOL_VERSION + 1, max: API_PROTOCOL_VERSION + 1 };

test('a server that speaks another protocol gets no writes, and loses none', async ({
  page,
  context,
}) => {
  const account = await signUp(page);
  await context.route('**/api/compatibility', (route) => route.fulfill({ json: newer }));
  await page.reload();
  const notice = page.getByRole('alert').filter({ hasText: 'older than the Bounce server' });
  await expect(notice).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
  const writes = watchWrites(context);
  await addCategory(page, 'Kitchen');
  await expect(syncStatus(page)).toHaveText('Update the app to sync · 1 unsaved');
  await page.reload();
  await expect(category(page, 'Kitchen')).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
  await expect(notice).toBeVisible();
  // Longer than a first retry would take.
  await page.waitForTimeout(3000);
  expect(writes).toEqual([]);

  await context.unroute('**/api/compatibility');
  await notice.getByRole('button', { name: 'Reload' }).click();
  await expectCategories(page, account, ['Kitchen']);
  await expect(notice).toHaveCount(0);
  await expect(syncStatus(page)).toHaveCount(0);
});

test('a server upgraded under an open page pauses the queue, and its return resumes it', async ({
  page,
  context,
}) => {
  const account = await signUp(page);
  await expectStored(page, 'homes', 1);
  const error = { code: 'INCOMPATIBLE_PROTOCOL', error: 'Update required', protocol: newer };
  await context.route('**/api/categories', (route) => route.fulfill({ status: 426, json: error }));
  await addCategory(page, 'Kitchen');
  await expect(syncStatus(page)).toHaveText('Update the app to sync · 1 unsaved');
  await addCategory(page, 'Garden');
  await expect(syncStatus(page)).toHaveText('Update the app to sync · 2 unsaved');

  await context.unroute('**/api/categories');
  // As `watchUpdates` does when the page is returned to.
  await page.evaluate(async () => {
    const { checkCompatibility } = await import(/* @vite-ignore */ '/src/lib/compatibility.ts');
    await checkCompatibility(true);
  });
  await expectCategories(page, account, ['Garden', 'Kitchen']);
  await expect(syncStatus(page)).toHaveCount(0);
});

test('a tab carries on once another has signed the account in again', async ({ page, context }) => {
  const account = await signUp(page);
  const second = await context.newPage();
  await second.goto('/');
  await openHomeOf(second, account);
  await endSession(page.request, account);
  const notice = (tab: Page) =>
    tab.getByRole('alert').filter({ hasText: 'Your session has ended.' });
  for (const tab of [page, second])
    await expect(notice(tab)).toBeVisible({ timeout: SYNC_TIMEOUT });

  // As a password change does: the new token replaces the old one in its place.
  const again = await newSession(page.request, account);
  await page.evaluate((token) => localStorage.setItem('bounce-auth-token', token), again.token);
  await expect(notice(second)).toHaveCount(0);
  await addCategory(second, 'Kitchen');
  await expectCategories(second, again, ['Kitchen']);
});

test('an ended session keeps the queue until the same account signs in again', async ({
  page,
  context,
}) => {
  const account = await signUp(page);
  await addCategory(page, 'Kitchen');
  await expectCategories(page, account, ['Kitchen']);
  await expectStored(page, 'categories', 1);
  await endSession(page.request, account);
  const notice = page.getByRole('alert').filter({ hasText: 'Your session has ended.' });
  await expect(notice).toBeVisible({ timeout: SYNC_TIMEOUT });
  await addCategory(page, 'Garden');
  await expect(syncStatus(page)).toHaveText('Signed out · 1 unsaved');
  await page.reload();
  await expect(category(page, 'Garden')).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
  await expect(category(page, 'Kitchen')).toBeVisible();
  await expect(notice).toBeVisible();

  const writes = watchWrites(context);
  await notice.getByRole('button', { name: 'Sign in again' }).click();
  await expect(page).toHaveURL(/\/login\?redirect=/, { timeout: APP_LOAD_TIMEOUT });
  await signIn(page, account);
  await openHomeOf(page, account);
  await expect(category(page, 'Garden')).toBeVisible();
  // By itself, with the new session.
  await expect
    .poll(() => writes.map(({ what }) => what), { timeout: SYNC_TIMEOUT })
    .toEqual(['POST Garden']);
  expect(writes[0]?.token).not.toBe(account.token);
  await expect(syncStatus(page)).toHaveCount(0);
  await expect(notice).toHaveCount(0);
});

test('two devices editing one category keep both fields, and the last edit of the same one', async ({
  page,
  browser,
  isMobile,
}) => {
  test.skip(isMobile, 'Requests do not depend on the layout.');
  const account = await signUp(page);
  await addCategory(page, 'Kitchen');
  await expectCategories(page, account, ['Kitchen']);
  const [kitchen] = await shapeRows(page.request, 'categories', account);

  const other = await browser.newContext({ storageState: await page.context().storageState() });
  const tablet = await other.newPage();
  await tablet.goto('/settings/categories');
  await expect(category(tablet, 'Kitchen')).toBeVisible({ timeout: APP_LOAD_TIMEOUT });

  // The first device renames it offline. Meanwhile the other gives it a color and a name.
  const reconnect = await disconnect(page.context());
  await renameCategory(page, 'Kitchen', 'Pantry');
  const colored = await page.request.patch(`/api/categories/${kitchen?.id}`, {
    headers: account.headers,
    data: { color: 'orange' },
  });
  expect(colored.ok()).toBeTruthy();
  await renameCategory(tablet, 'Kitchen', 'Galley');
  await expectCategories(page, account, ['Galley']);

  // Its edit was made first and arrives last, so its name stands. The color is nobody else's.
  await reconnect();
  await expectCategories(page, account, ['Pantry']);
  await expect(category(tablet, 'Pantry')).toBeVisible({ timeout: SYNC_TIMEOUT });
  await expect(category(page, 'Pantry')).toBeVisible();
  expect(await shapeRows(page.request, 'categories', account)).toMatchObject([
    { id: kitchen?.id, name: 'Pantry', color: 'orange' },
  ]);
  await other.close();
});
