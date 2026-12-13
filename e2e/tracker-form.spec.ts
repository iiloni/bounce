import { expect, type Page, test } from '@playwright/test';
import { choose, disconnect, shownRows, signUp } from './helpers';

const toast = (page: Page, text: string | RegExp) =>
  page.locator('[data-sonner-toast]').filter({ hasText: text });

const trackerNames = async (page: Page) =>
  (await shownRows(page, 'trackers')).map((row) => row.name);

test('the new tracker form goes on with Enter and back with Escape, and Undo brings back a form left', async ({
  page,
}) => {
  await signUp(page);
  await page.getByRole('button', { name: 'New tracker', exact: true }).click();
  const form = page.getByRole('form', { name: 'New tracker' });
  const name = form.getByLabel('Name', { exact: true });
  await expect(name).toBeFocused();
  await name.fill('Gutters');
  await name.press('Enter');
  const often = form.getByRole('heading', { name: /How often\?/ });
  await expect(often).toBeFocused();
  await choose(form, 'Every 6 months');
  await expect(form.getByRole('region', { name: 'Preview' })).toContainText('In 1');
  // Escape goes back a step, and from the first leaves the form.
  await page.keyboard.press('Escape');
  await expect(name).toHaveValue('Gutters');
  await page.keyboard.press('Escape');
  await expect(form).toBeHidden();
  await expect(page).not.toHaveURL(/\/trackers\/new/);

  // Nothing was made; Undo opens the form where it was left.
  const discarded = toast(page, 'Discarded “Gutters”.');
  await discarded.getByRole('button', { name: 'Undo' }).click();
  await expect(name).toHaveValue('Gutters');
  await expect(discarded).toHaveCount(0);
  await name.press('Enter');
  await expect(form.getByRole('radio', { name: 'Every 6 months' })).toBeChecked();
  expect(await trackerNames(page)).not.toContain('Gutters');

  // Ctrl+Enter makes it from any step, the rest left as they are.
  await page.keyboard.press('Control+Enter');
  await expect(form).toBeHidden();
  await expect.poll(() => trackerNames(page)).toContain('Gutters');
  await expect(toast(page, /^Discarded/)).toHaveCount(0);

  // An empty form just leaves.
  await page.getByRole('button', { name: 'New tracker', exact: true }).click();
  await expect(name).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(form).toBeHidden();
  await expect(toast(page, /^Discarded/)).toHaveCount(0);
});

test('a tracker is made offline, and the dock carries a phone’s way on', async ({
  page,
  context,
  isMobile,
}) => {
  await signUp(page);
  const reconnect = await disconnect(context);
  await page.getByRole('button', { name: 'New tracker', exact: true }).click();
  const form = page.getByRole('form', { name: 'New tracker' });
  const dock = page.locator('[data-dock]');
  if (isMobile) {
    // New tracker widens into Next, and Back takes the tabs' place.
    await expect(dock.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();
    await expect(dock.getByRole('link', { name: 'Pulse' })).toHaveCount(0);
  }
  await form.getByLabel('Name', { exact: true }).fill('Smoke alarms');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await choose(form, 'Fixed calendar');
  await choose(form, 'Yearly');
  await choose(form, 'March');
  await choose(form, '1st');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  if (isMobile) await expect(dock.getByRole('button', { name: 'Back', exact: true })).toBeVisible();
  await choose(form, 'Unknown / Never');
  await page.getByRole('button', { name: 'Create tracker', exact: true }).click();
  await expect(form).toBeHidden();
  if (isMobile) await expect(dock.getByRole('link', { name: 'Pulse' })).toBeVisible();
  await expect.poll(() => trackerNames(page)).toContain('Smoke alarms');
  // Unknown or never done, it needs a Bounce at once.
  await expect(page.getByRole('article', { name: 'Smoke alarms', exact: true })).toBeVisible();
  await reconnect();
});
