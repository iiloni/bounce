import { expect, type Locator, type Page, test } from '@playwright/test';
import {
  APP_LOAD_TIMEOUT,
  addTracker,
  choose,
  expectAgreement,
  serverRows,
  shownRows,
  signUp,
  tracker,
} from './helpers';

/** A tracker's detail: beside the page where the screen splits, in a sheet on a phone. */
const detail = (page: Page, name: string, isMobile: boolean) =>
  isMobile
    ? page.getByRole('dialog', { name, exact: true })
    : page.getByRole('complementary', { name, exact: true });

const openDetail = (page: Page, name: string) =>
  tracker(page, name).getByRole('button', { name, exact: true }).click();

/** A date some days before today, on the UTC home's calendar. */
const daysAgo = (days: number) =>
  new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

/** A quick time's pill, whatever the clock writes beside its name. */
const quickTime = (scope: Locator, name: string) =>
  scope
    .locator('label')
    .filter({ has: scope.page().getByRole('radio', { name: new RegExp(`^${name},`) }) })
    .click();

test('reminders are set, changed, removed and put back from a tracker’s detail', async ({
  page,
  isMobile,
}) => {
  const account = await signUp(page);
  // Every 7 days, last done 10 days ago: due, so its card is in Needs Bounce.
  await addTracker(page, 'Bed sheets', 7, daysAgo(10));
  await openDetail(page, 'Bed sheets');
  const shown = detail(page, 'Bed sheets', isMobile);

  // None is set until the user sets one.
  await expect(shown.getByRole('region', { name: 'Reminders' })).toHaveCount(0);
  await shown.getByRole('button', { name: 'Add reminder' }).click();
  const sheet = page.getByRole('dialog', { name: 'New reminder' });
  await choose(sheet, 'Day before');
  await quickTime(sheet, 'Evening');
  await sheet.getByRole('switch', { name: 'Every day until done' }).click();
  await sheet.getByRole('button', { name: 'Set reminder' }).click();
  await expect(sheet).toBeHidden();
  const due = shown.getByRole('button', {
    name: /^Reminder: 1 day before, .+, every day until done\./,
  });
  await expect(due).toBeVisible();
  await expectAgreement(page, account, ['reminders']);
  expect(await serverRows(page.request, account, 'reminders')).toMatchObject([
    { kind: 'due', daysBefore: 1, time: '18:00', repeatDaily: true },
  ]);

  await due.click();
  const editing = page.getByRole('dialog', { name: 'Reminder' });
  await choose(editing, 'On the day');
  await editing.getByRole('button', { name: 'Save' }).click();
  await expect(editing).toBeHidden();
  await expect(shown.getByRole('button', { name: /^Reminder: On the due date/ })).toBeVisible();

  // Just once, tomorrow evening: Pulse's card says so quietly.
  await shown.getByRole('button', { name: 'Add', exact: true }).click();
  await choose(sheet, 'Just once');
  await choose(sheet, 'Tomorrow');
  await quickTime(sheet, 'Evening');
  await expect(sheet.getByRole('status')).toHaveText(/^Rings Tomorrow /);
  await sheet.getByRole('button', { name: 'Set reminder' }).click();
  const once = shown.getByRole('button', { name: /^Reminder: Tomorrow .+\. Just once$/ });
  await expect(once).toBeVisible();
  await expectAgreement(page, account, ['reminders']);
  const rows = await serverRows(page.request, account, 'reminders');
  expect(rows).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ kind: 'due', daysBefore: 0, repeatDaily: true }),
      expect.objectContaining({ kind: 'once', localAt: `${daysAgo(-1)}T18:00` }),
    ]),
  );
  await page.keyboard.press('Escape');
  await expect(shown).toBeHidden();
  await expect(tracker(page, 'Bed sheets')).toContainText(/Reminder tomorrow /);

  // Removed with Undo, in the detail.
  await openDetail(page, 'Bed sheets');
  await once.click();
  await editing.getByRole('button', { name: 'Remove reminder' }).click();
  await expect(once).toHaveCount(0);
  await shown.getByRole('button', { name: 'Undo' }).click();
  await expect(once).toBeVisible();
  await expectAgreement(page, account, ['reminders']);
  expect(await serverRows(page.request, account, 'reminders')).toHaveLength(2);
});

test('the snooze length and quick times are the account’s', async ({ page }) => {
  const account = await signUp(page);
  await page.goto('/settings/notifications');
  const snooze = page.getByRole('button', { name: '30 min' });
  await expect(snooze).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: '1 hr' }).click();
  await expect(page.getByRole('button', { name: '1 hr' })).toHaveAttribute('aria-pressed', 'true');

  await page.getByRole('button', { name: /^Morning time: / }).click();
  const sheet = page.getByRole('dialog', { name: 'Morning time' });
  await sheet.locator('[data-hour="7"]').click();
  await sheet.locator('[data-minute="30"]').click();
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toBeHidden();
  await expectAgreement(page, account, ['userSettings']);
  expect(await serverRows(page.request, account, 'userSettings')).toMatchObject([
    {
      snoozeMinutes: 60,
      reminderTimes: { morning: '07:30', afternoon: '13:00', evening: '18:00' },
    },
  ]);

  await page.reload();
  await expect(page.getByRole('button', { name: /^Morning time: 0?7:30/ })).toBeVisible({
    timeout: APP_LOAD_TIMEOUT,
  });
  await expect(page.getByRole('button', { name: '1 hr' })).toHaveAttribute('aria-pressed', 'true');

  // A reminder offers the user's times.
  await page.goto('/');
  await addTracker(page, 'Gutters', 7, daysAgo(10));
  await openDetail(page, 'Gutters');
  await page.getByRole('button', { name: 'Add reminder' }).click();
  await expect(
    page
      .getByRole('dialog', { name: 'New reminder' })
      .getByRole('radio', { name: /^Morning, 0?7:30/ }),
  ).toBeChecked();
});

test('a reminder’s notification opens its tracker, with Bounce one tap away', async ({
  page,
  isMobile,
}) => {
  const account = await signUp(page);
  await addTracker(page, 'Water filter', 7, daysAgo(10));
  const [row] = await shownRows(page, 'trackers');
  const id = String(row?.id);

  // As the service worker opens it, for this account.
  await page.goto(`/?account=${encodeURIComponent(account.user.id)}&tracker=${id}`);
  const shown = detail(page, 'Water filter', isMobile);
  await expect(shown).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
  // The link is a moment's: the address no longer opens it.
  await expect(page).toHaveURL((url) => !url.searchParams.has('tracker'));
  await shown.getByRole('button', { name: 'Bounce', exact: true }).click();
  await expect(shown.getByText('Water filter bounced.')).toBeVisible();

  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Pulse' })).toBeVisible({
    timeout: APP_LOAD_TIMEOUT,
  });
  await expect(shown).toBeHidden();
});
