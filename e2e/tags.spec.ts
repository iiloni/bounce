import { expect, type Page, test } from '@playwright/test';
import {
  addTag,
  disconnect,
  expectAgreement,
  expectTags,
  openTags,
  saveTagForm,
  serverRows,
  signUp,
  syncStatus,
  tag,
  tagSheet,
  tagsSection,
  tracker,
} from './helpers';

/** The tags in Settings › Tags, as their paths, in the order they show. */
const shownPaths = (page: Page) =>
  tagsSection(page)
    .getByRole('button', { name: /^Edit / })
    .evaluateAll((buttons) =>
      buttons.map((button) => button.getAttribute('aria-label')?.replace(/^Edit /, '')),
    );

async function addChild(page: Page, parent: string, name: string) {
  await tagsSection(page)
    .getByRole('button', { name: `Add a tag under ${parent}`, exact: true })
    .click();
  await expect(tagSheet(page, 'New tag').getByLabel('Parent tag')).toHaveValue(/.+/);
  await saveTagForm(page, 'New tag', name);
  await expect(tagSheet(page, 'New tag')).toHaveCount(0);
}

async function menu(page: Page, name: string, item: string) {
  await tagsSection(page)
    .getByRole('button', { name: `More for ${name}`, exact: true })
    .click();
  await page.getByRole('menuitem', { name: item }).click();
  await expect(page.getByRole('menu')).toHaveCount(0);
}

test('tags are made, nested, colored, moved, ordered and deleted in Settings › Tags', async ({
  page,
}) => {
  const account = await signUp(page);
  await addTag(page, 'Home');
  await addTag(page, 'Garden');
  await addChild(page, 'Home', 'Kitchen');
  await addChild(page, 'Home', 'Bathroom');
  expect(await shownPaths(page)).toEqual(['Garden', 'Home', 'Home / Bathroom', 'Home / Kitchen']);

  // Only a top-level tag has a color and an icon, and each color is one tag's.
  await tagsSection(page).getByRole('button', { name: 'Edit Home', exact: true }).click();
  const edit = tagSheet(page, 'Edit tag');
  await edit.getByRole('button', { name: 'Teal', exact: true }).click();
  await edit.getByRole('button', { name: 'House', exact: true }).click();
  await edit.getByRole('button', { name: 'Save tag' }).click();
  await expect(edit).toHaveCount(0);
  await tagsSection(page).getByRole('button', { name: 'Edit Garden', exact: true }).click();
  const taken = edit.getByRole('button', { name: 'Teal', exact: true });
  await expect(taken).toHaveAttribute('aria-disabled', 'true');
  await expect(taken).toHaveAttribute('aria-pressed', 'false');
  await edit.getByRole('button', { name: 'Cancel' }).click();
  await tagsSection(page).getByRole('button', { name: 'Edit Home / Kitchen', exact: true }).click();
  await expect(edit.getByRole('group', { name: 'Color' })).toHaveCount(0);
  await edit.getByRole('button', { name: 'Cancel' }).click();

  // Siblings are put in order, and stay so.
  await menu(page, 'Kitchen', 'Move up');
  await expect
    .poll(() => shownPaths(page))
    .toEqual(['Garden', 'Home', 'Home / Kitchen', 'Home / Bathroom']);
  await tagsSection(page).getByRole('button', { name: 'More for Kitchen', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Move up' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await menu(page, 'Garden', 'Move down');
  await expect
    .poll(() => shownPaths(page))
    .toEqual(['Home', 'Home / Kitchen', 'Home / Bathroom', 'Garden']);

  // A branch moves whole, and a top-level tag that moves under another gives up its color.
  await tagsSection(page).getByRole('button', { name: 'Edit Home / Kitchen', exact: true }).click();
  await edit.getByLabel('Parent tag').selectOption({ label: 'Garden' });
  await edit.getByRole('button', { name: 'Save tag' }).click();
  await addChild(page, 'Kitchen', 'Pantry');
  await tagsSection(page).getByRole('button', { name: 'Edit Garden', exact: true }).click();
  await edit.getByLabel('Parent tag').selectOption({ label: 'Home' });
  await edit.getByRole('button', { name: 'Save tag' }).click();
  await expect
    .poll(() => shownPaths(page))
    .toEqual([
      'Home',
      'Home / Bathroom',
      'Home / Garden',
      'Home / Garden / Kitchen',
      'Home / Garden / Kitchen / Pantry',
    ]);
  // Its own branch is not offered as a parent.
  await tagsSection(page).getByRole('button', { name: 'Edit Home / Garden', exact: true }).click();
  await expect(edit.getByLabel('Parent tag').locator('option')).toHaveText([
    'None (top level)',
    'Home',
    'Home / Bathroom',
  ]);
  await edit.getByRole('button', { name: 'Cancel' }).click();

  // Deleting a branch says how many trackers lose a tag of it, counting each once.
  await page.evaluate(async () => {
    const collections = await import(/* @vite-ignore */ '/src/lib/collections.ts');
    const { createTracker } = await import(/* @vite-ignore */ '/src/lib/trackers.ts');
    const id = (name: string) =>
      [...collections.tagsCollection.values()].find((row) => row.name === name)?.id ?? '';
    const schedule = { scheduleType: 'relative', schedule: { every: 7, unit: 'day' } } as const;
    // In the branch twice, as primary and as secondary.
    createTracker({ ...schedule, name: 'Mow', primaryTagId: id('Pantry') }, null, [id('Garden')]);
    createTracker({ ...schedule, name: 'Weed' }, null, [id('Kitchen')]);
    createTracker({ ...schedule, name: 'Scrub' }, null, [id('Bathroom')]);
  });
  await menu(page, 'Garden', 'Delete');
  const confirm = tagSheet(page, 'Delete Garden?');
  await expect(confirm).toContainText(
    'This tag and the 2 tags under it will be deleted. 2 trackers have one of them, and keep everything else. This cannot be undone.',
  );
  await confirm.getByRole('button', { name: 'Delete tag' }).click();
  await expect(tag(page, 'Garden')).toHaveCount(0);
  await expect.poll(() => shownPaths(page)).toEqual(['Home', 'Home / Bathroom']);
  await expectTags(page, account, ['Bathroom', 'Home']);
  await expectAgreement(page, account);
  const trackers = await serverRows(page.request, account, 'trackers');
  expect(trackers.map(({ name, primaryTagId }) => [name, primaryTagId]).sort()).toEqual([
    ['Mow', null],
    ['Scrub', null],
    ['Weed', null],
  ]);
  expect(await serverRows(page.request, account, 'trackerTags')).toHaveLength(1);
  const [home] = (await serverRows(page.request, account, 'tags')).filter(
    ({ name }) => name === 'Home',
  );
  expect(home).toMatchObject({ color: 'teal', icon: 'house' });
});

test('tags are managed offline and reach the server once it is back', async ({ page, context }) => {
  const account = await signUp(page);
  await addTag(page, 'Kitchen');
  await expectTags(page, account, ['Kitchen']);
  const reconnect = await disconnect(context);
  await addTag(page, 'Garden');
  await addChild(page, 'Garden', 'Shed');
  await tagsSection(page).getByRole('button', { name: 'Edit Kitchen', exact: true }).click();
  await tagSheet(page, 'Edit tag').getByRole('button', { name: 'Blue', exact: true }).click();
  await saveTagForm(page, 'Edit tag', 'Pantry');
  await menu(page, 'Pantry', 'Move up');
  await expect.poll(() => shownPaths(page)).toEqual(['Pantry', 'Garden', 'Garden / Shed']);
  await menu(page, 'Shed', 'Delete');
  await tagSheet(page, 'Delete Shed?').getByRole('button', { name: 'Delete tag' }).click();
  await expect(syncStatus(page)).toContainText('Offline');

  await reconnect();
  await expectTags(page, account, ['Garden', 'Pantry']);
  await expectAgreement(page, account, ['tags']);
  await expect(syncStatus(page)).toHaveCount(0);
  await page.reload();
  await openTags(page);
  await expect.poll(() => shownPaths(page)).toEqual(['Pantry', 'Garden']);
});

test('the tracker form picks tags by color and from the tree, and its detail shows them', async ({
  page,
  isMobile,
}) => {
  const account = await signUp(page);
  await addTag(page, 'Home');
  await tagsSection(page).getByRole('button', { name: 'Edit Home', exact: true }).click();
  await tagSheet(page, 'Edit tag').getByRole('button', { name: 'Green', exact: true }).click();
  await tagSheet(page, 'Edit tag').getByRole('button', { name: 'Save tag' }).click();
  await addChild(page, 'Home', 'Kitchen');
  await addTag(page, 'Quick');

  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.getByRole('button', { name: 'New tracker', exact: true }).click();
  const form = page.getByRole('form', { name: 'New tracker' });
  await form.getByLabel('Name', { exact: true }).fill('Descale kettle');
  await form.getByRole('button', { name: 'Next' }).click();
  await form.getByRole('button', { name: 'Next' }).click();
  await form.getByRole('button', { name: /^Add details/ }).click();

  // A swatch picks its tag and opens its children; a new one made there goes under it.
  const primary = form.getByRole('group', { name: 'Primary tag' });
  await primary.getByRole('button', { name: 'Green: Home' }).click();
  await expect(primary.getByRole('button', { name: 'Home / Kitchen' })).toBeVisible();
  await primary.getByRole('button', { name: 'New tag' }).click();
  await expect(tagSheet(page, 'New tag').getByLabel('Parent tag')).toHaveValue(/.+/);
  await saveTagForm(page, 'New tag', 'Kettle');
  await expect(tagSheet(page, 'New tag')).toHaveCount(0);
  await expect(primary.getByRole('button', { name: 'Home / Kettle' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  // Secondary tags are found in the tree, the primary marked there.
  const secondary = form.getByRole('region', { name: 'Secondary tags' });
  await secondary.getByLabel('Find tags').fill('kit');
  await secondary.getByRole('checkbox', { name: 'Home / Kitchen' }).check();
  await secondary.getByLabel('Find tags').fill('');
  await secondary.getByRole('checkbox', { name: 'Quick' }).check();
  await expect(secondary.getByText('Primary')).toBeVisible();
  await form.getByRole('button', { name: 'Create tracker' }).click();
  await expect(form).toBeHidden();

  await expectAgreement(page, account, ['tags', 'trackers', 'trackerTags']);
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Trackers' })
    .click();
  await tracker(page, 'Descale kettle')
    .getByRole('button', { name: 'Descale kettle', exact: true })
    .click();
  const detail = isMobile
    ? page.getByRole('dialog', { name: 'Descale kettle', exact: true })
    : page.getByRole('complementary', { name: 'Descale kettle', exact: true });
  const tags = detail.getByRole('region', { name: 'Tracker tags' });
  // The primary first, each by its own name; its path on a tap.
  await expect(tags.getByRole('button')).toHaveText(['Kettle', 'Kitchen', 'Quick']);
  await tags.getByRole('button', { name: 'Home / Kettle' }).click();
  await expect(page.getByRole('tooltip')).toHaveText('Home / Kettle');
});
