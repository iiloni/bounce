import { expect, type Page, test } from '@playwright/test';
import {
  APP_LOAD_TIMEOUT,
  addTracker,
  disconnect,
  expectStored,
  SYNC_TIMEOUT,
  serverRows,
  signUp,
  syncStatus,
  tracker,
} from './helpers';

/** A tracker's detail: beside the page where the screen splits, in a sheet on a phone. */
const detail = (page: Page, name: string, isMobile: boolean) =>
  isMobile
    ? page.getByRole('dialog', { name, exact: true })
    : page.getByRole('complementary', { name, exact: true });

const openDetail = (page: Page, name: string) =>
  tracker(page, name).getByRole('button', { name, exact: true }).click();

/** Whether the page has asked for BlockNote: the dev server serves the editor as its own module. */
function watchEditorLoad(page: Page) {
  const loaded: string[] = [];
  page.on('request', (request) => {
    if (/DescriptionEditor\/DescriptionEditor\.tsx|@blocknote/.test(request.url())) {
      loaded.push(request.url());
    }
  });
  return loaded;
}

test('notes are written offline with formatting, links and a checklist, kept over a reload, and sync', async ({
  page,
  context,
  isMobile,
}) => {
  const account = await signUp(page);
  await addTracker(page, 'Water filter', 180);
  await expectStored(page, 'trackers', 1);
  const editorLoads = watchEditorLoad(page);

  await openDetail(page, 'Water filter');
  const shown = detail(page, 'Water filter', isMobile);
  await expect(shown.getByRole('button', { name: 'Add notes' })).toBeVisible();
  // Opening a tracker never loads the editor.
  expect(editorLoads).toEqual([]);

  const reconnect = await disconnect(context);
  // Meanwhile another device renames it, which the notes saved here must leave alone.
  const [row] = await serverRows(page.request, account, 'trackers');
  const renamed = await page.request.patch(`/api/trackers/${String(row?.id)}`, {
    headers: { ...account.headers, 'X-Bounce-Protocol': '1' },
    data: { name: 'Water filter, kitchen' },
  });
  expect(renamed.ok()).toBe(true);
  const updates: unknown[] = [];
  context.on('request', (request) => {
    if (
      request.method() === 'PATCH' &&
      new URL(request.url()).pathname.startsWith('/api/trackers/')
    )
      updates.push(request.postDataJSON());
  });

  await shown.getByRole('button', { name: 'Add notes' }).click();
  const notes = shown.getByRole('region', { name: 'Notes' });
  const editor = notes.locator('[contenteditable="true"]');
  await expect(editor).toBeFocused({ timeout: APP_LOAD_TIMEOUT });
  expect(editorLoads.length).toBeGreaterThan(0);
  const toolbar = notes.getByRole('toolbar', { name: 'Formatting' });

  await toolbar.getByRole('button', { name: 'Heading' }).click();
  await page.keyboard.type('Cartridge');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Part ');
  await toolbar.getByRole('button', { name: 'Bold' }).click();
  await page.keyboard.type('XWF');
  await toolbar.getByRole('button', { name: 'Bold' }).click();
  await page.keyboard.press('Enter');
  await toolbar.getByRole('button', { name: 'Checklist' }).click();
  await page.keyboard.type('Order a spare');
  // A checklist goes on with Enter.
  await page.keyboard.press('Enter');
  await expect(toolbar.getByRole('button', { name: 'Checklist' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.keyboard.type('Shop');
  for (let step = 0; step < 4; step += 1) await page.keyboard.press('Shift+ArrowLeft');
  await toolbar.getByRole('button', { name: 'Link' }).click();
  await notes.getByRole('textbox', { name: 'Link address' }).fill('example.com/xwf');
  await notes.getByRole('button', { name: 'Add link' }).click();
  await expect(editor.getByRole('link', { name: 'Shop' })).toHaveAttribute(
    'href',
    'https://example.com/xwf',
  );

  // A reload while editing offline keeps the draft, and the detail opens on it again.
  await page.reload();
  await openDetail(page, 'Water filter');
  const again = detail(page, 'Water filter', isMobile).getByRole('region', { name: 'Notes' });
  await expect(again.locator('[contenteditable="true"]')).toContainText('Order a spare', {
    timeout: APP_LOAD_TIMEOUT,
  });
  await again.getByRole('button', { name: 'Done' }).click();

  const preview = detail(page, 'Water filter', isMobile).getByRole('region', { name: 'Notes' });
  await expect(preview.locator('[contenteditable]')).toHaveCount(0);
  await expect(preview.getByRole('heading', { name: 'Cartridge' })).toBeVisible();
  await expect(preview.getByText('XWF', { exact: true })).toHaveClass(/font-bold/);
  await expect(preview.getByRole('img', { name: 'Not done' })).toHaveCount(2);
  await expect(preview.getByRole('link', { name: 'Shop' })).toHaveAttribute(
    'href',
    'https://example.com/xwf',
  );
  // A phone's sheet covers the indicator.
  if (isMobile) {
    await detail(page, 'Water filter', isMobile).getByRole('button', { name: 'Close' }).click();
  }
  await expect(syncStatus(page)).toContainText('Offline');

  await reconnect();
  await expect(syncStatus(page)).toHaveCount(0, { timeout: SYNC_TIMEOUT });
  // Only the notes are sent, so another device's edit to the rest stays. Offline tries count too.
  expect(updates.length).toBeGreaterThan(0);
  expect(new Set(updates.map((body) => Object.keys(body as object).join()))).toEqual(
    new Set(['notes']),
  );
  await expect(async () => {
    const [row] = await serverRows(page.request, account, 'trackers');
    expect(row?.name).toBe('Water filter, kitchen');
    const text = JSON.stringify(row?.notes);
    expect(text).toContain('"type":"heading"');
    expect(text).toContain('"bold":true');
    expect(text).toContain('"type":"checkListItem"');
    expect(text).toContain('"href":"https://example.com/xwf"');
  }).toPass({ timeout: SYNC_TIMEOUT });
});

test('notes from another device show in the preview, blocks the editor lacks as text', async ({
  page,
  isMobile,
}) => {
  const account = await signUp(page);
  await addTracker(page, 'Smoke alarm', 365);
  await expectStored(page, 'trackers', 1);
  const [row] = await serverRows(page.request, account, 'trackers');
  const id = String(row?.id);
  const editorLoads = watchEditorLoad(page);

  const response = await page.request.patch(`/api/trackers/${id}`, {
    headers: { ...account.headers, 'X-Bounce-Protocol': '1' },
    data: {
      notes: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Battery 9V', styles: {} }] },
        { type: 'codeBlock', content: [{ type: 'text', text: 'test button', styles: {} }] },
        { type: 'image', props: { url: 'https://example.com/a.png' } },
      ],
    },
  });
  expect(response.ok()).toBe(true);

  await openDetail(page, 'Smoke alarm');
  const notes = detail(page, 'Smoke alarm', isMobile).getByRole('region', { name: 'Notes' });
  await expect(notes).toContainText('Battery 9V', { timeout: SYNC_TIMEOUT });
  await expect(notes).toContainText('test button');
  expect(editorLoads).toEqual([]);

  // Opened in the editor, the block it does not have keeps its words.
  await notes.getByRole('button', { name: 'Edit notes' }).click();
  await expect(notes.locator('[contenteditable="true"]')).toContainText('test button', {
    timeout: APP_LOAD_TIMEOUT,
  });
  await expect(notes.locator('[contenteditable="true"]')).toBeFocused();
  // The slash menu opens over the sheet on a phone, can be used, and Escape closes it first.
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/numbered');
  const menu = page.getByRole('listbox');
  await expect(menu.getByRole('option', { name: /Numbered List/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(notes.locator('[contenteditable="true"]')).toBeFocused();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Backspace');
  await page.keyboard.type('/numbered');
  await menu.getByRole('option', { name: /Numbered List/ }).click();
  await page.keyboard.type('Press test');
  await page.keyboard.press('Escape');
  await expect(notes.locator('[contenteditable]')).toHaveCount(0);
  await expect(notes.getByText('Press test').locator('..')).toContainText('1.');
  await expect(detail(page, 'Smoke alarm', isMobile)).toBeVisible();
});
