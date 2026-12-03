import { expect, type Page, test } from '@playwright/test';
import {
  APP_LOAD_TIMEOUT,
  addAccount,
  addCategory,
  category,
  createAccount,
  disconnect,
  endSession,
  expectCategories,
  expectStored,
  keptData,
  newSession,
  openAccounts,
  openHomeOf,
  openTrackers,
  SYNC_TIMEOUT,
  signIn,
  signOutAccount,
  signUp,
  switchAccount,
  syncStatus,
  type TestAccount,
  watchWrites,
} from './helpers';

const WRITES = '**/api/categories**';
/** Long enough for a write that should never be sent to have been. */
const QUIET_MS = 4000;

/** What a device keeps for an account while it is signed in. */
const dataOf = ({ user }: TestAccount) => [
  `bounce-${user.id}.sqlite`,
  `bounce-${user.id}.sqlite-journal`,
  `bounce-${user.id}.sqlite-wal`,
  `bounce-outbox-${user.id}`,
];
const keptFor = async (page: Page, account: TestAccount) =>
  (await keptData(page)).filter((name) => name.includes(account.user.id));

test('accounts on one device never see or send each other’s rows and queued writes', async ({
  page,
  context,
}) => {
  test.slow();
  const first = await signUp(page, 'Europe/Lisbon');
  await addCategory(page, 'First kitchen');
  await expectCategories(page, first, ['First kitchen']);
  await expectStored(page, 'categories', 1);
  const reconnect = await disconnect(context, WRITES);
  await addCategory(page, 'First secret');

  // Another account signs in on the same device, with the first one's write still queued.
  const second = await addAccount(page, 'Asia/Seoul');
  await addCategory(page, 'Second secret');
  for (const name of ['First kitchen', 'First secret'])
    await expect(category(page, name)).toHaveCount(0);

  // Both are open side by side when the connection comes back.
  const tab = await context.newPage();
  await tab.goto('/u/1/');
  await openHomeOf(tab, first);
  await expect(category(tab, 'First secret')).toBeVisible();
  await expect(category(tab, 'Second secret')).toHaveCount(0);
  const writes = watchWrites(context);
  await reconnect();
  await expectCategories(page, first, ['First kitchen', 'First secret']);
  await expectCategories(page, second, ['Second secret']);
  for (const shown of [tab, page]) await expect(syncStatus(shown)).toHaveCount(0);
  // The browser's cookie is the second account's all along: the token says whose write it is.
  // The second's is not the one it signed up with, since it signed in on the page.
  expect(
    new Set(writes.map(({ what, token }) => `${what} as first: ${token === first.token}`)),
  ).toEqual(new Set(['POST First secret as first: true', 'POST Second secret as first: false']));
  await expect(category(page, 'First secret')).toHaveCount(0);
  await expect(category(tab, 'Second secret')).toHaveCount(0);

  // Nothing of it changes when a page is changed from one account to the other.
  await tab.close();
  await switchAccount(page, first);
  await openHomeOf(page, first);
  await expect(category(page, 'First secret')).toBeVisible();
  await expect(category(page, 'Second secret')).toHaveCount(0);
  expect(await keptData(page)).toEqual([...dataOf(first), ...dataOf(second)].sort());
});

test('an account not open in any tab keeps its queue until it is switched to', async ({
  page,
  context,
}) => {
  const first = await signUp(page);
  const reconnect = await disconnect(context, WRITES);
  await addCategory(page, 'Waiting');
  const second = await addAccount(page);
  await reconnect();
  await addCategory(page, 'Mine');
  await expectCategories(page, second, ['Mine']);
  await page.waitForTimeout(QUIET_MS);
  await expectCategories(page, first, []);

  await switchAccount(page, first);
  await openHomeOf(page, first);
  await expectCategories(page, first, ['Waiting']);
  await expectCategories(page, second, ['Mine']);
});

test('signing in as another account after a session ended leaves its queue alone', async ({
  page,
  context,
}) => {
  const first = await signUp(page, 'Europe/Lisbon');
  const second = await createAccount(page.request, 'Asia/Seoul');
  await addCategory(page, 'Synced');
  await expectCategories(page, first, ['Synced']);
  await expectStored(page, 'categories', 1);
  await endSession(page.request, first);
  const notice = page.getByRole('alert').filter({ hasText: 'Your session has ended.' });
  await expect(notice).toBeVisible({ timeout: SYNC_TIMEOUT });
  await addCategory(page, 'Queued');

  const writes = watchWrites(context);
  await notice.getByRole('button', { name: 'Sign in again' }).click();
  await expect(page).toHaveURL(/\/login\?redirect=/, { timeout: APP_LOAD_TIMEOUT });
  // Until here the page may have tried the first account's again, as the first account.
  for (const { token } of writes.splice(0)) expect(token).toBe(first.token);
  await signIn(page, second);
  await openHomeOf(page, second);
  await page.waitForTimeout(QUIET_MS);
  for (const name of ['Synced', 'Queued']) await expect(category(page, name)).toHaveCount(0);
  expect(writes).toEqual([]);
  await expectCategories(page, second, []);

  // The first account's data and queue waited for it.
  await openAccounts(page);
  await page.getByRole('link', { name: 'Add account' }).click();
  await expect(page.getByRole('button', { name: /^Back to / })).toBeVisible({
    timeout: APP_LOAD_TIMEOUT,
  });
  await signIn(page, first);
  await openHomeOf(page, first);
  await expect(category(page, 'Queued')).toBeVisible();
  await expectCategories(page, second, []);
  await expect(syncStatus(page)).toHaveCount(0, { timeout: SYNC_TIMEOUT });
  expect(writes.map(({ what }) => what)).toEqual(['POST Queued']);
  expect([first.token, second.token]).not.toContain(writes[0]?.token);
});

test('signing out warns about unsent changes, then deletes them and the account’s data', async ({
  page,
  context,
}) => {
  const account = await signUp(page);
  await addCategory(page, 'Kitchen');
  await expectCategories(page, account, ['Kitchen']);
  const reconnect = await disconnect(context, WRITES);
  await addCategory(page, 'Unsent');
  await addCategory(page, 'Unsent too');
  expect(await keptData(page)).toEqual(dataOf(account).sort());

  await page.goto('/settings/account');
  const button = page.getByRole('button', { name: 'Sign out', exact: true });
  await button.click();
  const confirm = page.getByRole('dialog', { name: `Sign out ${account.email}?` });
  await expect(confirm).toContainText(
    'Signing out deletes 2 changes that have not reached the server.',
  );
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toHaveCount(0);
  await page.goto('/trackers');
  await expect(category(page, 'Unsent')).toBeVisible({ timeout: APP_LOAD_TIMEOUT });

  await page.goto('/settings/account');
  await button.click();
  await confirm.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page).toHaveURL(/\/login$/, { timeout: APP_LOAD_TIMEOUT });
  expect(await keptData(page)).toEqual([]);

  const writes = watchWrites(context);
  await reconnect();
  await signIn(page, account);
  await openHomeOf(page, account);
  await expect(category(page, 'Kitchen')).toBeVisible();
  await page.waitForTimeout(QUIET_MS);
  for (const name of ['Unsent', 'Unsent too']) await expect(category(page, name)).toHaveCount(0);
  expect(writes).toEqual([]);
  await expectCategories(page, await newSession(page.request, account), ['Kitchen']);
});

test('signing out where another tab keeps the queue clears both tabs, and only that account', async ({
  page,
  context,
}) => {
  test.slow();
  const first = await signUp(page);
  await addCategory(page, 'First kitchen');
  await expectCategories(page, first, ['First kitchen']);
  const second = await addAccount(page);
  await addCategory(page, 'Second kitchen');
  await expectCategories(page, second, ['Second kitchen']);

  // This tab keeps the second account's outbox; the next one shows the same account.
  const writes = watchWrites(context);
  const reconnect = await disconnect(context, WRITES);
  await addCategory(page, 'Unsent');
  const tab = await context.newPage();
  await tab.goto('/u/2/');
  await openHomeOf(tab, second);
  const list = await openAccounts(tab);
  await list.getByRole('button', { name: `Sign out ${second.email}`, exact: true }).click();
  await expect(tab.getByRole('dialog', { name: `Sign out ${second.email}?` })).toContainText(
    'Signing out deletes 1 change that has not reached the server.',
  );
  await tab
    .getByRole('dialog', { name: `Sign out ${second.email}?` })
    .getByRole('button', { name: 'Sign out', exact: true })
    .click();

  // Both go on as the account left, with its rows and none of the other's.
  for (const shown of [tab, page]) {
    await openHomeOf(shown, first);
    await expect(category(shown, 'First kitchen')).toBeVisible();
    for (const name of ['Second kitchen', 'Unsent'])
      await expect(category(shown, name)).toHaveCount(0);
  }
  await expect.poll(() => keptFor(page, second)).toEqual([]);
  expect(await keptFor(page, first)).toEqual(dataOf(first).sort());

  writes.length = 0;
  await reconnect();
  await page.waitForTimeout(QUIET_MS);
  expect(writes).toEqual([]);
  await expectCategories(page, first, ['First kitchen']);
  await expectCategories(page, second, ['Second kitchen']);
});

test('signing out another account deletes its queue and leaves the one showing alone', async ({
  page,
  context,
}) => {
  const first = await signUp(page);
  const reconnect = await disconnect(context, WRITES);
  await addCategory(page, 'First unsent');
  const second = await addAccount(page);
  await addCategory(page, 'Second unsent');
  await signOutAccount(page, first);
  expect(await keptFor(page, first)).toEqual([]);
  await expect(category(page, 'Second unsent')).toBeVisible();

  await reconnect();
  await expectCategories(page, second, ['Second unsent']);
  await page.waitForTimeout(QUIET_MS);
  await expectCategories(page, await newSession(page.request, first), []);
});

test('a page still open takes no writes for an account that is signing out', async ({
  page,
  context,
}) => {
  const account = await signUp(page);
  // What a sign-out in another tab sets first, before it ends the session.
  await page.evaluate((id) => {
    localStorage.setItem(`bounce-account-removed:${id}`, 'true');
  }, account.user.id);
  const writes = watchWrites(context);
  await openTrackers(page);
  await page.getByLabel('New category').fill('Too late');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByText('This account is signing out.')).toBeVisible();
  await expect(category(page, 'Too late')).toHaveCount(0);
  expect(writes).toEqual([]);
});

test('a sign-out that was cut short is finished before anything opens', async ({ page }) => {
  const account = await signUp(page);
  await addCategory(page, 'Kitchen');
  await expectCategories(page, account, ['Kitchen']);
  await expectStored(page, 'categories', 1);
  // The page closed right after the sign-out was confirmed.
  await page.evaluate((id) => {
    localStorage.setItem(`bounce-account-removed:${id}`, 'true');
  }, account.user.id);
  await page.reload();
  await expect(page).toHaveURL(/\/login/, { timeout: APP_LOAD_TIMEOUT });
  expect(await keptData(page)).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem('bounce-auth-token'))).toBeNull();
});

test('the sign-in page opens nobody’s data', async ({ page, isMobile }) => {
  test.skip(isMobile, 'What a page loads does not depend on the layout.');
  await signUp(page);
  const shapes: string[] = [];
  page.on('request', (request) => {
    if (/\/api\/shapes\/|\/lib\/collections\.ts/.test(request.url())) shapes.push(request.url());
  });
  await openAccounts(page);
  await page.getByRole('link', { name: 'Add account' }).click();
  await expect(page.getByRole('button', { name: /^Back to / })).toBeVisible({
    timeout: APP_LOAD_TIMEOUT,
  });
  shapes.length = 0;
  await page.reload();
  await expect(page.getByRole('button', { name: /^Back to / })).toBeVisible({
    timeout: APP_LOAD_TIMEOUT,
  });
  await page.waitForTimeout(2000);
  expect(shapes).toEqual([]);
});
