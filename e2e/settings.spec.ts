import { expect, type Page, test } from '@playwright/test';
import {
  APP_LOAD_TIMEOUT,
  disconnect,
  expectAgreement,
  expectStored,
  openTrackers,
  SYNC_TIMEOUT,
  serverRows,
  shownRows,
  signUp,
  syncStatus,
} from './helpers';

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name });

/** Opens a page of Settings the way each layout lists them. */
async function openSettingsPage(page: Page, isMobile: boolean, name: string) {
  if (isMobile) {
    await page.getByRole('button', { name: /^Settings page: / }).click();
    await page
      .getByRole('navigation', { name: 'Settings pages' })
      .getByRole('button', { name, exact: true })
      .click();
    await expect(heading(page, name)).toBeVisible();
  } else {
    await page
      .getByRole('navigation', { name: 'Settings pages' })
      .getByRole('link', { name, exact: true })
      .click();
    await expect(page.getByRole('heading', { level: 2, name, exact: true })).toBeVisible();
  }
}

test('Settings lists its pages, moves between them in place and leaves in one step', async ({
  page,
  isMobile,
}) => {
  await signUp(page);
  await page.getByRole('link', { name: 'Settings' }).click();
  // Appearance is the first page, and where Settings opens.
  await expect(page).toHaveURL(/\/settings\/appearance$/);
  await expect(page.getByRole('switch', { name: 'Show Home Freshness %' })).toBeVisible();
  // Only the admin is offered the admin's pages.
  if (isMobile) await page.getByRole('button', { name: 'Settings page: Appearance' }).click();
  const pages = page.getByRole('navigation', { name: 'Settings pages' });
  await expect(pages.getByRole(isMobile ? 'button' : 'link', { name: 'Users' })).toHaveCount(0);
  if (isMobile) await page.keyboard.press('Escape');

  await openSettingsPage(page, isMobile, 'Account');
  await expect(page).toHaveURL(/\/settings\/account$/);
  await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
  await openSettingsPage(page, isMobile, 'Home');
  await expect(page).toHaveURL(/\/settings\/home$/);
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(heading(page, 'Pulse')).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/settings\/home$/);
  await page.goBack();
  await expect(heading(page, 'Pulse')).toBeVisible();
});

test('the keyboard moves between the pages of Settings', async ({ page, isMobile }) => {
  await signUp(page);
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page).toHaveURL(/\/settings\/appearance$/);
  if (isMobile) {
    const selector = page.getByRole('button', { name: 'Settings page: Appearance' });
    await selector.focus();
    await page.keyboard.press('Enter');
    const pages = page.getByRole('navigation', { name: 'Settings pages' });
    await expect(pages.getByRole('button', { name: 'Appearance' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(pages.getByRole('button', { name: 'Account' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(pages).toHaveCount(0);
    await expect(selector).toBeFocused();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/settings\/account$/);
    await expect(heading(page, 'Account')).toBeVisible();
  } else {
    const appearance = page
      .getByRole('navigation', { name: 'Settings pages' })
      .getByRole('link', { name: 'Appearance' });
    await appearance.focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/settings\/account$/);
    await expect(
      page.getByRole('heading', { level: 2, name: 'Account', exact: true }),
    ).toBeVisible();
  }
});

test('the theme is this device’s and outlasts a reload', async ({ page }) => {
  await signUp(page);
  await page.goto('/settings/appearance');
  const root = page.locator('html');
  await expect(page.getByRole('button', { name: 'System' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(root).not.toHaveAttribute('data-theme');
  await page.getByRole('button', { name: 'Dark', exact: true }).click();
  await expect(root).toHaveAttribute('data-theme', 'dark');
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const dark = await background();
  await page.getByRole('button', { name: 'Light', exact: true }).click();
  await expect(root).toHaveAttribute('data-theme', 'light');
  expect(await background()).not.toBe(dark);
  await page.reload();
  await expect(root).toHaveAttribute('data-theme', 'light');
  await expect(page.getByRole('button', { name: 'Light', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('button', { name: 'System', exact: true }).click();
  await expect(root).not.toHaveAttribute('data-theme');
});

test('the home’s time zone changes from Settings, and the app follows', async ({ page }) => {
  const account = await signUp(page, 'Europe/Lisbon');
  await page.goto('/settings/home');
  await expect(page.getByText(/^Europe\/Lisbon \(GMT(\+1)?\)$/)).toBeVisible({
    timeout: APP_LOAD_TIMEOUT,
  });
  await page.getByRole('button', { name: 'Change', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Home time zone' });
  await picker.getByRole('searchbox', { name: 'Search time zones' }).fill('tokyo');
  await picker.getByRole('button', { name: /Asia\/Tokyo/ }).click();
  await expect(picker).toBeHidden();
  await expect(page.getByText('Asia/Tokyo (GMT+9)', { exact: true })).toBeVisible();
  await expect
    .poll(async () => (await serverRows(page.request, account, 'homes'))[0]?.timeZone, {
      timeout: SYNC_TIMEOUT,
    })
    .toBe('Asia/Tokyo');
  // The device has it at once, and every page's dates follow the home's.
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await openTrackers(page);
  expect((await shownRows(page, 'homes')).map(({ timeZone }) => timeZone)).toEqual(['Asia/Tokyo']);
});

test('Show Home Freshness % is the account’s, and changes offline', async ({ page, context }) => {
  const account = await signUp(page);
  await page.goto('/settings/appearance');
  const toggle = page.getByRole('switch', { name: 'Show Home Freshness %' });
  // On until the user turns it off: nobody has a row yet.
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await expectAgreement(page, account, ['userSettings']);
  expect(await serverRows(page.request, account, 'userSettings')).toMatchObject([
    { userId: account.user.id, showHomeFreshness: false, sound: true, snoozeMinutes: 30 },
  ]);
  await expectStored(page, 'userSettings', 1);

  const reconnect = await disconnect(context);
  await page.reload();
  await expect(toggle).not.toBeChecked({ timeout: APP_LOAD_TIMEOUT });
  await toggle.click();
  await expect(toggle).toBeChecked();
  await expect(syncStatus(page)).toHaveText('Offline · 1 unsaved');
  // The change is kept on the device until it can be sent.
  await page.reload();
  await expect(toggle).toBeChecked({ timeout: APP_LOAD_TIMEOUT });

  await reconnect();
  await expectAgreement(page, account, ['userSettings']);
  await expect(syncStatus(page)).toHaveCount(0);
  expect(await serverRows(page.request, account, 'userSettings')).toMatchObject([
    { showHomeFreshness: true },
  ]);
});

test('Sound is the account’s, and changes offline', async ({ page, context }) => {
  const account = await signUp(page);
  await page.goto('/settings/appearance');
  const toggle = page.getByRole('switch', { name: 'Sound' });
  // On until the user turns it off: nobody has a row yet.
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await expectAgreement(page, account, ['userSettings']);
  expect(await serverRows(page.request, account, 'userSettings')).toMatchObject([
    { userId: account.user.id, showHomeFreshness: true, sound: false },
  ]);
  await expectStored(page, 'userSettings', 1);

  const reconnect = await disconnect(context);
  await page.reload();
  await expect(toggle).not.toBeChecked({ timeout: APP_LOAD_TIMEOUT });
  // Turning it on plays it once, which must never get in the way offline.
  const errors: Error[] = [];
  page.on('pageerror', (error) => errors.push(error));
  await toggle.click();
  await expect(toggle).toBeChecked();
  await expect(syncStatus(page)).toHaveText('Offline · 1 unsaved');
  await page.reload();
  await expect(toggle).toBeChecked({ timeout: APP_LOAD_TIMEOUT });

  await reconnect();
  await expectAgreement(page, account, ['userSettings']);
  await expect(syncStatus(page)).toHaveCount(0);
  expect(await serverRows(page.request, account, 'userSettings')).toMatchObject([{ sound: true }]);
  expect(errors).toEqual([]);
});
