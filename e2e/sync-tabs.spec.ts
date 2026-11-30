import { expect, type Page, type Route, test } from '@playwright/test';
import {
  APP_LOAD_TIMEOUT,
  addCategory,
  category,
  disconnect,
  expectCategories,
  expectHomeOf,
  expectStored,
  renameCategory,
  SYNC_TIMEOUT,
  signUp,
  syncStatus,
  watchWrites,
} from './helpers';

const WRITES = '**/api/categories**';

async function openTab(page: Page) {
  const tab = await page.context().newPage();
  await tab.goto('/');
  return tab;
}

test('a second tab sends straight away, and says so when it cannot', async ({ page, context }) => {
  const account = await signUp(page);
  const second = await openTab(page);
  await expectHomeOf(second, account);
  await addCategory(second, 'Kitchen');
  await expectCategories(page, account, ['Kitchen']);
  await expect(category(page, 'Kitchen')).toBeVisible();

  const reconnect = await disconnect(context, WRITES);
  await addCategory(page, 'Garden');
  await expect(syncStatus(page)).toHaveText('Offline · 1 unsaved');
  await second.getByLabel('New category').fill('Attic');
  await second.getByRole('button', { name: 'Add', exact: true }).click();
  // Undone, and said so: only the first tab queues.
  await expect(second.getByText('A change could not be saved')).toBeVisible();
  await expect(
    second.getByText('Bounce is open in another tab, and only that tab can save changes offline.'),
  ).toBeVisible();
  await expect(category(second, 'Attic')).toHaveCount(0);
  await expect(syncStatus(second)).toHaveText('Offline · use the other tab');
  // A reload does not change which tab queues, nor what it has queued.
  await second.reload();
  await expectHomeOf(second, account);
  await expect(syncStatus(page)).toHaveText('Offline · 1 unsaved');

  await reconnect();
  await expectCategories(page, account, ['Garden', 'Kitchen']);
  await expect(category(second, 'Garden')).toBeVisible();
  for (const tab of [page, second]) await expect(syncStatus(tab)).toHaveCount(0);
});

for (const [what, reached] of [
  ['before its write reached the server', false],
  ['after its write reached the server', true],
] as const) {
  test(`the tab with the queue closing ${what} leaves it to the next, which sends it once`, async ({
    page,
    context,
  }) => {
    const account = await signUp(page);
    const second = await openTab(page);
    await expectHomeOf(second, account);
    // The first request never gets its answer: its tab closes before that.
    let arrived = () => {};
    const sending = new Promise<void>((resolve) => {
      arrived = resolve;
    });
    let held: Route | undefined;
    await context.route(WRITES, async (route) => {
      if (held) return route.continue();
      held = route;
      if (reached) await route.fetch();
      arrived();
    });
    const writes = watchWrites(context);
    await addCategory(page, 'Kitchen');
    await renameCategory(page, 'Kitchen', 'Pantry');
    await addCategory(page, 'Garden');
    await sending;
    await page.close();

    await expectCategories(second, account, ['Garden', 'Pantry']);
    await expect(syncStatus(second)).toHaveCount(0, { timeout: SYNC_TIMEOUT });
    expect(writes.map((write) => write.what)).toEqual([
      'POST Kitchen',
      'POST Kitchen',
      'PATCH Pantry',
      'POST Garden',
    ]);
    for (const name of ['Garden', 'Pantry']) await expect(category(second, name)).toHaveCount(1);
    // And it queues from now on.
    const reconnect = await disconnect(context, WRITES);
    await addCategory(second, 'Attic');
    await expect(syncStatus(second)).toHaveText('Offline · 1 unsaved');
    await reconnect();
    await expectCategories(second, account, ['Attic', 'Garden', 'Pantry']);
  });
}

test('tabs opened at once show the same rows, and keep them all', async ({ page, context }) => {
  const account = await signUp(page);
  await addCategory(page, 'Kitchen');
  await expectCategories(page, account, ['Kitchen']);
  await expectStored(page, 'categories', 1);
  await page.close();

  const tabs = await Promise.all([1, 2, 3].map(() => context.newPage()));
  await Promise.all(tabs.map((tab) => tab.goto('/')));
  for (const tab of tabs) {
    await expectHomeOf(tab, account);
    await expect(category(tab, 'Kitchen')).toBeVisible({ timeout: 5000 });
  }
  // Each adds while the others stream, and the device ends up with what they all did.
  const names = ['Attic', 'Garden', 'Pantry'];
  await Promise.all(tabs.map((tab, index) => addCategory(tab, names[index] ?? '')));
  for (const tab of tabs) for (const name of names) await expect(category(tab, name)).toBeVisible();
  const [tab, ...others] = tabs;
  if (!tab) throw new Error('No tab');
  await Promise.all(others.map((other) => other.close()));
  await expectStored(tab, 'categories', 4);
  await disconnect(context);
  await tab.reload();
  for (const name of ['Kitchen', ...names])
    await expect(category(tab, name)).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
});

const withoutOpfs = () => {
  Object.defineProperty(StorageManager.prototype, 'getDirectory', { value: undefined });
};
const withoutIndexedDb = () => {
  Object.defineProperty(window, 'indexedDB', { value: undefined });
};
const withoutLocks = () => {
  // Deleted, not set: what is undefined still is `in` the navigator.
  delete (Navigator.prototype as { locks?: unknown }).locks;
};

test('a browser without OPFS shows what it can read, and keeps its unsent writes', async ({
  page,
  context,
}) => {
  await page.addInitScript(withoutOpfs);
  const account = await signUp(page, 'Europe/Lisbon');
  await addCategory(page, 'Kitchen');
  await expectCategories(page, account, ['Kitchen']);
  const reconnect = await disconnect(context, WRITES);
  await addCategory(page, 'Garden');
  await expect(syncStatus(page)).toHaveText('Offline · 1 unsaved');
  await page.reload();
  await expectHomeOf(page, account);
  for (const name of ['Kitchen', 'Garden']) await expect(category(page, name)).toBeVisible();
  await expect(syncStatus(page)).toHaveText('Offline · 1 unsaved');
  await reconnect();
  await expectCategories(page, account, ['Garden', 'Kitchen']);
  await expect(syncStatus(page)).toHaveCount(0);
});

test('a browser without Web Locks still queues in one tab at a time', async ({ page, context }) => {
  test.slow();
  // As a plain HTTP address other than localhost is.
  for (const script of [withoutOpfs, withoutLocks]) await page.addInitScript(script);
  const account = await signUp(page);
  await addCategory(page, 'Kitchen');
  await expectCategories(page, account, ['Kitchen']);
  const keepsQueue = () =>
    page.evaluate(async () => {
      const { getSyncStatus } = await import(/* @vite-ignore */ '/src/lib/syncStatus.ts');
      return !getSyncStatus().sharedTab;
    });
  await expect.poll(keepsQueue, { timeout: APP_LOAD_TIMEOUT }).toBe(true);

  const reconnect = await disconnect(context, WRITES);
  await addCategory(page, 'Garden');
  await expect(syncStatus(page)).toHaveText('Offline · 1 unsaved');
  await page.reload();
  await expectHomeOf(page, account);
  await expect.poll(keepsQueue, { timeout: APP_LOAD_TIMEOUT }).toBe(true);
  await expect(category(page, 'Garden')).toBeVisible();
  await reconnect();
  await expectCategories(page, account, ['Garden', 'Kitchen']);
});

test('a browser without IndexedDB warns before a page with unsent writes closes', async ({
  page,
  context,
}) => {
  await page.addInitScript(withoutIndexedDb);
  const account = await signUp(page);
  const reconnect = await disconnect(context, WRITES);
  await addCategory(page, 'Kitchen');
  await expect(syncStatus(page)).toHaveText('Offline · 1 unsaved');
  const asked = page.waitForEvent('dialog');
  void page.close({ runBeforeUnload: true });
  const dialog = await asked;
  expect(dialog.type()).toBe('beforeunload');
  await dialog.dismiss();

  await reconnect();
  await expectCategories(page, account, ['Kitchen']);
  await expect(syncStatus(page)).toHaveCount(0);
  // Nothing is left to warn about.
  let warned = false;
  page.on('dialog', async (again) => {
    warned = true;
    await again.accept();
  });
  await page.reload();
  await expect(category(page, 'Kitchen')).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
  expect(warned).toBe(false);
});
