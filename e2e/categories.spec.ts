import { expect, type Page, test } from '@playwright/test';
import { compareCategories } from '../packages/shared/src/categories.ts';
import {
  addCategory,
  addTag,
  category,
  choose,
  deleteCategory,
  deleteTag,
  disconnect,
  expectAgreement,
  openCategories,
  openTrackers,
  renameCategory,
  renameTag,
  SYNC_TIMEOUT,
  serverRows,
  signUp,
  syncStatus,
  type TestAccount,
} from './helpers';

const section = (page: Page, name: 'Categories' | 'Tags') =>
  page.getByRole('region', { name, exact: true });

/** The rows a section lists, as their names. */
const listed = (page: Page, name: 'Categories' | 'Tags') =>
  section(page, name)
    .getByRole('listitem')
    .getByRole('button', { name: /^Edit / })
    .evaluateAll((buttons) =>
      buttons.map((button) => button.getAttribute('aria-label')?.replace(/^Edit /, '')),
    );

/** Drags a category by its handle until it is above another, as a finger or mouse does. */
async function dragAbove(page: Page, name: string, other: string) {
  const handle = page.getByRole('button', { name: `Reorder ${name}`, exact: true });
  const from = await handle.boundingBox();
  const to = await page.getByRole('button', { name: `Edit ${other}`, exact: true }).boundingBox();
  if (!from || !to) throw new Error('A row is not on screen');
  const x = from.x + from.width / 2;
  await page.mouse.move(x, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, to.y + 2, { steps: 12 });
  await page.mouse.up();
}

/** The server's categories in the order they are grouped in. */
async function serverOrder(page: Page, account: TestAccount) {
  const rows = await serverRows(page.request, account, 'categories');
  return rows
    .map((row) => ({ id: String(row.id), position: String(row.position), name: row.name }))
    .sort(compareCategories)
    .map(({ name }) => name);
}

/** Makes a tracker with a new category and a new tag, both made in place in its form. */
async function addTrackerWithNew(page: Page, name: string, categoryName: string, tag: string) {
  await openTrackers(page);
  await page.getByRole('button', { name: 'New tracker', exact: true }).click();
  const form = page.getByRole('form', { name: 'New tracker' });
  await form.getByLabel('Name', { exact: true }).fill(name);
  await form.getByRole('button', { name: 'Next' }).click();
  await form.getByLabel('Every', { exact: true }).fill('7');
  await form.getByLabel('Period', { exact: true }).selectOption('day');
  await form.getByRole('button', { name: 'Next' }).click();
  await choose(form, 'Unknown / Never');
  await form.getByRole('button', { name: /^Add details/ }).click();
  await form.getByRole('button', { name: 'New category' }).click();
  await form.getByLabel('Category name').fill(categoryName);
  await choose(form, 'Green');
  await choose(form, 'Leaf');
  await form.getByRole('button', { name: 'Add category' }).click();
  await expect(form.getByRole('radio', { name: categoryName })).toBeChecked();
  await form.getByRole('button', { name: 'New tag' }).click();
  await form.getByLabel('Tag name').fill(tag);
  await form.getByLabel('Tag name').press('Enter');
  await expect(form.getByRole('checkbox', { name: tag })).toBeChecked();
  await form.getByRole('button', { name: 'Create tracker' }).click();
  await expect(form).toBeHidden();
}

test('categories are made, edited, ordered and deleted in Settings, and keep their trackers', async ({
  page,
}) => {
  const account = await signUp(page);
  await addTrackerWithNew(page, 'Lawn', 'Garden', 'Outdoor');
  await addCategory(page, 'Kitchen');
  await addCategory(page, 'Car');
  // Made in the tracker's form, it is managed here like the others.
  const garden = section(page, 'Categories').getByRole('listitem').filter({ hasText: 'Garden' });
  await expect(garden).toContainText('1 tracker');
  await expect(garden.locator('[data-color="green"] .lucide-leaf')).toBeVisible();
  expect(await listed(page, 'Categories')).toEqual(['Garden', 'Kitchen', 'Car']);

  // Dragged by its handle to the top.
  await dragAbove(page, 'Car', 'Garden');
  await expect.poll(() => listed(page, 'Categories')).toEqual(['Car', 'Garden', 'Kitchen']);
  await expect
    .poll(() => serverOrder(page, account), { timeout: SYNC_TIMEOUT })
    .toEqual(['Car', 'Garden', 'Kitchen']);
  // The arrow keys on the handle move it a place at a time, and keep it focused.
  const handle = page.getByRole('button', { name: 'Reorder Garden', exact: true });
  await handle.focus();
  await handle.press('ArrowDown');
  await expect(handle).toBeFocused();
  await expect.poll(() => listed(page, 'Categories')).toEqual(['Car', 'Kitchen', 'Garden']);
  await handle.press('ArrowUp');
  await expect.poll(() => listed(page, 'Categories')).toEqual(['Car', 'Garden', 'Kitchen']);
  await expect
    .poll(() => serverOrder(page, account), { timeout: SYNC_TIMEOUT })
    .toEqual(['Car', 'Garden', 'Kitchen']);

  await page.getByRole('button', { name: 'Edit Car', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Edit category' });
  await sheet.getByLabel('Name', { exact: true }).fill('Garage');
  await choose(sheet, 'Blue');
  await choose(sheet, 'Wrench');
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await expect(
    section(page, 'Categories').locator('[data-color="blue"] .lucide-wrench'),
  ).toBeVisible();

  await deleteCategory(page, 'Garden', '1 tracker is in Garden. It stays, under No category.');
  await expect(syncStatus(page)).toHaveCount(0, { timeout: SYNC_TIMEOUT });
  await expectAgreement(page, account);
  expect(await serverOrder(page, account)).toEqual(['Garage', 'Kitchen']);
  const [lawn] = await serverRows(page.request, account, 'trackers');
  expect(lawn).toMatchObject({ name: 'Lawn', categoryId: null, deletedAt: null });
});

test('tags are made, renamed and deleted in Settings, and keep their trackers', async ({
  page,
}) => {
  const account = await signUp(page);
  await addTrackerWithNew(page, 'Lawn', 'Garden', 'Outdoor');
  await addTag(page, 'Quick');
  expect(await listed(page, 'Tags')).toEqual(['Outdoor', 'Quick']);
  await expect(
    section(page, 'Tags').getByRole('listitem').filter({ hasText: 'Outdoor' }),
  ).toContainText('1 tracker');
  await renameTag(page, 'Quick', 'Fast');
  await deleteTag(page, 'Outdoor', '1 tracker is tagged Outdoor. It stays, without the tag.');
  await expect(syncStatus(page)).toHaveCount(0, { timeout: SYNC_TIMEOUT });
  await expectAgreement(page, account);
  expect((await serverRows(page.request, account, 'tags')).map(({ name }) => name)).toEqual([
    'Fast',
  ]);
  expect(await serverRows(page.request, account, 'trackerTags')).toEqual([]);
  expect(await serverRows(page.request, account, 'trackers')).toMatchObject([{ name: 'Lawn' }]);
});

test('categories and tags are managed offline, and arrive as they were left', async ({
  page,
  context,
}) => {
  const account = await signUp(page);
  await addCategory(page, 'Kitchen');
  await addCategory(page, 'Garden');
  await expect(syncStatus(page)).toHaveCount(0, { timeout: SYNC_TIMEOUT });

  const reconnect = await disconnect(context);
  await dragAbove(page, 'Garden', 'Kitchen');
  await renameCategory(page, 'Kitchen', 'Pantry');
  await addTag(page, 'Quick');
  await renameTag(page, 'Quick', 'Fast');
  await expect(syncStatus(page)).toHaveText('Offline · 4 unsaved');
  await page.reload();
  await openCategories(page);
  await expect(category(page, 'Fast')).toBeVisible();
  expect(await listed(page, 'Categories')).toEqual(['Garden', 'Pantry']);

  await reconnect();
  await expect(syncStatus(page)).toHaveCount(0, { timeout: SYNC_TIMEOUT });
  await expectAgreement(page, account);
  expect(await serverOrder(page, account)).toEqual(['Garden', 'Pantry']);
});

test('the page’s name fits a narrow phone whole, in its title and in the dock', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, 'Only a phone shows a page of Settings under its own title.');
  await page.setViewportSize({ width: 320, height: 640 });
  await signUp(page);
  await openCategories(page);
  const title = page.getByRole('heading', { level: 1, name: 'Categories & tags' });
  const picker = page
    .getByRole('button', { name: 'Settings page: Categories & tags' })
    .getByText('Categories & tags', { exact: true });
  for (const name of [title, picker])
    await expect
      .poll(() => name.evaluate((shown) => shown.scrollWidth - shown.clientWidth))
      .toBeLessThanOrEqual(0);
});
