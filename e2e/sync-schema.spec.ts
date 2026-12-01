import { expect, test } from '@playwright/test';
import {
  APP_LOAD_TIMEOUT,
  addCategory,
  category,
  disconnect,
  expectCategories,
  expectHomeOf,
  expectStored,
  signUp,
  syncStatus,
} from './helpers';

test('a collection whose columns changed syncs again, and keeps its queued writes', async ({
  page,
  context,
}) => {
  const account = await signUp(page, 'Europe/Lisbon');
  await addCategory(page, 'Kitchen');
  await expectCategories(page, account, ['Kitchen']);
  await expectStored(page, 'homes', 1);
  await expectStored(page, 'categories', 1);
  const reconnect = await disconnect(context);
  await addCategory(page, 'Garden');
  await expect(syncStatus(page)).toHaveText('Offline · 1 unsaved');

  // The next version of the app, as a device that updates while offline starts it.
  let bumped = false;
  await page.route('**/src/lib/collections.ts*', async (route) => {
    const response = await route.fetch();
    const source = await response.text();
    const next = source.replace(/(shapeOptions\(['"]categories['"]\)\s*,?\s*\}\),\s*)1\b/, '$12');
    bumped = next !== source;
    await route.fulfill({ response, body: next });
  });
  await page.reload();
  await expectHomeOf(page, account);
  expect(bumped).toBe(true);
  await expect(category(page, 'Garden')).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
  // Rows of the old columns are gone; the other collection's are not.
  await expect(category(page, 'Kitchen')).toHaveCount(0);
  await expect(syncStatus(page)).toHaveText('Offline · 1 unsaved');

  await reconnect();
  await expectCategories(page, account, ['Garden', 'Kitchen']);
  for (const name of ['Garden', 'Kitchen']) await expect(category(page, name)).toHaveCount(1);
  await expect(syncStatus(page)).toHaveCount(0);
  await expectStored(page, 'categories', 2);
});
