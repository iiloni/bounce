import { expect, type Locator, test } from '@playwright/test';
import {
  APP_LOAD_TIMEOUT,
  addTracker,
  choose,
  dockPanel,
  expectAgreement,
  openTrackerDetail,
  serverRows,
  shownRows,
  signUp,
  tracker,
  trackerDetail,
} from './helpers';

/** A date some days before today, on the UTC home's calendar. */
const daysAgo = (days: number) =>
  new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

/** A quick time's pill, whatever the clock writes beside its name. */
const quickTime = (scope: Locator, name: string) =>
  scope
    .locator('label')
    .filter({ has: scope.page().getByRole('radio', { name: new RegExp(`^${name},`) }) })
    .click();

test('reminders are set, changed, removed and put back from a tracker’s dock', async ({ page }) => {
  const account = await signUp(page);
  // Every 7 days, last done 10 days ago: due, so its card is in Needs Bounce.
  await addTracker(page, 'Bed sheets', 7, daysAgo(10));
  await openTrackerDetail(page, 'Bed sheets');
  const shown = trackerDetail(page, 'Bed sheets');
  const listed = shown.getByRole('region', { name: 'Tracker reminders' });

  // None is set until the user sets one, and the dock's bell opens straight on a new one.
  await expect(listed).toHaveCount(0);
  await shown.getByRole('button', { name: 'Add reminder' }).click();
  const sheet = dockPanel(shown, 'Reminders');
  await expect(sheet.getByRole('heading', { name: 'New reminder' })).toBeVisible();
  await choose(sheet, 'Day before');
  await quickTime(sheet, 'Evening');
  await sheet.getByRole('switch', { name: 'Every day until done' }).click();
  await sheet.getByRole('button', { name: 'Set reminder' }).click();
  await expect(sheet).toBeHidden();
  const due = listed.getByRole('button', {
    name: /^Reminder: 1 day before, .+, every day until done\./,
  });
  await expect(due).toBeVisible();
  await expectAgreement(page, account, ['reminders']);
  expect(await serverRows(page.request, account, 'reminders')).toMatchObject([
    { kind: 'due', daysBefore: 1, time: '18:00', repeatDaily: true },
  ]);

  // A reminder under the details opens in the dock to be changed.
  await due.click();
  const editing = dockPanel(shown, 'Reminders');
  await expect(editing.getByRole('heading', { name: 'Reminder', exact: true })).toBeVisible();
  await choose(editing, 'On the day');
  await editing.getByRole('button', { name: 'Save' }).click();
  await expect(editing).toBeHidden();
  await expect(listed.getByRole('button', { name: /^Reminder: On the due date/ })).toBeVisible();

  // Just once, tomorrow evening: Pulse's card says so quietly. The bell lists those set first.
  await shown.getByRole('button', { name: 'Reminders', exact: true }).click();
  await sheet.getByRole('button', { name: 'Add reminder' }).click();
  await choose(sheet, 'Just once');
  await choose(sheet, 'Tomorrow');
  await quickTime(sheet, 'Evening');
  await expect(sheet.getByRole('status')).toHaveText(/^Rings Tomorrow /);
  await sheet.getByRole('button', { name: 'Set reminder' }).click();
  const once = listed.getByRole('button', { name: /^Reminder: Tomorrow .+\. Just once$/ });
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

  // Removed with Undo in a toast, which the view leaves reachable.
  await openTrackerDetail(page, 'Bed sheets');
  await once.click();
  await editing.getByRole('button', { name: 'Remove reminder' }).click();
  await expect(once).toHaveCount(0);
  await page
    .locator('[data-sonner-toast]')
    .filter({ hasText: 'Reminder removed.' })
    .getByRole('button', { name: 'Undo' })
    .click();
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
  await openTrackerDetail(page, 'Gutters');
  const gutters = trackerDetail(page, 'Gutters');
  await gutters.getByRole('button', { name: 'Add reminder' }).click();
  await expect(
    dockPanel(gutters, 'Reminders').getByRole('radio', { name: /^Morning, 0?7:30/ }),
  ).toBeChecked();
});

test('a reminder’s notification opens its tracker, with Bounce one tap away', async ({ page }) => {
  const account = await signUp(page);
  await addTracker(page, 'Water filter', 7, daysAgo(10));
  const [row] = await shownRows(page, 'trackers');
  const id = String(row?.id);

  // As the service worker opens it, for this account.
  await page.goto(`/?account=${encodeURIComponent(account.user.id)}&tracker=${id}`);
  const shown = trackerDetail(page, 'Water filter');
  await expect(shown).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
  // The link is the view's own address: the account goes, the tracker stays.
  await expect(page).toHaveURL((url) => url.searchParams.get('tracker') === id);
  await expect(page).toHaveURL((url) => !url.searchParams.has('account'));
  await shown.getByRole('button', { name: 'Bounce', exact: true }).click();
  await expect(
    page.locator('[data-sonner-toast]').filter({ hasText: 'Bounced Water filter' }),
  ).toBeVisible();

  // A reload keeps it open; closing it, with no history behind it, leaves Pulse.
  await page.reload();
  await expect(shown).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
  await shown.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(shown).toBeHidden();
  await expect(page.getByRole('heading', { level: 1, name: 'Pulse' })).toBeVisible();
  await expect(page).toHaveURL((url) => !url.searchParams.has('tracker'));
});
