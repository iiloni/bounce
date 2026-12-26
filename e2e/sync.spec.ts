import { API_PROTOCOL_VERSION } from '../packages/shared/src/protocol.ts';
import { expect, test } from './fixtures';
import {
  APP_LOAD_TIMEOUT,
  addTag,
  deleteTag,
  disconnect,
  endSession,
  expectStored,
  expectTags,
  keepWorkingOffline,
  newSession,
  OWN_ANSWER,
  openHomeOf,
  openTags,
  renameTag,
  SYNC_TIMEOUT,
  shapeRows,
  signedOut,
  signIn,
  signUp,
  syncStatus,
  tag,
  tagSheet,
  watchWrites,
} from './helpers';

test('what was synced is read offline, and what is written there arrives once', async ({
  page,
  context,
}) => {
  const account = await signUp(page, 'Europe/Lisbon');
  await addTag(page, 'Kitchen');
  await expectTags(page, account, ['Kitchen']);
  await expect(syncStatus(page)).toHaveCount(0);
  await expectStored(page, 'homes', 1);
  await expectStored(page, 'tags', 1);

  const reconnect = await disconnect(context);
  await page.reload();
  await openHomeOf(page, account);
  await expect(tag(page, 'Kitchen')).toBeVisible();

  await addTag(page, 'Garden');
  await expect(syncStatus(page)).toHaveText('Offline · 1 unsaved');
  // The queue is on the device, not in the page.
  await page.reload();
  await expect(tag(page, 'Kitchen')).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
  await expect(tag(page, 'Garden')).toBeVisible();
  await expect(syncStatus(page)).toHaveText('Offline · 1 unsaved');

  await reconnect();
  await expectTags(page, account, ['Garden', 'Kitchen']);
  await expect(syncStatus(page)).toHaveCount(0);
  await page.reload();
  await expect(tag(page, 'Garden')).toHaveCount(1, { timeout: APP_LOAD_TIMEOUT });
  await expect(tag(page, 'Kitchen')).toHaveCount(1);
  await expectTags(page, account, ['Garden', 'Kitchen']);
});

test('a change is the device’s to keep before it is on screen', async ({ page, context }) => {
  const account = await signUp(page);
  const reconnect = await disconnect(context);
  // A page killed right after this has nothing left to do.
  const asked = await page.evaluate(async () => {
    const { createTag } = await import(/* @vite-ignore */ '/src/lib/tags.ts');
    const put = IDBObjectStore.prototype.put;
    let puts = 0;
    IDBObjectStore.prototype.put = function (...values) {
      puts += 1;
      return put.apply(this, values);
    };
    createTag('Kitchen');
    return { puts, shown: document.body.innerText.includes('Kitchen') };
  });
  expect(asked).toEqual({ puts: 1, shown: false });
  await page.close();

  const next = await context.newPage();
  await next.goto('/settings/tags');
  await expect(tag(next, 'Kitchen')).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
  await reconnect();
  await expectTags(next, account, ['Kitchen']);
});

test('changes made right before a reload are kept while the outbox reads and the page is busy', async ({
  page,
  context,
  isMobile,
}) => {
  test.skip(isMobile, 'The outbox does not depend on the layout.');
  await signUp(page);
  await openTags(page);
  await disconnect(context);
  await page.evaluate(async () => {
    const { createTag } = await import(/* @vite-ignore */ '/src/lib/tags.ts');
    // The outbox reads a change again to note that it could not be sent.
    const { get } = IDBObjectStore.prototype;
    const reading = new Promise<void>((resolve) => {
      IDBObjectStore.prototype.get = function (key) {
        IDBObjectStore.prototype.get = get;
        queueMicrotask(resolve);
        return get.call(this, key);
      };
    });
    createTag('First');
    await reading;
    createTag('Second');
    createTag('Third');
    // From here on the page is busy, as one that draws a long list on a slow phone, and hears late
    // from the browser.
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      const end = performance.now() + 100;
      while (performance.now() < end);
      port2.postMessage(null);
    };
    port2.postMessage(null);
  });
  await page.reload();
  await expect(tag(page, 'First')).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
  await expect(tag(page, 'Second')).toBeVisible();
  await expect(tag(page, 'Third')).toBeVisible();
  await expect(syncStatus(page)).toHaveText('Offline · 3 unsaved');
});

test('creating, renaming and deleting a tag offline arrive in that order', async ({
  page,
  context,
}) => {
  const account = await signUp(page);
  const reconnect = await disconnect(context, '**/api/tags**');
  await addTag(page, 'Draft');
  await renameTag(page, 'Draft', 'Better draft');
  await deleteTag(page, 'Better draft');
  await addTag(page, 'Garage');
  await renameTag(page, 'Garage', 'Workshop');
  await expect(syncStatus(page)).toHaveText('Offline · 5 unsaved');
  await page.reload();
  await expect(tag(page, 'Workshop')).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
  await expect(tag(page, 'Better draft')).toHaveCount(0);

  await expect(syncStatus(page)).toHaveText('Offline · 5 unsaved');
  const writes = watchWrites(context);
  await reconnect();
  await expectTags(page, account, ['Workshop']);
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
  await context.route('**/api/tags**', async (route) => {
    const method = route.request().method();
    if (lost.has(method)) return route.continue();
    lost.add(method);
    await route.fetch();
    await route.abort('connectionreset');
  });
  await addTag(page, 'Kitchen');
  await addTag(page, 'Garden');
  await renameTag(page, 'Kitchen', 'Pantry');
  await deleteTag(page, 'Garden');
  await expectTags(page, account, ['Pantry']);
  await expect(syncStatus(page)).toHaveCount(0);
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
  await expect(tag(page, 'Pantry')).toHaveCount(1);
  await expect(tag(page, 'Garden')).toHaveCount(0);
});

test('a write the server refuses is reported and undone, without holding up the rest', async ({
  page,
  context,
}) => {
  const account = await signUp(page);
  await addTag(page, 'Kitchen');
  await expectTags(page, account, ['Kitchen']);
  const [kitchen] = await shapeRows(page.request, 'tags', account);

  const reconnect = await disconnect(context);
  await addTag(page, 'Garden');
  await renameTag(page, 'Kitchen', 'Pantry');
  await addTag(page, 'Attic');
  // Another device deletes the tag this one is renaming.
  const deleted = await page.request.delete(`/api/tags/${kitchen?.id}`, {
    headers: account.headers,
  });
  expect(deleted.ok()).toBeTruthy();

  await reconnect();
  await expect(page.getByText('A change could not be saved')).toBeVisible({
    timeout: SYNC_TIMEOUT,
  });
  await expect(page.getByText('It was deleted on another device.')).toBeVisible();
  await expectTags(page, account, ['Attic', 'Garden']);
  await expect(syncStatus(page)).toHaveCount(0);
  for (const name of ['Pantry', 'Kitchen']) await expect(tag(page, name)).toHaveCount(0);
  for (const name of ['Garden', 'Attic']) await expect(tag(page, name)).toBeVisible();
});

test('what the server refused does not come back with a later change to the same tag', async ({
  page,
  context,
}) => {
  const account = await signUp(page);
  await addTag(page, 'Kitchen');
  await expectTags(page, account, ['Kitchen']);
  await expectStored(page, 'tags', 1);
  const reconnect = await disconnect(context, '**/api/tags/**');
  await renameTag(page, 'Kitchen', 'Pantry');
  await page.getByRole('button', { name: 'Edit Pantry', exact: true }).click();
  await tagSheet(page, 'Edit tag').getByRole('button', { name: 'Green', exact: true }).click();
  await tagSheet(page, 'Edit tag').getByRole('button', { name: 'Save tag' }).click();
  await expect(syncStatus(page)).toHaveText('Offline · 2 unsaved');

  // The name gets its answer, and the color waits for a connection.
  await context.route('**/api/tags/**', (route) =>
    route.request().postData()?.includes('"name"')
      ? route.fulfill({ status: 400, headers: OWN_ANSWER, json: { error: 'Refused' } })
      : route.fallback(),
  );
  await expect(page.getByText('The server turned it down.')).toBeVisible({
    timeout: SYNC_TIMEOUT,
  });
  const isUndone = async () => {
    await expect(syncStatus(page)).toHaveText('Offline · 1 unsaved');
    await expect(tag(page, 'Kitchen')).toBeVisible();
    await expect(tag(page, 'Pantry')).toHaveCount(0);
  };
  await isUndone();
  await page.reload();
  await openHomeOf(page, account);
  await isUndone();

  await reconnect();
  await expect(syncStatus(page)).toHaveCount(0, { timeout: SYNC_TIMEOUT });
  const [row] = await shapeRows(page.request, 'tags', account);
  expect(row).toMatchObject({ name: 'Kitchen', color: 'green' });
});

test('a connection that drops under an open page resumes without a reload', async ({
  page,
  context,
}) => {
  const account = await signUp(page);
  await expectStored(page, 'homes', 1);
  // The development server has no service worker to load a page's code offline.
  await openTags(page);
  await context.setOffline(true);
  await expect(syncStatus(page)).toHaveText('Offline');
  await addTag(page, 'Kitchen');
  await addTag(page, 'Garden');
  await expect(syncStatus(page)).toHaveText('Offline · 2 unsaved');
  await context.setOffline(false);
  await expectTags(page, account, ['Garden', 'Kitchen']);
  await expect(syncStatus(page)).toHaveCount(0);
});

test('rows keep arriving after something else answered for the server', async ({ page }) => {
  const account = await signUp(page);
  await openTags(page);
  let answered = 0;
  // What a proxy in front of it says during a deploy, and then a captive portal.
  await page.route('**/api/shapes/**', async (route) => {
    answered += 1;
    if (answered % 2) await route.fulfill({ status: 403, body: 'Forbidden' });
    else await route.fulfill({ contentType: 'text/html', body: '<html>Sign in</html>' });
  });
  await expect.poll(() => answered, { timeout: SYNC_TIMEOUT }).toBeGreaterThan(5);
  await page.unroute('**/api/shapes/**');
  const added = await page.request.post('/api/tags', {
    headers: account.headers,
    data: { id: crypto.randomUUID(), name: 'Kitchen', icon: null, color: null, position: 'a0' },
  });
  expect(added.ok()).toBeTruthy();
  await expect(tag(page, 'Kitchen')).toBeVisible({ timeout: SYNC_TIMEOUT });
});

const newer = { min: API_PROTOCOL_VERSION + 1, max: API_PROTOCOL_VERSION + 1 };

test('a server that speaks another protocol gets no writes, and loses none', async ({
  page,
  context,
}) => {
  const account = await signUp(page);
  await context.route('**/api/compatibility', (route) => route.fulfill({ json: newer }));
  await page.reload();
  // The prompt hides the page from assistive technology until it is put off.
  await keepWorkingOffline(page);
  await expect(syncStatus(page)).toHaveText('Update the app to sync');
  const writes = watchWrites(context);
  await addTag(page, 'Kitchen');
  await expect(syncStatus(page)).toHaveText('Update the app to sync · 1 unsaved');
  await page.reload();
  // Each load asks again.
  await keepWorkingOffline(page);
  await expect(tag(page, 'Kitchen')).toBeVisible();
  await expect(syncStatus(page)).toHaveText('Update the app to sync · 1 unsaved');
  // Longer than a first retry would take.
  await page.waitForTimeout(3000);
  expect(writes).toEqual([]);

  await context.unroute('**/api/compatibility');
  await page.reload();
  await expectTags(page, account, ['Kitchen']);
  await expect(syncStatus(page)).toHaveCount(0);
});

test('a server upgraded under an open page pauses the queue, and its return resumes it', async ({
  page,
  context,
}) => {
  const account = await signUp(page);
  await expectStored(page, 'homes', 1);
  const error = { code: 'INCOMPATIBLE_PROTOCOL', error: 'Update required', protocol: newer };
  await context.route('**/api/tags', (route) =>
    route.fulfill({ status: 426, headers: OWN_ANSWER, json: error }),
  );
  // The refused write brings up the prompt while the tag is being added.
  await Promise.all([addTag(page, 'Kitchen'), keepWorkingOffline(page)]);
  await expect(syncStatus(page)).toHaveText('Update the app to sync · 1 unsaved');
  await addTag(page, 'Garden');
  await expect(syncStatus(page)).toHaveText('Update the app to sync · 2 unsaved');

  await context.unroute('**/api/tags');
  // As `watchUpdates` does when the page is returned to.
  await page.evaluate(async () => {
    const { checkCompatibility } = await import(/* @vite-ignore */ '/src/lib/compatibility.ts');
    await checkCompatibility(true);
  });
  await expectTags(page, account, ['Garden', 'Kitchen']);
  await expect(syncStatus(page)).toHaveCount(0);
});

test('a tab carries on once another has signed the account in again', async ({ page, context }) => {
  const account = await signUp(page);
  const second = await context.newPage();
  await second.goto('/');
  await openHomeOf(second, account);
  await endSession(page.request, account);
  const notice = signedOut;
  for (const tab of [page, second])
    await expect(notice(tab)).toBeVisible({ timeout: SYNC_TIMEOUT });

  // As a password change does: the new token replaces the old one in its place.
  const again = await newSession(page.request, account);
  await page.evaluate((token) => localStorage.setItem('bounce-auth-token', token), again.token);
  await expect(notice(second)).toHaveCount(0);
  await addTag(second, 'Kitchen');
  await expectTags(second, again, ['Kitchen']);
});

test('an ended session keeps the queue until the same account signs in again', async ({
  page,
  context,
}) => {
  const account = await signUp(page);
  await addTag(page, 'Kitchen');
  await expectTags(page, account, ['Kitchen']);
  await expectStored(page, 'tags', 1);
  await endSession(page.request, account);
  const notice = signedOut(page);
  await expect(notice).toBeVisible({ timeout: SYNC_TIMEOUT });
  await addTag(page, 'Garden');
  await expect(syncStatus(page)).toHaveText('Signed out · 1 unsaved');
  await page.reload();
  await expect(tag(page, 'Garden')).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
  await expect(tag(page, 'Kitchen')).toBeVisible();
  await expect(notice).toBeVisible();

  const writes = watchWrites(context);
  await notice.getByRole('button', { name: 'Sign in again' }).click();
  await expect(page).toHaveURL(/\/login\?redirect=/, { timeout: APP_LOAD_TIMEOUT });
  await signIn(page, account);
  await openHomeOf(page, account);
  await expect(tag(page, 'Garden')).toBeVisible();
  // By itself, with the new session.
  await expect
    .poll(() => writes.map(({ what }) => what), { timeout: SYNC_TIMEOUT })
    .toEqual(['POST Garden']);
  expect(writes[0]?.token).not.toBe(account.token);
  await expect(syncStatus(page)).toHaveCount(0);
  await expect(notice).toHaveCount(0);
});

test('two devices editing one tag keep both fields, and the last edit of the same one', async ({
  page,
  browser,
  isMobile,
}) => {
  test.skip(isMobile, 'Requests do not depend on the layout.');
  const account = await signUp(page);
  await addTag(page, 'Kitchen');
  await expectTags(page, account, ['Kitchen']);
  const [kitchen] = await shapeRows(page.request, 'tags', account);

  const other = await browser.newContext({ storageState: await page.context().storageState() });
  const tablet = await other.newPage();
  await tablet.goto('/settings/tags');
  await expect(tag(tablet, 'Kitchen')).toBeVisible({ timeout: APP_LOAD_TIMEOUT });

  // The first device renames it offline. Meanwhile the other gives it a color and a name.
  const reconnect = await disconnect(page.context());
  await renameTag(page, 'Kitchen', 'Pantry');
  const colored = await page.request.patch(`/api/tags/${kitchen?.id}`, {
    headers: account.headers,
    data: { color: 'orange' },
  });
  expect(colored.ok()).toBeTruthy();
  await renameTag(tablet, 'Kitchen', 'Galley');
  await expectTags(page, account, ['Galley']);

  // Its edit was made first and arrives last, so its name stands. The color is nobody else's.
  await reconnect();
  await expectTags(page, account, ['Pantry']);
  await expect(tag(tablet, 'Pantry')).toBeVisible({ timeout: SYNC_TIMEOUT });
  await expect(tag(page, 'Pantry')).toBeVisible();
  expect(await shapeRows(page.request, 'tags', account)).toMatchObject([
    { id: kitchen?.id, name: 'Pantry', color: 'orange' },
  ]);
  await other.close();
});
