import { expect, type Page, test } from '@playwright/test';
import {
  choose,
  createTracker,
  dockPanel,
  nextStep,
  openTrackers,
  signUp,
  tracker,
  trackerDetail,
} from './helpers';

const openDetail = (page: Page, name: string) =>
  tracker(page, name).getByRole('button', { name, exact: true }).click();

const toast = (page: Page, text: string | RegExp) =>
  page.locator('[data-sonner-toast]').filter({ hasText: text });

test('a tracker is made with all it can have, then read, edited in place, bounced and deleted', async ({
  page,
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
  await choose(form, 'Monthly');
  await choose(form, 'A weekday');
  await choose(form, 'First');
  await choose(form, 'Monday');
  await expect(form.getByText(/^Next on Monday/)).toBeVisible();
  // The preview shows the tracker as it is made.
  await expect(form.getByRole('region', { name: 'Preview' })).toContainText(
    'Every month on the first Monday',
  );
  await nextStep(page);
  await choose(form, 'Unknown / Never');
  await form.getByRole('button', { name: /^Tags/ }).click();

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
  await form.getByRole('button', { name: /^Duration & energy/ }).click();
  await choose(form, '15 min');

  await form.getByRole('button', { name: /^Timing & Severity/ }).click();
  await choose(form, 'Steep');
  await choose(form, 'Custom late window');
  await form.getByLabel('Late window in days').fill('3');
  await createTracker(page);
  await expect(form).toBeHidden();

  await openDetail(page, 'Rent');
  const shown = trackerDetail(page, 'Rent');
  await expect(page).toHaveURL(/[?&]tracker=/);
  await expect(shown.getByText('Not logged yet').first()).toBeVisible();
  await expect(shown.getByText(/^Every month on the first Monday · Next /)).toBeVisible();
  // The schedule names its type to a screen reader alone, and its fields open in the dock.
  await expect(shown.getByRole('button', { name: 'Edit schedule' })).toHaveAccessibleDescription(
    /, Fixed calendar$/,
  );
  await expect(shown.getByText('Home admin')).toBeVisible();
  await expect(shown.getByText('Monthly', { exact: true })).toBeVisible();
  await expect(shown.getByText('15 min')).toBeVisible();
  await expect(shown.getByText('Steep escalation')).toBeVisible();

  // Renamed where it stands: Enter saves, and the view takes the new name.
  const name = shown.getByLabel('Name', { exact: true });
  await name.fill('Rent and bills');
  await name.press('Enter');
  const renamed = trackerDetail(page, 'Rent and bills');
  await expect(renamed).toBeVisible();

  // Each group of fields opens in place; Save writes only it.
  await renamed.getByRole('button', { name: 'Edit duration and energy' }).click();
  const effort = renamed.getByRole('form', { name: 'Edit duration and energy' });
  await choose(effort, '30 min');
  await choose(effort, 'High');
  await effort.getByRole('button', { name: 'Save' }).click();
  await expect(effort).toBeHidden();
  await expect(renamed.getByText('30 min · High energy')).toBeVisible();

  await renamed.getByRole('button', { name: 'Edit schedule' }).click();
  const schedule = renamed.getByRole('form', { name: 'Edit schedule' });
  await choose(schedule, 'Weekly');
  await schedule.getByRole('button', { name: 'Save' }).click();
  await expect(schedule).toBeHidden();
  await expect(renamed.getByRole('button', { name: 'Edit schedule' })).toContainText(
    /Every week on /,
  );

  // Tags change from the dock, each saved as it is picked.
  await renamed.getByRole('button', { name: 'Tags', exact: true }).click();
  const tags = dockPanel(renamed, 'Tags');
  await tags.getByRole('checkbox', { name: 'Monthly' }).click();
  await expect(renamed.getByRole('region', { name: 'Tracker tags' })).not.toContainText('Monthly');
  await page.keyboard.press('Escape');
  await expect(tags).toBeHidden();
  await expect(renamed).toBeVisible();

  // One-tap Bounce, with Undo in a toast.
  await renamed.getByRole('button', { name: 'Bounce', exact: true }).click();
  await expect(renamed.getByText('Not logged yet')).toHaveCount(0);
  await toast(page, 'Bounced Rent and bills').getByRole('button', { name: 'Undo' }).click();
  await expect(renamed.getByText('Not logged yet').first()).toBeVisible();

  await renamed.getByRole('button', { name: 'Delete tracker' }).click();
  await expect(renamed).toBeHidden();
  await expect(tracker(page, 'Rent and bills')).toHaveCount(0);
  await toast(page, 'Rent and bills deleted.').getByRole('button', { name: 'Undo' }).click();
  await expect(tracker(page, 'Rent and bills')).toBeVisible();
});

test('Cancel and Escape leave a group of fields unsaved, and Escape, Close and Back leave the view', async ({
  page,
  isMobile,
}) => {
  await signUp(page);
  await page.getByRole('button', { name: 'New tracker', exact: true }).click();
  const form = page.getByRole('form', { name: 'New tracker' });
  await form.getByLabel('Name', { exact: true }).fill('Bed sheets');
  await nextStep(page);
  await nextStep(page);
  await createTracker(page);
  await expect(form).toBeHidden();
  // Done today, it is Fresh, which Pulse keeps collapsed: Trackers lists it.
  await openTrackers(page);

  const name = tracker(page, 'Bed sheets').getByRole('button', {
    name: 'Bed sheets',
    exact: true,
  });
  await name.focus();
  await page.keyboard.press('Enter');
  const shown = trackerDetail(page, 'Bed sheets');
  await expect(shown.getByText('In 7d')).toBeVisible();
  await expect(shown.getByText('0d / 7d · Last')).toBeVisible();
  if (isMobile) {
    // Over the whole screen, the page below takes no input while the view is open.
    await expect(page.locator('[data-page-column]')).toHaveAttribute('inert', '');
  } else {
    // Beside the page, which stays usable and narrows for it.
    await expect(page.locator('[data-detail-pane]')).toContainText('Bed sheets');
    await expect(page.locator('[data-page-column]')).not.toHaveAttribute('inert');
  }

  await shown.getByRole('button', { name: 'Edit schedule' }).click();
  const schedule = shown.getByRole('form', { name: 'Edit schedule' });
  await choose(schedule, 'Other interval');
  await schedule.getByLabel('Every', { exact: true }).fill('9');
  await schedule.getByRole('button', { name: 'Cancel' }).click();
  await expect(schedule).toBeHidden();
  await expect(shown.getByText('In 7d')).toBeVisible();

  // Escape leaves the fields first, then a renamed title, and only then the view.
  await shown.getByRole('button', { name: 'Edit schedule' }).click();
  await choose(schedule, 'Other interval');
  await schedule.getByLabel('Every', { exact: true }).fill('9');
  await page.keyboard.press('Escape');
  await expect(schedule).toBeHidden();
  await expect(shown).toBeVisible();
  const title = shown.getByLabel('Name', { exact: true });
  await title.fill('Sheets');
  await title.press('Escape');
  await expect(title).toHaveValue('Bed sheets');
  await expect(shown).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(shown).toBeHidden();
  await expect(shown.getByText('In 7d')).toHaveCount(0);
  await expect(page).toHaveURL((url) => !url.searchParams.has('tracker'));
  // Focus goes back to what opened it.
  await expect(name).toBeFocused();

  await openDetail(page, 'Bed sheets');
  await shown.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(shown).toBeHidden();

  // The browser's Back leaves it too, and Forward opens it again.
  await openDetail(page, 'Bed sheets');
  await expect(shown).toBeVisible();
  await page.goBack();
  await expect(shown).toBeHidden();
  await expect(name).toBeVisible();
  await page.goForward();
  await expect(shown).toBeVisible();

  if (!isMobile) {
    // It stays open beside the next page, and that page's own tab closes it.
    const dock = page.getByRole('navigation', { name: 'Main' });
    await dock.getByRole('link', { name: 'Insights' }).click();
    await expect(page).toHaveURL(/\/insights\?tracker=/);
    await expect(shown).toBeVisible();
    await dock.getByRole('link', { name: 'Insights' }).click();
    await expect(shown).toBeHidden();
    await dock.getByRole('link', { name: 'Trackers' }).click();
    await openDetail(page, 'Bed sheets');
  }

  // An old link to the edit form opens the view.
  const id = new URL(page.url()).searchParams.get('tracker');
  await page.goto(`/trackers/${id}/edit`);
  await expect(shown).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/trackers\\?tracker=${id}$`));
});
