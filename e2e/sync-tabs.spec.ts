import { expect, type Page, type Route, test } from './fixtures';
import {
  APP_LOAD_TIMEOUT,
  addTag,
  deleteTag,
  disconnect,
  endSession,
  expectStored,
  expectTags,
  openHomeOf,
  openTags,
  renameTag,
  SYNC_TIMEOUT,
  saveTagForm,
  signedOut,
  signUp,
  syncStatus,
  tag,
  tagsSection,
  watchWrites,
} from './helpers';

const WRITES = '**/api/tags**';

async function openTab(page: Page) {
  const tab = await page.context().newPage();
  await tab.goto('/settings/home');
  return tab;
}

test('a second tab sends straight away, and says so when it cannot', async ({ page, context }) => {
  const account = await signUp(page);
  const second = await openTab(page);
  await openHomeOf(second, account);
  await addTag(second, 'Kitchen');
  await expectTags(page, account, ['Kitchen']);
  await openTags(page);
  await expect(tag(page, 'Kitchen')).toBeVisible();
  await expectStored(page, 'tags', 1);
  await expectStored(page, 'homes', 1);

  const reconnect = await disconnect(context);
  await addTag(page, 'Garden');
  await expect(syncStatus(page)).toHaveText('Offline · 1 unsaved');
  await openTags(second);
  await tagsSection(second).getByRole('button', { name: 'New tag', exact: true }).click();
  await saveTagForm(second, 'New tag', 'Attic');
  // Undone, and said so: only the first tab queues.
  await expect(second.getByText('A change could not be saved')).toBeVisible();
  await expect(
    second.getByText('Bounce is open in another tab, and only that tab can save changes offline.'),
  ).toBeVisible();
  await expect(tag(second, 'Attic')).toHaveCount(0);
  await expect(syncStatus(second)).toHaveText('Offline · use the other tab');
  // A reload does not change which tab queues, nor what it has queued.
  await second.reload();
  await openHomeOf(second, account);
  await expect(syncStatus(page)).toHaveText('Offline · 1 unsaved');

  await reconnect();
  await expectTags(page, account, ['Garden', 'Kitchen']);
  await expect(tag(second, 'Garden')).toBeVisible();
  for (const tab of [page, second]) await expect(syncStatus(tab)).toHaveCount(0);
});

test('a table that has waited long for the server syncs as soon as another gets through', async ({
  page,
}) => {
  // Waits between tries are random. At their longest, the one after the fifth failure is 16 seconds
  // in Electric's client and 10 in the app's own.
  await page.addInitScript(() => {
    Math.random = () => 0.999;
  });
  const account = await signUp(page);
  await openTags(page);
  await expectStored(page, 'homes', 1);
  const refused = { tags: false, homes: false };
  let failures = 0;
  await page.route(/\/api\/shapes\/(tags|homes)\b/, async (route) => {
    const shape = route.request().url().includes('/shapes/tags') ? 'tags' : 'homes';
    if (!refused[shape]) return route.fallback();
    if (shape === 'tags') failures += 1;
    // One failed try is enough for the homes, which are away only for a moment.
    else refused.homes = false;
    await route.abort('connectionrefused');
  });
  refused.tags = true;
  await expect.poll(() => failures, { timeout: SYNC_TIMEOUT }).toBe(5);
  refused.tags = false;
  const added = await page.request.post('/api/tags', {
    headers: account.headers,
    data: { id: crypto.randomUUID(), name: 'Garden', icon: null, color: null, position: 'a0' },
  });
  expect(added.ok()).toBeTruthy();
  refused.homes = true;
  await expect.poll(() => refused.homes).toBe(false);
  await page.waitForResponse((response) => response.url().includes('/api/shapes/homes'));
  await expect(tag(page, 'Garden')).toBeVisible();
});

test('the tab with the queue keeps it over a reload, though another is in line', async ({
  page,
  context,
}) => {
  const account = await signUp(page);
  const second = await openTab(page);
  await openHomeOf(second, account);
  await expectStored(page, 'homes', 1);
  const reconnect = await disconnect(context);
  await addTag(page, 'Kitchen');
  await expect(syncStatus(page)).toHaveText('Offline · 1 unsaved');

  await page.reload();
  await openHomeOf(page, account);
  await expect(tag(page, 'Kitchen')).toBeVisible();
  await addTag(page, 'Garden');
  await expect(syncStatus(page)).toHaveText('Offline · 2 unsaved');
  await expect(syncStatus(second)).toHaveText('Offline · use the other tab');

  await reconnect();
  await expectTags(page, account, ['Garden', 'Kitchen']);
  for (const tab of [page, second])
    await expect(syncStatus(tab)).toHaveCount(0, { timeout: SYNC_TIMEOUT });
});

for (const others of [0, 1])
  test(`a change made just after the tab with the queue closed goes after what it left, with ${others} more tabs in line`, async ({
    page,
    context,
  }) => {
    const account = await signUp(page);
    await addTag(page, 'Kitchen');
    await expectTags(page, account, ['Kitchen']);
    // Ahead of the one that makes the change.
    for (let other = 0; other < others; other++) await openHomeOf(await openTab(page), account);
    const second = await openTab(page);
    await openHomeOf(second, account);
    await expect(tag(second, 'Kitchen')).toBeVisible();
    const reconnect = await disconnect(context, WRITES);
    await renameTag(page, 'Kitchen', 'Pantry');
    await expect(syncStatus(page)).toHaveText('Offline · 1 unsaved');
    await page.close();

    await renameTag(second, 'Kitchen', 'Larder');
    await expect(syncStatus(second)).toHaveText('Offline · 2 unsaved');
    await expect(tag(second, 'Larder')).toBeVisible();
    await expect(tag(second, 'Pantry')).toHaveCount(0);

    const writes = watchWrites(context);
    await reconnect();
    await expect(syncStatus(second)).toHaveCount(0, { timeout: SYNC_TIMEOUT });
    expect(writes.map(({ what }) => what).slice(-2)).toEqual(['PATCH Pantry', 'PATCH Larder']);
    await expectTags(second, account, ['Larder']);
  });

test('a tag the closed tab deleted stays off the screen of the next, which had changed it', async ({
  page,
  context,
}) => {
  const account = await signUp(page);
  await addTag(page, 'Kitchen');
  await expectTags(page, account, ['Kitchen']);
  const second = await openTab(page);
  await openHomeOf(second, account);
  await expect(tag(second, 'Kitchen')).toBeVisible();
  const reconnect = await disconnect(context, WRITES);
  await deleteTag(page, 'Kitchen');
  await expect(syncStatus(page)).toHaveText('Offline · 1 unsaved');
  await page.close();

  await second.getByRole('button', { name: 'Edit Kitchen', exact: true }).click();
  await saveTagForm(second, 'Edit tag', 'Larder');
  const isGone = async () => {
    await expect(syncStatus(second)).toHaveText('Offline · 2 unsaved');
    for (const name of ['Kitchen', 'Larder']) await expect(tag(second, name)).toHaveCount(0);
  };
  await isGone();
  await second.reload();
  await openHomeOf(second, account);
  await isGone();

  await reconnect();
  await expect(second.getByText('It was deleted on another device.')).toBeVisible({
    timeout: SYNC_TIMEOUT,
  });
  await expectTags(second, account, []);
  await expect(syncStatus(second)).toHaveCount(0);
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
    await openHomeOf(second, account);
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
    await addTag(page, 'Kitchen');
    await renameTag(page, 'Kitchen', 'Pantry');
    await addTag(page, 'Garden');
    await sending;
    await page.close();

    await expectTags(second, account, ['Garden', 'Pantry']);
    await expect(syncStatus(second)).toHaveCount(0, { timeout: SYNC_TIMEOUT });
    expect(writes.map((write) => write.what)).toEqual([
      'POST Kitchen',
      'POST Kitchen',
      'PATCH Pantry',
      'POST Garden',
    ]);
    for (const name of ['Garden', 'Pantry']) await expect(tag(second, name)).toHaveCount(1);
    // And it queues from now on.
    const reconnect = await disconnect(context, WRITES);
    await addTag(second, 'Attic');
    await expect(syncStatus(second)).toHaveText('Offline · 1 unsaved');
    await reconnect();
    await expectTags(second, account, ['Attic', 'Garden', 'Pantry']);
  });
}

test('a second tab is offline no longer than it takes rows to arrive again', async ({
  page,
  context,
}) => {
  const account = await signUp(page);
  const second = await openTab(page);
  await openHomeOf(second, account);
  const reconnect = await disconnect(context);
  await openTags(second);
  await tagsSection(second).getByRole('button', { name: 'New tag', exact: true }).click();
  await saveTagForm(second, 'New tag', 'Attic');
  await expect(syncStatus(second)).toHaveText('Offline · use the other tab');
  // Nothing is left to send here.
  await reconnect();
  await expect(syncStatus(second)).toHaveCount(0, { timeout: SYNC_TIMEOUT });
});

test('a tab goes on keeping rows after another closed before it had any', async ({
  page,
  context,
}) => {
  const account = await signUp(page);
  await addTag(page, 'Kitchen');
  await expectTags(page, account, ['Kitchen']);
  await expectStored(page, 'tags', 1);

  const second = await context.newPage();
  await second.route('**/api/shapes/**', (route) => route.abort('connectionrefused'));
  await second.goto('/');
  await openHomeOf(second, account);
  await expect(tag(second, 'Kitchen')).toBeVisible();
  // Long enough for the first tab to read on meanwhile.
  await second.waitForTimeout(3000);
  await second.close();
  const added = await page.request.post('/api/tags', {
    headers: account.headers,
    data: { id: crypto.randomUUID(), name: 'Garden', icon: null, color: null, position: 'a9' },
  });
  expect(added.ok()).toBeTruthy();
  await expect(tag(page, 'Garden')).toBeVisible();
  await expectStored(page, 'tags', 2);

  await disconnect(context);
  await page.reload();
  for (const name of ['Kitchen', 'Garden'])
    await expect(tag(page, name)).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
});

test('tabs opened at once show the same rows, and keep them all', async ({ page, context }) => {
  const account = await signUp(page);
  await addTag(page, 'Kitchen');
  await expectTags(page, account, ['Kitchen']);
  await expectStored(page, 'tags', 1);
  await page.close();

  const tabs = await Promise.all([1, 2, 3].map(() => context.newPage()));
  await Promise.all(tabs.map((tab) => tab.goto('/')));
  for (const tab of tabs) {
    await openHomeOf(tab, account);
    await expect(tag(tab, 'Kitchen')).toBeVisible({ timeout: 5000 });
  }
  // Each adds while the others stream, and the device ends up with what they all did.
  const names = ['Attic', 'Garden', 'Pantry'];
  await Promise.all(tabs.map((tab, index) => addTag(tab, names[index] ?? '')));
  for (const tab of tabs) for (const name of names) await expect(tag(tab, name)).toBeVisible();
  const [tab, ...others] = tabs;
  if (!tab) throw new Error('No tab');
  await Promise.all(others.map((other) => other.close()));
  await expectStored(tab, 'tags', 4);
  await disconnect(context);
  await tab.reload();
  for (const name of ['Kitchen', ...names])
    await expect(tag(tab, name)).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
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
  await addTag(page, 'Kitchen');
  await expectTags(page, account, ['Kitchen']);
  const reconnect = await disconnect(context, WRITES);
  await addTag(page, 'Garden');
  await expect(syncStatus(page)).toHaveText('Offline · 1 unsaved');
  await page.reload();
  await openHomeOf(page, account);
  for (const name of ['Kitchen', 'Garden']) await expect(tag(page, name)).toBeVisible();
  await expect(syncStatus(page)).toHaveText('Offline · 1 unsaved');
  await reconnect();
  await expectTags(page, account, ['Garden', 'Kitchen']);
  await expect(syncStatus(page)).toHaveCount(0);
});

test('a browser without Web Locks still queues in one tab at a time', async ({ page, context }) => {
  test.slow();
  // As a plain HTTP address other than localhost is.
  for (const script of [withoutOpfs, withoutLocks]) await page.addInitScript(script);
  const account = await signUp(page);
  await addTag(page, 'Kitchen');
  await expectTags(page, account, ['Kitchen']);
  const keepsQueue = () =>
    page.evaluate(async () => {
      const { getSyncStatus } = await import(/* @vite-ignore */ '/src/lib/syncStatus.ts');
      return !getSyncStatus().sharedTab;
    });
  await expect.poll(keepsQueue, { timeout: APP_LOAD_TIMEOUT }).toBe(true);

  const reconnect = await disconnect(context, WRITES);
  await addTag(page, 'Garden');
  await expect(syncStatus(page)).toHaveText('Offline · 1 unsaved');
  await page.reload();
  await openHomeOf(page, account);
  await expect.poll(keepsQueue, { timeout: APP_LOAD_TIMEOUT }).toBe(true);
  await expect(tag(page, 'Garden')).toBeVisible();
  await reconnect();
  await expectTags(page, account, ['Garden', 'Kitchen']);
});

test('a browser without IndexedDB warns before a page with unsent writes closes', async ({
  page,
  context,
}) => {
  await page.addInitScript(withoutIndexedDb);
  const account = await signUp(page);
  const reconnect = await disconnect(context, WRITES);
  await addTag(page, 'Kitchen');
  await expect(syncStatus(page)).toHaveText('Offline · 1 unsaved');
  const asked = page.waitForEvent('dialog');
  void page.close({ runBeforeUnload: true });
  const dialog = await asked;
  expect(dialog.type()).toBe('beforeunload');
  await dialog.dismiss();

  await reconnect();
  await expectTags(page, account, ['Kitchen']);
  await expect(syncStatus(page)).toHaveCount(0);
  // Nothing is left to warn about.
  let warned = false;
  page.on('dialog', async (again) => {
    warned = true;
    await again.accept();
  });
  await page.reload();
  await expect(tag(page, 'Kitchen')).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
  expect(warned).toBe(false);
});

test('a browser without IndexedDB asks before a new sign-in loses what it could not send', async ({
  page,
}) => {
  await page.addInitScript(withoutIndexedDb);
  const account = await signUp(page);
  await endSession(page.request, account);
  const notice = signedOut(page);
  await expect(notice).toBeVisible({ timeout: SYNC_TIMEOUT });
  await addTag(page, 'Kitchen');
  const answers = [false, true];
  const asked: string[] = [];
  page.on('dialog', async (dialog) => {
    asked.push(dialog.type());
    await (answers.shift() ? dialog.accept() : dialog.dismiss());
  });
  const signInAgain = notice.getByRole('button', { name: 'Sign in again' });
  await signInAgain.click();
  await expect(notice).toContainText('Some changes are only on this page.');
  await expect(tag(page, 'Kitchen')).toBeVisible();
  await signInAgain.click();
  await expect(page).toHaveURL(/\/login\?redirect=/, { timeout: APP_LOAD_TIMEOUT });
  // Once each, and not by the browser as well.
  expect(asked).toEqual(['confirm', 'confirm']);
});
