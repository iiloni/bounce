import { expect, type Page, test } from './fixtures';
import {
  APP_LOAD_TIMEOUT,
  addTag,
  addTracker,
  disconnect,
  expectAgreement,
  expectStored,
  expectTags,
  keptData,
  openTags,
  queuedCount,
  renameTag,
  SYNC_TIMEOUT,
  serverRows,
  shownRows,
  signOutAccount,
  signUp,
  syncStatus,
  type TestAccount,
  tag,
  watchWrites,
} from './helpers';

// Changes the server has taken, and whose rows the device has not saved yet (`lib/takenWrites.ts`).

/** What the device keeps of them, by key. */
const takenOnDevice = (page: Page, account: TestAccount, put?: Record<string, string>) =>
  page.evaluate(
    ([name, put]) =>
      new Promise<Record<string, string>>((resolve, reject) => {
        const request = indexedDB.open(name);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const database = request.result;
          const transaction = database.transaction('transactions', 'readwrite');
          const store = transaction.objectStore('transactions');
          for (const [key, value] of Object.entries(put ?? {})) store.put(value, key);
          const keys = store.getAllKeys();
          const values = store.getAll();
          transaction.oncomplete = () => {
            database.close();
            const entries = keys.result.map((key, index) => [String(key), values.result[index]]);
            resolve(Object.fromEntries(entries.filter(([key]) => key.startsWith('taken:'))));
          };
        };
      }),
    [`bounce-outbox-${account.user.id}`, put] as const,
  );
const takenCount = async (page: Page, account: TestAccount) =>
  Object.keys(await takenOnDevice(page, account)).length;

const names = async (page: Page) =>
  (await shownRows(page, 'tags')).map(({ name }) => String(name)).sort();

/** Closes every tab and opens the app again without a connection. */
async function reopenOffline(page: Page) {
  const context = page.context();
  const reconnect = await disconnect(context);
  const pages = context.pages();
  const reopened = await context.newPage();
  await Promise.all(pages.map((each) => each.close()));
  await reopened.goto('/');
  await openTags(reopened);
  return { page: reopened, reconnect };
}

/** Kitchen is on the device. From here on nothing streams, and the server takes writes. */
async function withoutStream(page: Page) {
  const account = await signUp(page);
  await addTag(page, 'Kitchen');
  await expectAgreement(page, account, ['tags']);
  await expect.poll(() => takenCount(page, account)).toBe(0);
  await page.context().route('**/api/shapes/**', (route) => route.abort('connectionrefused'));
  return account;
}

test('a change the server took is shown after an offline restart, and not sent again', async ({
  page,
  context,
}) => {
  const account = await withoutStream(page);
  await renameTag(page, 'Kitchen', 'Pantry');
  await expect.poll(() => takenCount(page, account)).toBe(1);

  const reopened = await reopenOffline(page);
  await expect(tag(reopened.page, 'Pantry')).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
  // The server has it: nothing waits to be sent.
  await expect(syncStatus(reopened.page)).toHaveText('Offline');
  const writes = watchWrites(context);
  await context.unroute('**/api/shapes/**');
  await reopened.reconnect();
  await expect.poll(() => takenCount(reopened.page, account), { timeout: SYNC_TIMEOUT }).toBe(0);
  await expectAgreement(reopened.page, account, ['tags']);
  expect(await names(reopened.page)).toEqual(['Pantry']);
  expect(writes).toEqual([]);
});

test('a change made before the first sync is shown after an offline restart, until it streams', async ({
  page,
  context,
}) => {
  // The tags have not been read once when the server takes the change, as right after signing in.
  const tags = '**/api/shapes/tags**';
  await context.route(tags, (route) => route.abort('connectionrefused'));
  const account = await signUp(page);
  // Then nothing streams. If another table did, the page would think it is online and go on waiting
  // for the tags, with New tag disabled.
  const shapes = '**/api/shapes/**';
  await context.route(shapes, (route) => route.abort('connectionrefused'));
  await addTag(page, 'Kitchen');
  await expect.poll(() => takenCount(page, account)).toBe(1);

  const reopened = await reopenOffline(page);
  await expect(tag(reopened.page, 'Kitchen')).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
  // And on the page after that one.
  await reopened.page.reload();
  await expect(tag(reopened.page, 'Kitchen')).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
  const writes = watchWrites(context);
  await context.unroute(tags);
  await context.unroute(shapes);
  await reopened.reconnect();
  await expect.poll(() => takenCount(reopened.page, account), { timeout: SYNC_TIMEOUT }).toBe(0);
  await expectAgreement(reopened.page, account, ['tags']);
  expect(await names(reopened.page)).toEqual(['Kitchen']);
  expect(writes).toEqual([]);
});

test('one whose row streamed while a later change waited is shown after a restart too', async ({
  page,
  context,
}) => {
  const account = await signUp(page);
  await addTag(page, 'Kitchen');
  await addTag(page, 'Garden');
  await expectAgreement(page, account, ['tags']);
  const garden = (await serverRows(page.request, account, 'tags')).find(
    ({ name }) => name === 'Garden',
  );
  await context.route(`**/api/tags/${String(garden?.id)}`, (route) =>
    route.abort('connectionrefused'),
  );
  await renameTag(page, 'Kitchen', 'Pantry');
  await renameTag(page, 'Garden', 'Yard');
  await expectTags(page, account, ['Garden', 'Pantry']);
  // Long enough for the row to have come back: rows are not saved while a change waits.
  await page.waitForTimeout(3000);

  const reopened = await reopenOffline(page);
  await expect
    .poll(() => names(reopened.page), { timeout: APP_LOAD_TIMEOUT })
    .toEqual(['Pantry', 'Yard']);
});

test('one of a tab without the outbox is shown after a restart too', async ({ page, context }) => {
  const account = await withoutStream(page);
  const second = await context.newPage();
  await second.goto('/');
  await openTags(second);
  await expect(tag(second, 'Kitchen')).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
  await renameTag(second, 'Kitchen', 'Pantry');
  await expect.poll(() => takenCount(page, account)).toBe(1);
  const reopened = await reopenOffline(page);
  await expect(tag(reopened.page, 'Pantry')).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
});

/** A tracker with one completion, both on the device, and how the page edits that one's note. */
async function withCompletion(page: Page) {
  const account = await signUp(page);
  await addTracker(page, 'Bed sheets', 14);
  await page.evaluate(async () => {
    const { trackersCollection } = await import(/* @vite-ignore */ '/src/lib/collections.ts');
    const { complete } = await import(/* @vite-ignore */ '/src/lib/completions.ts');
    const [{ id }] = trackersCollection.values();
    complete(id, undefined, 'Cold');
  });
  await expectAgreement(page, account, ['trackers', 'completions']);
  await expectStored(page, 'completions', 1);
  const [completion] = await serverRows(page.request, account, 'completions');
  const path = `/api/trackers/${completion?.trackerId}/completions/${completion?.id}`;
  return { account, id: String(completion?.id), path };
}

test('a completion’s note is kept when the answer to its first try was lost', async ({
  page,
  context,
}) => {
  const { account, id, path } = await withCompletion(page);
  await context.route('**/api/shapes/**', (route) => route.abort('connectionrefused'));
  let tries = 0;
  await context.route(`**${path}`, async (route) => {
    tries += 1;
    if (tries > 1) return route.fallback();
    await route.fetch();
    await route.abort('connectionreset');
  });
  await page.evaluate(async (id) => {
    const { editCompletion } = await import(/* @vite-ignore */ '/src/lib/completions.ts');
    editCompletion(id, { note: 'Cold, with vinegar' });
  }, id);
  await expect.poll(() => tries, { timeout: SYNC_TIMEOUT }).toBe(2);
  // The second try found it done. The rows on the device are from before both.
  await expect.poll(() => queuedCount(page)).toBe(0);
  const reopened = await reopenOffline(page);
  await expect
    .poll(async () => (await shownRows(reopened.page, 'completions')).map(({ note }) => note), {
      timeout: APP_LOAD_TIMEOUT,
    })
    .toEqual(['Cold, with vinegar']);
  await context.unroute('**/api/shapes/**');
  await reopened.reconnect();
  await expect.poll(() => takenCount(reopened.page, account), { timeout: SYNC_TIMEOUT }).toBe(0);
  await expectAgreement(reopened.page, account, ['completions']);
});

test('a write that finds the row as it wants it streams all the same', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'What Electric streams does not depend on the layout.');
  // A device shows a change until the transaction the server named streams, over what others do.
  const { account, path } = await withCompletion(page);
  await addTag(page, 'Kitchen');
  await expectAgreement(page, account, ['tags']);
  const [tagRow] = await serverRows(page.request, account, 'tags');
  const { trackerId } = (await serverRows(page.request, account, 'completions'))[0] ?? {};
  await page.request.patch('/api/user-settings', {
    headers: account.headers,
    data: { sound: false },
  });
  for (const [collection, url, data] of [
    ['completions', path, { note: 'Cold' }],
    ['tags', `/api/tags/${tagRow?.id}`, { name: 'Kitchen' }],
    ['trackers', `/api/trackers/${trackerId}`, { name: 'Bed sheets' }],
    ['userSettings', '/api/user-settings', { sound: false }],
  ] as const) {
    const answer = await page.request.patch(url, { headers: account.headers, data });
    expect(answer.ok(), collection).toBe(true);
    const { txid } = await answer.json();
    expect(txid, collection).toEqual(expect.any(Number));
    const streamed = page.evaluate(
      async ([collection, txid, ms]) => {
        const collections = await import(/* @vite-ignore */ '/src/lib/collections.ts');
        return collections[`${collection}Collection`].utils.awaitTxId(txid, ms).catch(String);
      },
      [collection, txid, SYNC_TIMEOUT] as const,
    );
    expect(await streamed, collection).toBe(true);
  }
});

test('one left behind never covers a newer edit from another device', async ({ page, context }) => {
  const account = await withoutStream(page);
  await renameTag(page, 'Kitchen', 'Pantry');
  await expect.poll(() => takenCount(page, account)).toBe(1);
  const left = await takenOnDevice(page, account);
  await context.unroute('**/api/shapes/**');
  await expect.poll(() => takenCount(page, account), { timeout: SYNC_TIMEOUT }).toBe(0);
  // Another device's edit reaches this one, whose older build would not have forgotten it.
  const [row] = await serverRows(page.request, account, 'tags');
  const edited = await page.request.patch(`/api/tags/${String(row?.id)}`, {
    headers: account.headers,
    data: { name: 'Larder' },
  });
  expect(edited.ok()).toBe(true);
  await expect(tag(page, 'Larder')).toBeVisible({ timeout: SYNC_TIMEOUT });
  const savedNames = () =>
    page.evaluate(async () => {
      const { tagsCollection } = await import(/* @vite-ignore */ '/src/lib/collections.ts');
      const rows = await tagsCollection.config.persistence.adapter.scanRows('tags');
      return rows.map(({ value }: { value: { name: string } }) => value.name);
    });
  await expect.poll(savedNames).toEqual(['Larder']);
  await takenOnDevice(page, account, left);
  expect(await takenCount(page, account)).toBe(1);

  const reopened = await reopenOffline(page);
  await expect(tag(reopened.page, 'Larder')).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
  await expect(tag(reopened.page, 'Pantry')).toHaveCount(0);
  await expect.poll(() => takenCount(reopened.page, account)).toBe(0);
});

test('one is forgotten only as it was found', async ({ page, isMobile }) => {
  test.skip(isMobile, 'The outbox does not depend on the layout.');
  await page.goto('/login');
  const kept = await page.evaluate(async () => {
    const { openOutbox } = await import(/* @vite-ignore */ '/src/lib/localStore.ts');
    const { taken, destroy } = await openOutbox('forgets');
    await taken.take('1', 'moved on');
    await taken.forget('1', 'as found');
    const before = await taken.all();
    await taken.forget('1', 'moved on');
    const after = await taken.all();
    await destroy();
    return { before, after };
  });
  expect(kept).toEqual({ before: [{ id: '1', value: 'moved on' }], after: [] });
});

test('signing out deletes one, and does not call it unsent', async ({ page }) => {
  const account = await withoutStream(page);
  await renameTag(page, 'Kitchen', 'Pantry');
  await expect.poll(() => takenCount(page, account)).toBe(1);
  const unsent = await page.evaluate(async (id) => {
    const { countQueuedWrites } = await import(/* @vite-ignore */ '/src/lib/localStore.ts');
    return countQueuedWrites(id);
  }, account.user.id);
  expect(unsent).toBe(0);
  await signOutAccount(page, account);
  await expect(page.getByLabel('Email')).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
  await expect.poll(() => keptData(page), { timeout: SYNC_TIMEOUT }).toEqual([]);
});
