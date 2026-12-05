import { expect, type Locator, type Page, test } from '@playwright/test';
import { addDays, dateInZone } from '../packages/shared/src/engine/dates.ts';
import {
  addTracker,
  disconnect,
  pickDate,
  SYNC_TIMEOUT,
  shownRows,
  signUp,
  syncStatus,
  tracker,
} from './helpers';

/** The zone of the tests' homes, where midnight is hours away. */
const ZONE = new Date().getUTCHours() < 18 ? 'UTC' : 'Pacific/Fiji';
const today = () => dateInZone(new Date(), ZONE);
const daysAgo = (days: number) => addDays(today(), -days);

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** A date as the app writes it. */
const written = (date: string) => {
  const short = `${MONTHS[Number(date.slice(5, 7)) - 1]} ${Number(date.slice(8))}`;
  return date.slice(0, 4) === today().slice(0, 4) ? short : `${short}, ${date.slice(0, 4)}`;
};

const section = (page: Page, name: string) =>
  page.getByRole('region', { name: new RegExp(`^${name}`) });
const toast = (page: Page, text: string | RegExp) =>
  page.locator('[data-sonner-toast]').filter({ hasText: text });
const logSheet = (page: Page) => page.getByRole('dialog', { name: 'Log past date' });

/** Picks a date in a picker that may show a month before it, as an entry's correction does. */
async function pickLater(scope: Locator, date: string) {
  const day = scope.locator(`[data-date="${date}"]`);
  if (!(await day.isVisible())) await scope.getByRole('button', { name: 'Next month' }).click();
  await pickDate(scope, date);
}

/** A tracker's detail: beside the page where the screen splits, in a sheet on a phone. */
const detail = (page: Page, name: string, isMobile: boolean) =>
  isMobile
    ? page.getByRole('dialog', { name, exact: true })
    : page.getByRole('complementary', { name, exact: true });

test('a past date is logged from a Pulse card’s menu or a long-press, offline, with Undo', async ({
  page,
  context,
  isMobile,
}) => {
  await signUp(page, ZONE);
  await addTracker(page, 'Bed sheets', 14, daysAgo(20));
  const card = tracker(page, 'Bed sheets');
  await expect(card).toContainText('6d overdue');
  const sheet = logSheet(page);

  const reconnect = await disconnect(context);
  if (isMobile) {
    // A touch screen has no menu on the card: a long-press is the way.
    await expect(card.getByRole('button', { name: 'More for Bed sheets' })).toHaveCount(0);
    await card.getByText('6d overdue').hover();
    await page.mouse.down();
    await expect(sheet).toBeVisible();
    await page.mouse.up();
  } else {
    await card.getByRole('button', { name: 'More for Bed sheets' }).click();
    await page.getByRole('menuitem', { name: 'Log past date' }).click();
  }
  await expect(sheet.getByText('When was Bed sheets done?')).toBeVisible();
  await pickDate(sheet, daysAgo(5));
  await sheet.getByRole('button', { name: 'Log it' }).click();
  await expect(sheet).toBeHidden();
  await expect(toast(page, `Logged Bed sheets for ${written(daysAgo(5))}`)).toBeVisible();
  // It reads as done five days ago at once, and leaves Needs Bounce.
  await expect(section(page, 'Needs Bounce').getByRole('article')).toHaveCount(0);

  await toast(page, 'Logged Bed sheets').getByRole('button', { name: 'Undo' }).click();
  await expect(card).toContainText('6d overdue');

  // Held still on the card, it opens the same sheet; the click that ends the hold does nothing.
  const status = card.getByText('6d overdue');
  await status.hover();
  await page.mouse.down();
  await expect(sheet).toBeVisible();
  await page.mouse.up();
  await expect(sheet.getByText('When was Bed sheets done?')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(card).toContainText('6d overdue');

  await reconnect();
  await expect(syncStatus(page)).toHaveCount(0, { timeout: SYNC_TIMEOUT });
  await expect.poll(async () => (await shownRows(page, 'completions')).length).toBe(1);
});

test('tracker detail logs, edits and removes completions offline, and Undo restores them', async ({
  page,
  context,
  isMobile,
}) => {
  await signUp(page, ZONE);
  await addTracker(page, 'Bed sheets', 14, daysAgo(20));
  await tracker(page, 'Bed sheets')
    .getByRole('button', { name: 'Bed sheets', exact: true })
    .click();
  const shown = detail(page, 'Bed sheets', isMobile);
  const history = shown.getByRole('region', { name: 'History' });
  const entries = history.getByRole('list', { name: 'Entries' }).getByRole('listitem');
  await expect(entries).toHaveCount(1);
  await expect(entries.first()).toContainText('Last done, entered with the tracker');

  const reconnect = await disconnect(context);
  await history.getByRole('button', { name: 'Log past date' }).click();
  const sheet = logSheet(page);
  await pickDate(sheet, daysAgo(10));
  await sheet.getByRole('button', { name: 'Add time of day' }).click();
  await sheet.getByLabel('Time of day').fill('08:15');
  await sheet.getByRole('button', { name: 'Log it' }).click();
  await expect(sheet).toBeHidden();
  await expect(history.getByText(`Logged ${written(daysAgo(10))}.`)).toBeVisible();
  await expect(entries).toHaveCount(2);
  await expect(entries.first()).toContainText(`Due ${written(daysAgo(6))} · 4 days before due`);
  await expect(entries.first()).toContainText(/8:15|08:15/);
  await expect(shown.getByText(`10d / 14d · Last ${written(daysAgo(10))}`)).toBeVisible();

  // Moved later, with a note: what it says follows at once, and so does the tracker.
  await entries.first().getByRole('button').click();
  const edit = page.getByRole('dialog', { name: 'Edit entry' });
  await expect(edit.getByLabel('Time of day')).toHaveValue('08:15');
  await pickLater(edit, daysAgo(3));
  await edit.getByLabel('Note').fill('Fitted set');
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(edit).toBeHidden();
  await expect(entries.first()).toContainText(`Due ${written(daysAgo(6))} · 3 days after due`);
  await expect(entries.first()).toContainText('Fitted set');
  await expect(shown.getByText(`3d / 14d · Last ${written(daysAgo(3))}`)).toBeVisible();

  await entries.first().getByRole('button').click();
  await edit.getByRole('button', { name: 'Remove entry' }).click();
  await expect(edit).toBeHidden();
  await expect(history.getByText(`Removed the entry for ${written(daysAgo(3))}.`)).toBeVisible();
  await expect(entries).toHaveCount(1);
  await expect(shown.getByText('6d overdue')).toBeVisible();

  await history.getByRole('button', { name: 'Undo' }).click();
  await expect(entries).toHaveCount(2);
  await expect(entries.first()).toContainText(`Due ${written(daysAgo(6))} · 3 days after due`);
  await expect(entries.first()).toContainText('Fitted set');

  await reconnect();
  await expect(syncStatus(page)).toHaveCount(0, { timeout: SYNC_TIMEOUT });
  await expect
    .poll(async () =>
      (await shownRows(page, 'completions'))
        .map(({ completedOn, dueOn, note }) => ({ completedOn, dueOn, note }))
        .sort((a, b) => String(a.completedOn).localeCompare(String(b.completedOn))),
    )
    .toEqual([
      { completedOn: daysAgo(20), dueOn: null, note: null },
      { completedOn: daysAgo(3), dueOn: daysAgo(6), note: 'Fitted set' },
    ]);
});
