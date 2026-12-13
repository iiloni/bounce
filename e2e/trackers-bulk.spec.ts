import { expect, type Page, test } from '@playwright/test';
import {
  disconnect,
  expectAgreement,
  expectStored,
  openTrackers,
  SYNC_TIMEOUT,
  serverRows,
  shownRows,
  signUp,
  tracker,
} from './helpers';

/** A home with tags and four trackers across them, made on the device. */
async function seedHome(page: Page) {
  await page.evaluate(async () => {
    const { createTag } = await import(/* @vite-ignore */ '/src/lib/tags.ts');
    const { createTracker } = await import(/* @vite-ignore */ '/src/lib/trackers.ts');
    const home = createTag('Home', { color: 'teal', icon: 'house' });
    const car = createTag('Car', { color: 'amber', icon: 'car' });
    const quick = createTag('Quick');
    const days = (every: number) => ({
      scheduleType: 'relative' as const,
      schedule: { every, unit: 'day' as const },
    });
    createTracker({ ...days(90), name: 'Tyres', primaryTagId: car, priority: 'high' }, null);
    createTracker({ ...days(14), name: 'Bed sheets', primaryTagId: home }, null, [quick]);
    createTracker({ ...days(30), name: 'Descale kettle', primaryTagId: home, leadDays: 3 }, null);
    createTracker({ ...days(30), name: 'Rent' }, null);
  });
  await expectStored(page, 'trackers', 4);
  await expectStored(page, 'trackerTags', 1);
}

/** The selection's actions, in the page header's toolbar. */
const bar = (page: Page) => page.getByRole('toolbar', { name: 'Selected trackers' });
/** The header's count of what is selected. */
const count = (page: Page, selected: number) =>
  page.getByRole('status', { name: new RegExp(`^${selected} selected`) });
const toast = (page: Page, text: string) =>
  page.locator('[data-sonner-toast]').filter({ hasText: text });
const selectedCards = (page: Page) =>
  page
    .locator('article[data-selected]')
    .evaluateAll((cards) => cards.map((card) => card.getAttribute('aria-label')));
const priorities = async (page: Page) => {
  const rows = await byName(page);
  return ['Tyres', 'Bed sheets', 'Descale kettle', 'Rent'].map((name) => rows[name]?.priority);
};
const byName = async (page: Page) =>
  Object.fromEntries(
    (await shownRows(page, 'trackers')).map((row) => [row.name as string, row]),
  ) as Record<string, Record<string, unknown>>;

/**
 * Selects the catalog's first three cards, Tyres, Bed sheets and Descale kettle: on a desktop
 * with the check a card's corner offers on hover and Shift on another, on a phone with a long-press and then taps.
 */
async function selectThree(page: Page, isMobile: boolean) {
  if (isMobile) {
    // On its status, away from its controls.
    await tracker(page, 'Tyres').locator('p').first().click({ delay: 700 });
    await expect(count(page, 1)).toBeVisible();
    await tracker(page, 'Bed sheets').click();
    await tracker(page, 'Descale kettle').click();
  } else {
    await tracker(page, 'Tyres').hover();
    await tracker(page, 'Tyres').getByRole('button', { name: 'Select Tyres' }).click();
    await tracker(page, 'Descale kettle').click({ modifiers: ['Shift'] });
  }
  await expect.poll(() => selectedCards(page)).toEqual(['Tyres', 'Bed sheets', 'Descale kettle']);
  await expect(count(page, 3)).toBeVisible();
}

test('edits and deletes several trackers together offline, each with Undo', async ({
  page,
  context,
  isMobile,
}) => {
  const account = await signUp(page);
  await openTrackers(page);
  await seedHome(page);
  const reconnect = await disconnect(context);

  await selectThree(page, isMobile);
  await bar(page).getByRole('button', { name: 'Priority & timing' }).click();
  const timing = page.getByRole('dialog', { name: 'Priority & timing of 3 trackers' });
  await timing.locator('label').filter({ hasText: /^Low$/ }).click();
  await timing.getByRole('button', { name: 'Apply to 3 trackers' }).click();
  await expect(timing).toBeHidden();
  await expect.poll(() => priorities(page)).toEqual(['low', 'low', 'low', 'normal']);
  await toast(page, 'Updated 3 trackers.').getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => priorities(page)).toEqual(['high', 'normal', 'normal', 'normal']);

  // The selection stays for the next change.
  await expect(count(page, 3)).toBeVisible();
  await bar(page).getByRole('button', { name: 'Tags' }).click();
  const tags = page.getByRole('dialog', { name: 'Tags of 3 trackers' });
  await tags.getByRole('button', { name: /: Car$/ }).click();
  await tags.getByRole('checkbox', { name: 'Quick' }).check();
  await tags.getByRole('button', { name: 'Apply to 3 trackers' }).click();
  await expect(tags).toBeHidden();
  await expect.poll(async () => (await shownRows(page, 'trackerTags')).length).toBe(3);
  const car = (await byName(page)).Tyres?.primaryTagId;
  await expect
    .poll(async () => {
      const rows = await byName(page);
      return [rows['Bed sheets']?.primaryTagId, rows['Descale kettle']?.primaryTagId];
    })
    .toEqual([car, car]);

  await bar(page).getByRole('button', { name: 'Delete' }).click();
  await expect(bar(page)).toBeHidden();
  await expect(page.getByRole('button', { name: /^Deleted/ })).toContainText('3');
  await toast(page, '3 trackers deleted.').getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('button', { name: /^Deleted/ })).toBeHidden();
  await expect(tracker(page, 'Tyres')).toBeVisible();

  await reconnect();
  await expectAgreement(page, account, ['trackers', 'trackerTags']);
});

test('restores and removes deleted trackers for good, alone or together', async ({
  page,
  isMobile,
}) => {
  const account = await signUp(page);
  await openTrackers(page);
  await seedHome(page);
  await selectThree(page, isMobile);
  await bar(page).getByRole('button', { name: 'Delete' }).click();

  const deleted = page.getByRole('button', { name: /^Deleted/ });
  await deleted.click();
  await page.getByRole('button', { name: 'Restore Bed sheets', exact: true }).click();
  await expect(tracker(page, 'Bed sheets')).toBeVisible();

  await page.getByRole('button', { name: 'Remove Tyres for good', exact: true }).click();
  const confirm = page.getByRole('dialog', { name: 'Remove Tyres for good?' });
  await expect(confirm).toContainText('This cannot be undone.');
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toBeHidden();

  await expect(deleted).toContainText('2');
  await page.getByRole('checkbox', { name: 'Choose all' }).check();
  await page.getByRole('button', { name: 'Remove for good' }).click();
  const all = page.getByRole('dialog', { name: 'Remove 2 trackers for good?' });
  await all.getByRole('button', { name: 'Remove for good' }).click();
  await expect(deleted).toBeHidden();
  await expect
    .poll(
      async () => (await serverRows(page.request, account, 'trackers')).map((row) => row.name),
      {
        timeout: SYNC_TIMEOUT,
      },
    )
    .toEqual(expect.arrayContaining(['Bed sheets', 'Rent']));
  await expectAgreement(page, account, ['trackers']);
  expect((await shownRows(page, 'trackers')).map((row) => row.name).sort()).toEqual([
    'Bed sheets',
    'Rent',
  ]);
});

test('selects every card with Ctrl+A and lets them go with Escape', async ({ page, isMobile }) => {
  test.skip(isMobile, 'A keyboard shortcut');
  await signUp(page);
  await openTrackers(page);
  await seedHome(page);
  await tracker(page, 'Rent').click({ modifiers: ['ControlOrMeta'] });
  await expect(count(page, 1)).toBeVisible();
  await page.keyboard.press('ControlOrMeta+a');
  await expect(count(page, 4)).toBeVisible();
  await expect(bar(page).getByRole('button', { name: 'Select all' })).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(bar(page)).toBeHidden();
  // Out of selection a tap opens the tracker as before.
  await tracker(page, 'Rent').getByRole('button', { name: 'Rent', exact: true }).click();
  await expect(page.getByRole('complementary', { name: 'Rent', exact: true })).toBeVisible();
});
