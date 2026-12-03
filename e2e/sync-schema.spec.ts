import { expect, test } from '@playwright/test';
import {
  APP_LOAD_TIMEOUT,
  addTag,
  disconnect,
  expectStored,
  expectTags,
  openHomeOf,
  signUp,
  syncStatus,
  tag,
} from './helpers';

test('a collection whose columns changed syncs again, and keeps its queued writes', async ({
  page,
  context,
}) => {
  const account = await signUp(page, 'Europe/Lisbon');
  await addTag(page, 'Kitchen');
  await expectTags(page, account, ['Kitchen']);
  await expectStored(page, 'homes', 1);
  await expectStored(page, 'tags', 1);
  const reconnect = await disconnect(context);
  await addTag(page, 'Garden');
  await expect(syncStatus(page)).toHaveText('Offline · 1 unsaved');

  // The next version of the app, as a device that updates while offline starts it.
  let bumped = false;
  await page.route('**/src/lib/collections.ts*', async (route) => {
    const response = await route.fetch();
    const source = await response.text();
    const next = source.replace(/(shapeOptions\(['"]tags['"]\)\s*,?\s*\}\),\s*)2\b/, '$13');
    bumped = next !== source;
    await route.fulfill({ response, body: next });
  });
  await page.reload();
  await openHomeOf(page, account);
  expect(bumped).toBe(true);
  await expect(tag(page, 'Garden')).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
  // Rows of the old columns are gone; the other collection's are not.
  await expect(tag(page, 'Kitchen')).toHaveCount(0);
  await expect(syncStatus(page)).toHaveText('Offline · 1 unsaved');

  await reconnect();
  await expectTags(page, account, ['Garden', 'Kitchen']);
  for (const name of ['Garden', 'Kitchen']) await expect(tag(page, name)).toHaveCount(1);
  await expect(syncStatus(page)).toHaveCount(0);
  await expectStored(page, 'tags', 2);
});
