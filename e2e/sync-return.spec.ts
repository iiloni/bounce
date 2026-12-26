import { expect, type Page, test } from './fixtures';
import {
  addTag,
  disconnect,
  expectTags,
  openTags,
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
  isMobile,
}) => {
  test.skip(isMobile, 'The outbox does not depend on the layout.');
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
