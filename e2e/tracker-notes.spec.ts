import { expect, type Page, test } from './fixtures';
import {
  APP_LOAD_TIMEOUT,
  addTracker,
  choose,
  disconnect,
  expectAgreement,
  expectStored,
  SYNC_TIMEOUT,
  serverRows,
  signUp,
  syncStatus,
  tracker,
  trackerDetail,
} from './helpers';

const detail = trackerDetail;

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
}) => {
  const account = await signUp(page);
  await addTracker(page, 'Water filter', 180);
  await expectStored(page, 'trackers', 1);
  const editorLoads = watchEditorLoad(page);

  await openDetail(page, 'Water filter');
  const shown = detail(page, 'Water filter');
  await expect(shown.getByRole('button', { name: 'Add notes' })).toBeVisible();
  // Opening a tracker never loads the editor.
  expect(editorLoads).toEqual([]);

  const reconnect = await disconnect(context);
  // Meanwhile another device renames it, which the notes saved here must leave alone.
  const [row] = await serverRows(page.request, account, 'trackers');
  const renamed = await page.request.patch(`/api/trackers/${String(row?.id)}`, {
    headers: account.headers,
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

  // A reload while editing offline keeps the tracker open, and the draft in its notes.
  await page.reload();
  const again = detail(page, 'Water filter').getByRole('region', { name: 'Notes' });
  await expect(again.locator('[contenteditable="true"]')).toContainText('Order a spare', {
    timeout: APP_LOAD_TIMEOUT,
  });
  await again.getByRole('button', { name: 'Done' }).click();

  const preview = detail(page, 'Water filter').getByRole('region', { name: 'Notes' });
  await expect(preview.locator('[contenteditable]')).toHaveCount(0);
  await expect(preview.getByRole('heading', { name: 'Cartridge' })).toBeVisible();
  await expect(preview.getByText('XWF', { exact: true })).toHaveClass(/font-bold/);
  await expect(preview.getByRole('img', { name: 'Not done' })).toHaveCount(2);
  await expect(preview.getByRole('link', { name: 'Shop' })).toHaveAttribute(
    'href',
    'https://example.com/xwf',
  );
  // The view covers the page's header and its indicator.
  await detail(page, 'Water filter').getByRole('button', { name: 'Close', exact: true }).click();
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
}) => {
  const account = await signUp(page);
  await addTracker(page, 'Smoke alarm', 365);
  await expectStored(page, 'trackers', 1);
  const [row] = await serverRows(page.request, account, 'trackers');
  const id = String(row?.id);
  const editorLoads = watchEditorLoad(page);

  const response = await page.request.patch(`/api/trackers/${id}`, {
    headers: account.headers,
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
  const notes = detail(page, 'Smoke alarm').getByRole('region', { name: 'Notes' });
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
  await expect(detail(page, 'Smoke alarm')).toBeVisible();
});

test('notes the server took before the app closed are kept by an edit made offline after it', async ({
  page,
  context,
}) => {
  test.slow();
  const account = await signUp(page);
  await addTracker(page, 'Smoke alarm', 365);
  await expectAgreement(page, account, ['trackers']);
  const [row] = await serverRows(page.request, account, 'trackers');
  const id = String(row?.id);
  const seeded = await page.request.patch(`/api/trackers/${id}`, {
    headers: account.headers,
    data: { notes: [{ type: 'paragraph', content: [{ type: 'text', text: 'AAA', styles: {} }] }] },
  });
  expect(seeded.ok()).toBe(true);
  await openDetail(page, 'Smoke alarm');
  const notesOf = (tab: Page) => detail(tab, 'Smoke alarm').getByRole('region', { name: 'Notes' });
  await expect(notesOf(page)).toContainText('AAA', { timeout: SYNC_TIMEOUT });
  await expectAgreement(page, account, ['trackers']);

  const append = async (tab: Page, text: string) => {
    const notes = notesOf(tab);
    await notes.getByRole('button', { name: 'Edit notes' }).click({ timeout: APP_LOAD_TIMEOUT });
    await expect(notes.locator('[contenteditable="true"]')).toBeFocused({
      timeout: APP_LOAD_TIMEOUT,
    });
    await tab.keyboard.press('ControlOrMeta+End');
    await tab.keyboard.type(text);
    await notes.getByRole('button', { name: 'Done' }).click();
  };
  const serverNotes = async () => {
    const [current] = await serverRows(page.request, account, 'trackers');
    return JSON.stringify(current?.notes);
  };

  // The server takes the edit, and nothing streams it back.
  await page.route('**/api/shapes/**', (route) => route.abort('connectionrefused'));
  const taken = page.waitForResponse(
    (response) => response.request().method() === 'PATCH' && response.ok(),
  );
  await append(page, ' BBB');
  await taken;
  // Nothing is left to send, and time for the device to note that.
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const { getPendingWriteIds } = await import(/* @vite-ignore */ '/src/lib/syncStatus.ts');
        return getPendingWriteIds().length;
      }),
    )
    .toBe(0);
  await page.waitForTimeout(500);

  // The app closes, and opens again without a connection.
  const reconnect = await disconnect(context);
  const url = page.url();
  await page.close();
  const reopened = await context.newPage();
  await reopened.goto(url);
  await expect(notesOf(reopened)).toContainText('AAA', { timeout: APP_LOAD_TIMEOUT });
  await append(reopened, ' CCC');
  await reconnect();
  await expect.poll(serverNotes, { timeout: SYNC_TIMEOUT }).toContain('CCC');
  expect(await serverNotes()).toContain('AAA BBB CCC');
});

test('notes a closed tab could not send are kept by an edit in the tab that takes over', async ({
  page,
  context,
}) => {
  const account = await signUp(page);
  await addTracker(page, 'Smoke alarm', 365);
  await expectAgreement(page, account, ['trackers']);
  await openDetail(page, 'Smoke alarm');
  const second = await context.newPage();
  await second.goto(page.url());
  const shown = detail(second, 'Smoke alarm');
  // Ready before the first tab closes: this one reads what that left as it saves its own edit.
  await shown
    .getByRole('button', { name: 'Edit duration and energy' })
    .click({ timeout: APP_LOAD_TIMEOUT });
  const effort = shown.getByRole('form', { name: 'Edit duration and energy' });
  await choose(effort, 'High');

  const reconnect = await disconnect(context);
  const write = async (tab: Page, button: string, text: string) => {
    const notes = detail(tab, 'Smoke alarm').getByRole('region', { name: 'Notes' });
    const start = detail(tab, 'Smoke alarm').getByRole('button', { name: button });
    await start.click({ timeout: APP_LOAD_TIMEOUT });
    await expect(notes.locator('[contenteditable="true"]')).toBeFocused({
      timeout: APP_LOAD_TIMEOUT,
    });
    await tab.keyboard.press('ControlOrMeta+End');
    await tab.keyboard.type(text);
    await notes.getByRole('button', { name: 'Done' }).click();
  };
  await write(page, 'Add notes', 'AAA');
  await expect(syncStatus(page)).toHaveText('Offline · 1 unsaved');
  await page.close();
  // The second tab's turn has come once it no longer waits for the outbox's lock.
  await expect
    .poll(() =>
      second.evaluate(async (name) => {
        const { held = [], pending = [] } = await navigator.locks.query();
        return [...held, ...pending].filter((lock) => lock.name === name).length;
      }, `bounce-outbox-${account.user.id}`),
    )
    .toBe(0);
  await effort.getByRole('button', { name: 'Save' }).click();
  await expect(syncStatus(second)).toHaveText('Offline · 2 unsaved');

  await write(second, 'Edit notes', ' BBB');
  await reconnect();
  await expect
    .poll(
      async () => {
        const [row] = await serverRows(second.request, account, 'trackers');
        return { energy: row?.energy, notes: JSON.stringify(row?.notes) };
      },
      { timeout: SYNC_TIMEOUT },
    )
    .toEqual({ energy: 'high', notes: expect.stringContaining('AAA BBB') });
});

test.describe('with a touch screen', () => {
  test.use({ hasTouch: true });

  test('a tap that focuses the notes editor puts the caret where it lands', async ({
    page,
    browserName,
  }) => {
    const account = await signUp(page);
    await addTracker(page, 'Smoke alarm', 365);
    await expectAgreement(page, account, ['trackers']);
    const [row] = await serverRows(page.request, account, 'trackers');
    const paragraph = (text: string) => ({
      type: 'paragraph',
      content: [{ type: 'text', text, styles: {} }],
    });
    const response = await page.request.patch(`/api/trackers/${String(row?.id)}`, {
      headers: account.headers,
      data: { notes: [paragraph('First line'), paragraph('Middle line'), paragraph('Last line')] },
    });
    expect(response.ok()).toBe(true);
    await openDetail(page, 'Smoke alarm');
    const notes = detail(page, 'Smoke alarm').getByRole('region', { name: 'Notes' });
    await expect(notes).toContainText('Last line', { timeout: SYNC_TIMEOUT });
    await notes.getByRole('button', { name: 'Edit notes' }).click();
    const editor = notes.locator('[contenteditable="true"]');
    // At the end of the last line, which it leaves for elsewhere on the page.
    await expect(editor).toBeFocused({ timeout: APP_LOAD_TIMEOUT });
    await notes.getByRole('heading', { name: 'Notes' }).tap();
    await expect(editor).not.toBeFocused();

    // Firefox moves the caret before it focuses the editor, Chromium after. CI runs Chromium
    // alone, so there the caret is moved first too, to where the tap is about to put it.
    if (browserName === 'chromium') {
      await page.evaluate(() => {
        const place = ({ clientX, clientY }: MouseEvent) => {
          const caret = document.caretPositionFromPoint(clientX, clientY);
          if (caret) getSelection()?.collapse(caret.offsetNode, caret.offset);
        };
        window.addEventListener('mousedown', place, { capture: true, once: true });
      });
    }
    await editor.getByText('Middle line', { exact: true }).tap();
    await expect(editor).toBeFocused();
    // ProseMirror settles its caret 20 ms after it gains focus.
    await page.waitForTimeout(100);
    await page.keyboard.type('X');
    const lines = editor.locator('[data-content-type="paragraph"]');
    await expect(lines.nth(1)).toContainText('X');
    await expect(lines.first()).toHaveText('First line');
    await expect(lines.last()).toHaveText('Last line');
  });
});
