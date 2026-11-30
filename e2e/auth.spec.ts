import { expect, test } from '@playwright/test';
import { API_PROTOCOL_HEADER, API_PROTOCOL_VERSION } from '../packages/shared/src/protocol.ts';
import { APP_LOAD_TIMEOUT, freshEmail, signUp } from './helpers';

test.describe('a device in Kathmandu', () => {
  test.use({ timezoneId: 'Asia/Kathmandu' });

  test('creating an account opens its home, in the device’s time zone', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveURL(/\/login\?/, { timeout: APP_LOAD_TIMEOUT });
    await page.getByRole('button', { name: 'Need an account? Sign up' }).click();
    await page.getByLabel('Name').fill('Ada');
    await page.getByLabel('Email').fill(freshEmail());
    await page.getByLabel('Password').fill('password123');
    await page.getByRole('button', { name: 'Create account', exact: true }).click();
    await expect(page.getByText('Signed in as Ada')).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    // Browsers still report the zone by its old name, which names the same one.
    await expect(page.getByText(/^Time zone: Asia\/(Kathmandu|Katmandu)$/)).toBeVisible();
  });
});

test('signing in again returns to the page that was asked for', async ({ page }) => {
  const { email } = await signUp(page);
  await page.goto('/settings/account');
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);

  await page.goto('/settings/account');
  await expect(page).toHaveURL(/\/login\?/);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('wrongpassword');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByText('Invalid email or password', { exact: true })).toBeVisible();

  await page.getByLabel('Password').fill('password123');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/account$/);
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible({
    timeout: APP_LOAD_TIMEOUT,
  });
});

test('a session the server ended asks to sign in again, and returns to its page', async ({
  page,
}) => {
  const account = await signUp(page);
  const ended = await page.request.post('/api/auth/sign-out', {
    headers: { ...account.headers, Origin: new URL(page.url()).origin },
    data: {},
  });
  expect(ended.ok()).toBeTruthy();
  await page.reload();
  const notice = page.getByRole('alert').filter({ hasText: 'Your session has ended.' });
  await notice.getByRole('button', { name: 'Sign in again' }).click();
  await expect(page).toHaveURL(/\/login\?redirect=/, { timeout: APP_LOAD_TIMEOUT });
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill('password123');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByText(`Signed in as ${account.email}`)).toBeVisible({
    timeout: APP_LOAD_TIMEOUT,
  });
  await expect(page.getByText(/^Time zone: /)).toBeVisible();
  await expect(notice).toHaveCount(0);
});

test('a name and a password are changed from the account page', async ({ page }) => {
  const account = await signUp(page);
  await page.goto('/settings/account');
  await page.getByRole('button', { name: 'Change name' }).click();
  const naming = page.getByRole('dialog', { name: 'Change name' });
  await naming.getByLabel('Name').fill('Grace');
  await naming.getByRole('button', { name: 'Save name' }).click();
  await expect(naming).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Signed in as' })).toContainText('Grace');

  await page.getByRole('button', { name: 'Change password' }).click();
  const securing = page.getByRole('dialog', { name: 'Change password' });
  await securing.getByLabel('Current password').fill('password123');
  await securing.getByLabel('New password', { exact: true }).fill('password456');
  await securing.getByLabel('Confirm new password').fill('password456');
  await securing.getByRole('button', { name: 'Save password' }).click();
  await expect(securing).toHaveCount(0);

  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page).toHaveURL(/\/login$/, { timeout: APP_LOAD_TIMEOUT });
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill('password456');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByText('Signed in as Grace')).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
});

test('a page the server has outgrown says so, and recovers by reloading', async ({ page }) => {
  await signUp(page);
  await page.route('**/api/home', (route) =>
    route.fulfill({
      status: 426,
      json: {
        code: 'INCOMPATIBLE_PROTOCOL',
        error: 'Update required',
        protocol: { min: API_PROTOCOL_VERSION + 1, max: API_PROTOCOL_VERSION + 1 },
      },
    }),
  );
  await page.reload();
  const notice = page.getByRole('alert').filter({ hasText: 'older than the Bounce server' });
  await expect(notice).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
  await page.unroute('**/api/home');
  await notice.getByRole('button', { name: 'Reload' }).click();
  await expect(page.getByText(/^Time zone: /)).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
  await expect(notice).toHaveCount(0);
});

test('the home page recovers once an unreachable server is back', async ({ page }) => {
  await signUp(page);
  await page.route('**/api/home', (route) => route.abort());
  await page.reload();
  await expect(page.getByText('Could not load your home.')).toBeVisible({
    timeout: APP_LOAD_TIMEOUT,
  });
  await page.unroute('**/api/home');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText(/^Time zone: /)).toBeVisible();
});

test('the protocol gate refuses other clients with 426 @api', async ({ playwright, baseURL }) => {
  // Its own client, without the header every other test's requests carry.
  const request = await playwright.request.newContext({ baseURL, extraHTTPHeaders: {} });
  for (const headers of [
    {},
    { [API_PROTOCOL_HEADER]: String(API_PROTOCOL_VERSION + 1) },
    { [API_PROTOCOL_HEADER]: 'one' },
  ]) {
    const response = await request.get('/api/home', { headers });
    expect(response.status()).toBe(426);
    expect(await response.json()).toMatchObject({ code: 'INCOMPATIBLE_PROTOCOL' });
  }
  const supported = await request.get('/api/home', {
    headers: { [API_PROTOCOL_HEADER]: String(API_PROTOCOL_VERSION) },
  });
  expect(supported.status()).toBe(401);
  // Signing in and asking which protocols are supported need no header.
  expect((await request.get('/api/compatibility')).ok()).toBeTruthy();
  expect((await request.get('/api/health')).ok()).toBeTruthy();
  await request.dispose();
});
