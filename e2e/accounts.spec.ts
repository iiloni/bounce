import { type CDPSession, expect, type Page, test } from '@playwright/test';
import {
  APP_LOAD_TIMEOUT,
  createAccount,
  expectHomeOf,
  settled,
  signUp,
  type TestAccount,
} from './helpers';

/** The list of the device's accounts (Throw's ADR 0016), behind the header's avatar. */
async function openAccounts(page: Page) {
  await page.getByRole('button', { name: /^Account: / }).click();
  // The popover, not Settings' own list of them.
  const list = page.getByRole('dialog').getByRole('list', { name: 'Accounts' });
  await expect(list).toBeVisible();
  return list;
}

/** Signs another account in from the list's "Add account", beside the one in use. */
async function addAccount(page: Page, timeZone?: string) {
  const account = await createAccount(page.request, timeZone);
  await openAccounts(page);
  await page.getByRole('link', { name: 'Add account' }).click();
  await expect(page.getByRole('button', { name: /^Back to / })).toBeVisible({
    timeout: APP_LOAD_TIMEOUT,
  });
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill('password123');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expectHomeOf(page, account);
  return account;
}

async function switchAccount(page: Page, account: TestAccount) {
  const list = await openAccounts(page);
  await list.getByRole('button', { name: account.email, exact: true }).click();
}

async function signOutAccount(page: Page, account: TestAccount) {
  const list = await openAccounts(page);
  await list.getByRole('button', { name: `Sign out ${account.email}`, exact: true }).click();
  const confirm = page.getByRole('dialog', { name: `Sign out ${account.email}?` });
  await confirm.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(confirm).toBeHidden({ timeout: APP_LOAD_TIMEOUT });
}

/** A swipe across the account's avatar: sideways with a mouse, or with a real finger. */
async function swipeAvatar(page: Page, isMobile: boolean) {
  const avatar = page.getByRole('button', { name: /^Account: / }).locator('[data-account-avatar]');
  const box = await settled(avatar);
  const y = box.y + box.height / 2;
  const from = box.x + box.width / 2;
  const points = [-6, -12, -18, -24, -30].map((dx) => ({ x: from + dx, y }));
  if (!isMobile) {
    await page.mouse.move(from, y);
    await page.mouse.down();
    for (const point of points) await page.mouse.move(point.x, point.y);
    await page.mouse.up();
    return;
  }
  const session: CDPSession = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', point?: { x: number; y: number }) =>
    session.send('Input.dispatchTouchEvent', { type, touchPoints: point ? [point] : [] });
  await send('touchStart', { x: from, y });
  for (const point of points) {
    await send('touchMove', point);
    await page.waitForTimeout(16);
  }
  await send('touchEnd');
}

const summary = (page: Page) => page.getByRole('region', { name: 'Signed in as' });

test('accounts signed in together keep their own homes, at their own addresses', async ({
  page,
  isMobile,
}) => {
  const first = await signUp(page, 'Europe/Lisbon');
  // One account has nobody to be told apart from.
  await expect(page).toHaveURL(/^https?:\/\/[^/]+\/$/);

  const second = await addAccount(page, 'Asia/Seoul');
  // With several signed in, the address says whose page it is.
  await expect(page).toHaveURL(/\/u\/2\/$/);

  // A swipe across the avatar goes to the other account. The browser's cookie stays the second
  // account's; the bearer token says whose home is read.
  await swipeAvatar(page, isMobile);
  await expect(page.getByText(`Switched to ${first.email}`)).toBeVisible({
    timeout: APP_LOAD_TIMEOUT,
  });
  await expect(page).toHaveURL(/\/u\/1\/$/);
  await expectHomeOf(page, first);
  await expect(page.getByText(`Signed in as ${second.email}`)).toHaveCount(0);

  // The list marks the account in use, and a tap on another switches to it.
  const list = await openAccounts(page);
  await expect(list.getByRole('button', { name: first.email, exact: true })).toHaveAttribute(
    'aria-current',
    'true',
  );
  await list.getByRole('button', { name: second.email, exact: true }).click();
  await expectHomeOf(page, second);
  await expect(page).toHaveURL(/\/u\/2\/$/);
  await switchAccount(page, first);
  await expectHomeOf(page, first);
});

test('tabs show different accounts side by side, and signing one out leaves the rest', async ({
  page,
}) => {
  // This scenario signs in three times and loads both tabs repeatedly.
  test.slow();
  const first = await signUp(page, 'Europe/Lisbon');
  const second = await addAccount(page, 'Asia/Seoul');

  // A new tab starts as the account last used.
  const tab = await page.context().newPage();
  await tab.goto('/');
  await expectHomeOf(tab, second);
  await expect(tab).toHaveURL(/\/u\/2\/$/);

  // The other tab keeps the second account through a switch here and a reload.
  await switchAccount(page, first);
  await expectHomeOf(page, first);
  await tab.reload();
  await expectHomeOf(tab, second);
  await expect(tab).toHaveURL(/\/u\/2\/$/);

  // Signing out elsewhere leaves this page as it is, and ends the session on the server. The
  // tab that showed the account moves to the one left, which needs no number.
  await signOutAccount(page, second);
  await expectHomeOf(page, first);
  await expectHomeOf(tab, first);
  await expect(tab).toHaveURL(/^https?:\/\/[^/]+\/$/);
  await tab.close();

  // Signing out the account in use goes on as another, and to sign-in only when none is left.
  await addAccount(page);
  await page.goto('/settings/account');
  await expect(page).toHaveURL(/\/u\/3\/settings\/account$/);
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expectHomeOf(page, first);
  await page.goto('/settings/account');
  await expect(summary(page)).toContainText(first.email);
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page).toHaveURL(/\/login$/, { timeout: APP_LOAD_TIMEOUT });
  await expect(page.getByRole('button', { name: /^Back to / })).toBeHidden();
  expect(
    await page.evaluate(() => [
      localStorage.getItem('bounce-auth-token'),
      localStorage.getItem('bounce-accounts'),
    ]),
  ).toEqual([null, null]);
});

test('a page whose account signed out elsewhere does nothing as another', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'Requests do not depend on the layout.');
  const first = await signUp(page, 'Europe/Lisbon');
  // The browser's cookie is now this account's.
  const second = await addAccount(page, 'Asia/Seoul');
  await page.goto('/u/1/settings/account');
  await expect(summary(page)).toContainText(first.email, { timeout: APP_LOAD_TIMEOUT });
  // An unsaved draft keeps the page where it is.
  await page.getByRole('button', { name: 'Change password' }).click();
  await page.getByLabel('Current password').fill('draft');

  const tab = await page.context().newPage();
  await tab.goto('/u/2/');
  await expectHomeOf(tab, second);
  await signOutAccount(tab, first);

  const outcome = await page.evaluate(async () => {
    const { api } = await import(/* @vite-ignore */ '/src/lib/api.ts');
    const { authClient } = await import(/* @vite-ignore */ '/src/lib/auth.ts');
    const home = await api.home().then(
      () => 'read a home',
      (error: { status?: number }) => error.status,
    );
    const { data } = await authClient.getSession();
    await authClient.signOut();
    return { home, session: data };
  });
  expect(outcome).toEqual({ home: 401, session: null });
  const response = await page.request.get('/api/home', { headers: second.headers });
  expect(response.status()).toBe(200);
  await tab.close();
});

test('an address names its account, as a bookmark of it does', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Addresses do not depend on the layout.');
  const first = await signUp(page);
  const second = await addAccount(page);

  // The tab shows the second account; the address asks for the first.
  await page.goto('/u/1/');
  await expectHomeOf(page, first);
  await expect(page).toHaveURL(/\/u\/1\/$/);
  // Links within the app keep the account's number.
  await page.goto('/u/1/settings/account');
  await expect(summary(page)).toContainText(first.email, { timeout: APP_LOAD_TIMEOUT });
  await page.reload();
  await expect(summary(page)).toContainText(first.email, { timeout: APP_LOAD_TIMEOUT });

  // Another tab opens the other account's address beside it.
  const tab = await page.context().newPage();
  await tab.goto('/u/2/settings/account');
  await expect(summary(tab)).toContainText(second.email, { timeout: APP_LOAD_TIMEOUT });
  await tab.close();

  // An address of an account that signed out asks for it, then carries on to its page.
  await signOutAccount(page, second);
  await page.goto('/u/2/settings/account');
  await expect(page).toHaveURL(/\/login\?redirect=%2Fsettings%2Faccount$/, {
    timeout: APP_LOAD_TIMEOUT,
  });
  await page.getByLabel('Email').fill(second.email);
  await page.getByLabel('Password').fill('password123');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  // It signs in again with the number its bookmarks name.
  await expect(page).toHaveURL(/\/u\/2\/settings\/account$/, { timeout: APP_LOAD_TIMEOUT });
  await expect(summary(page)).toContainText(second.email, { timeout: APP_LOAD_TIMEOUT });
  // A number nobody has on this device asks to sign in, too.
  await page.goto('/u/9/');
  await expect(page).toHaveURL(/\/login$/, { timeout: APP_LOAD_TIMEOUT });
  await expect(page.getByRole('button', { name: /^Back to / })).toBeVisible();
});

test('putting the accounts in order renumbers their addresses, in every open tab', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'Addresses do not depend on the layout.');
  const first = await signUp(page);
  const second = await addAccount(page);
  await expect(page).toHaveURL(/\/u\/2\/$/);
  const tab = await page.context().newPage();
  await tab.goto('/u/1/');
  await expectHomeOf(tab, first);

  const list = await openAccounts(page);
  await page.getByRole('button', { name: `Move ${second.email}` }).press('ArrowUp');
  await expect(list.getByRole('listitem').first()).toContainText(second.email);

  // Both tabs keep their accounts and take their new numbers, without loading again.
  await expect(page).toHaveURL(/\/u\/1\/$/);
  await expect(tab).toHaveURL(/\/u\/2\/$/);
  await expectHomeOf(tab, first);
  await expect(tab.getByRole('link', { name: 'Settings' })).toHaveAttribute(
    'href',
    '/u/2/settings/account',
  );
  await page.keyboard.press('Escape');
  await expect(page.getByRole('link', { name: 'Settings' })).toHaveAttribute(
    'href',
    '/u/1/settings/account',
  );
  // The new numbers hold across loads.
  await page.goto('/u/1/');
  await expectHomeOf(page, second);
  await tab.reload();
  await expect(tab).toHaveURL(/\/u\/2\/$/, { timeout: APP_LOAD_TIMEOUT });
  await expectHomeOf(tab, first);
  await tab.close();
});
