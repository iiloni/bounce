import { expect, type Page, test } from '@playwright/test';
import { choose, openTrackers, signUp, tracker } from './helpers';

/** A tracker's detail: beside the page where the screen splits, in a sheet on a phone. */
const detail = (page: Page, name: string, isMobile: boolean) =>
  isMobile
    ? page.getByRole('dialog', { name, exact: true })
    : page.getByRole('complementary', { name, exact: true });

const openDetail = (page: Page, name: string) =>
  tracker(page, name).getByRole('button', { name, exact: true }).click();

test('a tracker is made with all it can have, then read, edited, bounced and deleted', async ({
  page,
  isMobile,
}) => {
  await signUp(page);
  await page.getByRole('button', { name: 'New tracker', exact: true }).click();
  const form = page.getByRole('form', { name: 'New tracker' });
  await form.getByLabel('Name', { exact: true }).fill('Rent');
  // Enter moves on, a step at a time.
  await form.getByLabel('Name', { exact: true }).press('Enter');
  await expect(form.getByRole('heading', { name: /How often\?/ })).toBeFocused();
  await expect(form.getByText('Resets from when you finish')).toBeVisible();
  await choose(form, 'Fixed calendar');
  await expect(form.getByText('Anchored to the calendar')).toBeVisible();
  await form.getByLabel('Period', { exact: true }).selectOption('monthly');
  await choose(form, 'A weekday');
  await form.getByLabel('Which one').selectOption('1');
  await form.getByLabel('Weekday', { exact: true }).selectOption('1');
  await expect(form.getByText(/^Next on Monday/)).toBeVisible();
  await form.getByRole('button', { name: 'Next' }).click();
  await choose(form, 'Unknown / Never');
  await form.getByRole('button', { name: /^Add details/ }).click();

  // A new tag from the primary picker starts with a color no tag holds, and is picked at once.
  await form
    .getByRole('group', { name: 'Primary tag' })
    .getByRole('button', { name: 'New tag' })
    .click();
  const sheet = page.getByRole('dialog', { name: 'New tag' });
  await sheet.getByLabel('Name', { exact: true }).fill('Home admin');
  await sheet.getByRole('button', { name: 'Teal', exact: true }).click();
  await sheet.getByRole('button', { name: 'Wallet', exact: true }).click();
  await sheet.getByRole('button', { name: 'Save tag' }).click();
  await expect(sheet).toBeHidden();
  await expect(form.getByRole('button', { name: 'Teal: Home admin' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await form
    .getByRole('region', { name: 'Secondary tags' })
    .getByRole('button', { name: 'New tag' })
    .click();
  await sheet.getByLabel('Name', { exact: true }).fill('Monthly');
  // Enter saves the tag, not the tracker's form beneath it.
  await sheet.getByLabel('Name', { exact: true }).press('Enter');
  await expect(sheet).toBeHidden();
  await expect(form.getByRole('checkbox', { name: 'Monthly' })).toBeChecked();
  await choose(form, '15 min');

  await form.getByRole('button', { name: /Timing & Severity/ }).click();
  await choose(form, 'Steep');
  await choose(form, 'Custom late window');
  await form.getByLabel('Late window in days').fill('3');
  await form.getByRole('button', { name: 'Create tracker' }).click();
  await expect(form).toBeHidden();

  await openDetail(page, 'Rent');
  const shown = detail(page, 'Rent', isMobile);
  await expect(shown.getByText('Not logged yet').first()).toBeVisible();
  await expect(shown.getByText(/^Every month on the first Monday · Next /)).toBeVisible();
  await expect(shown.getByText('Fixed calendar. Anchored to the calendar')).toBeVisible();
  await expect(shown.getByText('Home admin')).toBeVisible();
  await expect(shown.getByText('Monthly', { exact: true })).toBeVisible();
  await expect(shown.getByText('15 min')).toBeVisible();
  await expect(shown.getByText('Steep escalation')).toBeVisible();

  await shown.getByRole('button', { name: 'Edit' }).click();
  await expect(page).toHaveURL(/\/trackers\/[^/]+\/edit$/);
  await expect(shown).toBeHidden();
  const edit = page.getByRole('form', { name: 'Edit Rent' });
  await expect(edit.getByLabel('Name', { exact: true })).toBeFocused();
  await expect(edit.getByRole('checkbox', { name: 'Monthly' })).toBeChecked();
  await edit.getByLabel('Name', { exact: true }).fill('Rent and bills');
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(edit).toBeHidden();
  const renamed = detail(page, 'Rent and bills', isMobile);
  await expect(renamed.getByRole('button', { name: 'Bounce' })).toBeVisible();

  await renamed.getByRole('button', { name: 'Bounce' }).click();
  await expect(renamed.getByText('Rent and bills bounced.')).toBeVisible();
  await expect(renamed.getByText('Not logged yet')).toHaveCount(0);
  await renamed.getByRole('button', { name: 'Undo' }).click();
  await expect(renamed.getByText('Not logged yet').first()).toBeVisible();

  await renamed.getByRole('button', { name: 'Delete tracker' }).click();
  await expect(renamed).toBeHidden();
  await expect(tracker(page, 'Rent and bills')).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(tracker(page, 'Rent and bills')).toBeVisible();
});

test('Cancel leaves an edit for the detail, saving nothing, and Back from the page too', async ({
  page,
  isMobile,
}) => {
  await signUp(page);
  await page.getByRole('button', { name: 'New tracker', exact: true }).click();
  const form = page.getByRole('form', { name: 'New tracker' });
  await form.getByLabel('Name', { exact: true }).fill('Bed sheets');
  await form.getByRole('button', { name: 'Next' }).click();
  await form.getByRole('button', { name: 'Next' }).click();
  await form.getByRole('button', { name: 'Create tracker' }).click();
  await expect(form).toBeHidden();
  // Done today, it is Fresh, which Pulse keeps collapsed: Trackers lists it.
  await openTrackers(page);

  const name = tracker(page, 'Bed sheets').getByRole('button', {
    name: 'Bed sheets',
    exact: true,
  });
  await name.focus();
  await page.keyboard.press('Enter');
  const shown = detail(page, 'Bed sheets', isMobile);
  await expect(shown.getByText('In 7d')).toBeVisible();
  await expect(shown.getByText('0d / 7d · Last')).toBeVisible();
  await shown.getByRole('button', { name: 'Edit' }).click();
  const edit = page.getByRole('form', { name: 'Edit Bed sheets' });
  await edit.getByLabel('Name', { exact: true }).fill('Sheets');
  await edit.getByRole('button', { name: 'Cancel' }).click();
  await expect(edit).toBeHidden();
  await expect(shown.getByRole('button', { name: 'Edit' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(shown).toBeHidden();
  await expect(name).toBeVisible();

  // The browser's Back leaves an edit as well, with nothing saved.
  await openDetail(page, 'Bed sheets');
  await shown.getByRole('button', { name: 'Edit' }).click();
  await edit.getByLabel('Name', { exact: true }).fill('Sheets');
  await page.goBack();
  await expect(edit).toBeHidden();
  await expect(name).toBeVisible();
});
