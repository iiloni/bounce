import { API_PROTOCOL_HEADER } from '../packages/shared/src/protocol.ts';
import { type BrowserContext, expect, type Page, test } from './fixtures';
import {
  addTag,
  expectAgreement,
  expectTags,
  openTags,
  queuedCount,
  SYNC_TIMEOUT,
  serverRows,
  signUp,
  syncStatus,
  tag,
} from './helpers';

// Something in front of the server can refuse a change that the server never saw (docs/sync.md).

const rename = (page: Page, id: string, name: string) =>
  page.evaluate(
    async ({ id, name }) => {
      const { updateTag } = await import(/* @vite-ignore */ '/src/lib/tags.ts');
      updateTag(id, { name });
    },
    { id, name },
  );

/** Has the outbox try again now, as returning to the app does, rather than after its wait. */
const retry = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('online')));

const unsaved = (page: Page) => page.getByText('A change could not be saved');

/** An account with these tags on the server and the device, and their ids. */
async function withTags(page: Page, ...names: string[]) {
  const account = await signUp(page);
  for (const name of names) await addTag(page, name);
  await expectAgreement(page, account, ['tags']);
  const rows = await serverRows(page.request, account, 'tags');
  return { account, ids: names.map((name) => String(rows.find((row) => row.name === name)?.id)) };
}

const proxyAnswers = [400, 403, 404, 413].flatMap((status) => [
  { status, contentType: 'text/html', body: `<html><h1>${status}</h1>nginx</html>` },
  { status, contentType: 'application/json', body: '{"message":"Request blocked"}' },
  // Only the missing mark tells this one from a refusal of the server's.
  { status, contentType: 'application/json', body: '{"error":"Request blocked"}' },
]);

test('a change that a proxy refuses is kept, and sent once it lets it through', async ({
  page,
  context,
  isMobile,
}) => {
  test.skip(isMobile, 'The outbox does not depend on the layout.');
  test.slow();
  const { account, ids } = await withTags(page, 'Kitchen');
  let answered = 0;
  await context.route(`**/api/tags/${ids[0]}`, (route) => {
    const answer = proxyAnswers[answered];
    if (!answer) return route.fallback();
    answered += 1;
    return route.fulfill(answer);
  });
  await rename(page, ids[0] ?? '', 'Pantry');
  for (let count = 1; count <= proxyAnswers.length; count += 1) {
    await expect.poll(() => answered).toBeGreaterThanOrEqual(count);
    await expect(tag(page, 'Pantry')).toBeVisible();
    expect(await queuedCount(page)).toBe(1);
    await retry(page);
  }
  await expectTags(page, account, ['Pantry']);
  await expect(syncStatus(page)).toHaveCount(0, { timeout: SYNC_TIMEOUT });
  await expect(unsaved(page)).toHaveCount(0);
});

test('a server that does not mark its answers can still refuse a change', async ({
  page,
  context,
  isMobile,
}) => {
  test.skip(isMobile, 'The outbox does not depend on the layout.');
  test.slow();
  await context.route(/\/api\/(compatibility|tags)/, async (route) => {
    const response = await route.fetch();
    const headers = response.headers();
    expect(headers[API_PROTOCOL_HEADER.toLowerCase()]).toBeTruthy();
    delete headers[API_PROTOCOL_HEADER.toLowerCase()];
    await route.fulfill({ response, headers });
  });
  const { account, ids } = await withTags(page, 'Kitchen', 'Garden');
  // What a proxy says without a reason is no refusal here either.
  let answered = 0;
  await context.route(`**/api/tags/${ids[0]}`, (route) => {
    answered += 1;
    if (answered > 1) return route.fallback();
    return route.fulfill({ status: 403, contentType: 'text/html', body: '<h1>Forbidden</h1>' });
  });
  await rename(page, ids[0] ?? '', 'Pantry');
  await expect.poll(() => answered, { timeout: SYNC_TIMEOUT }).toBeGreaterThan(1);
  await expectTags(page, account, ['Garden', 'Pantry']);
  await expect(unsaved(page)).toHaveCount(0);

  // The server's own refusal, of a tag another device deleted, does not hold up the next change.
  await context.route('**/api/shapes/**', (route) => route.abort('connectionrefused'));
  const deleted = await page.request.delete(`/api/tags/${ids[1]}`, { headers: account.headers });
  expect(deleted.ok()).toBe(true);
  await rename(page, ids[1] ?? '', 'Yard');
  await rename(page, ids[0] ?? '', 'Larder');
  await expect(unsaved(page)).toBeVisible({ timeout: SYNC_TIMEOUT });
  await expectTags(page, account, ['Larder']);
  await expect.poll(() => queuedCount(page)).toBe(0);
});

test('a blocked change says so, and can be discarded to send the ones after it', async ({
  page,
  context,
}) => {
  test.slow();
  const { account, ids } = await withTags(page, 'Kitchen', 'Garden');
  await context.route(`**/api/tags/${ids[0]}`, (route) =>
    route.fulfill({ status: 403, contentType: 'text/html', body: '<h1>Request blocked</h1>' }),
  );
  await rename(page, ids[0] ?? '', '<script>');
  await rename(page, ids[1] ?? '', 'Yard');
  await expect(syncStatus(page)).toHaveText('Blocked · 2 unsaved');
  await page.getByRole('button', { name: 'Details' }).click();
  const details = page.getByRole('dialog', { name: 'Blocked change' });
  await expect(details).toContainText('Tag “<script>”');
  await details.getByRole('button', { name: 'Discard change…' }).click();
  await expect(details).toContainText('cannot be brought back');
  await details.getByRole('button', { name: 'Discard', exact: true }).click();

  await expect(details).toHaveCount(0);
  await expect(syncStatus(page)).toHaveCount(0, { timeout: SYNC_TIMEOUT });
  await expectTags(page, account, ['Kitchen', 'Yard']);
  await openTags(page);
  await expect(tag(page, 'Kitchen')).toBeVisible();
  await expect(tag(page, 'Yard')).toBeVisible();
  expect(await queuedCount(page)).toBe(0);
  await expect(unsaved(page)).toHaveCount(0);
});

/** All that the header has said about sync, and each change reported as lost, since this was called. */
async function watchWords(page: Page) {
  await page.evaluate(() => {
    const words = { status: [] as string[], unsaved: [] as string[] };
    Object.assign(window, { words });
    const note = (list: string[], text: string) => list.at(-1) !== text && list.push(text);
    new MutationObserver(() => {
      note(
        words.status,
        document.querySelector('[data-sync-indicator] [role=status]')?.textContent ?? '',
      );
      for (const toast of document.querySelectorAll('[data-sonner-toast]'))
        if (toast.textContent?.includes('could not be saved'))
          note(words.unsaved, toast.textContent);
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  return () =>
    page.evaluate(
      () => (window as unknown as { words: { status: string[]; unsaved: string[] } }).words,
    );
}

test('a proxy whose server is away reads as offline, and the change waits for it', async ({
  page,
  context,
}) => {
  test.slow();
  const { account, ids } = await withTags(page, 'Kitchen');
  let away = false;
  await context.route('**/api/**', (route) =>
    away
      ? route.fulfill({ status: 404, contentType: 'text/html', body: '<h1>404</h1>nginx' })
      : route.fallback(),
  );
  const words = await watchWords(page);
  away = true;
  await rename(page, ids[0] ?? '', 'Pantry');
  await expect(syncStatus(page)).toHaveText('Offline · 1 unsaved');
  await retry(page);
  await expect(syncStatus(page)).toHaveText('Offline · 1 unsaved');
  expect((await words()).status.filter((text) => text.startsWith('Blocked'))).toEqual([]);
  // By itself, once the server is back.
  away = false;
  await expectTags(page, account, ['Pantry']);
  await expect(syncStatus(page)).toHaveCount(0, { timeout: SYNC_TIMEOUT });
  await expect(unsaved(page)).toHaveCount(0);
});

/** Has a proxy refuse to make what is called this, whatever else goes through. */
const refuseToMake = (context: BrowserContext, name: string) =>
  context.route(/\/api\/(tags|trackers)$/, (route) =>
    route.request().method() === 'POST' && route.request().postDataJSON().name === name
      ? route.fulfill({ status: 403, contentType: 'text/html', body: '<h1>Request blocked</h1>' })
      : route.fallback(),
  );

/** Makes a tracker, then a Bounce, a tag, a reminder and a new name for it, and one of its own. */
const makeTracker = (page: Page, tagId: string) =>
  page.evaluate(async (tagId) => {
    const trackers = await import(/* @vite-ignore */ '/src/lib/trackers.ts');
    const completions = await import(/* @vite-ignore */ '/src/lib/completions.ts');
    const reminders = await import(/* @vite-ignore */ '/src/lib/reminders.ts');
    const tags = await import(/* @vite-ignore */ '/src/lib/tags.ts');
    const schedule = {
      scheduleType: 'relative' as const,
      schedule: { every: 7, unit: 'day' as const },
    };
    const id = trackers.createTracker({ name: 'Filter', ...schedule }, null);
    completions.complete(id);
    tags.setSecondaryTag(id, tagId, true);
    reminders.addDueReminder(id, { daysBefore: 1, time: '09:00', repeatDaily: false });
    trackers.updateTracker(id, { priority: 'high' });
    trackers.createTracker({ name: 'Lamp', ...schedule }, null);
  }, tagId);

/** Discards the blocked change, once the question says this about what goes with it. */
async function discard(page: Page, needs: string) {
  await page.getByRole('button', { name: 'Details' }).click();
  const details = page.getByRole('dialog', { name: 'Blocked change' });
  await details.getByRole('button', { name: 'Discard change…' }).click();
  await expect(details).toContainText(needs);
  await details.getByRole('button', { name: 'Discard', exact: true }).click();
  await expect(details).toHaveCount(0);
}

for (const reloads of [false, true]) {
  test(`discarding a new tracker takes along what is about it${reloads ? ', also after a reload' : ''}`, async ({
    page,
    context,
  }) => {
    test.slow();
    const { account, ids } = await withTags(page, 'Kitchen');
    await refuseToMake(context, 'Filter');
    await makeTracker(page, ids[0] ?? '');
    await expect(syncStatus(page)).toHaveText('Blocked · 6 unsaved');
    if (reloads) {
      await page.reload();
      await expect(syncStatus(page)).toHaveText('Blocked · 6 unsaved', { timeout: SYNC_TIMEOUT });
    }
    const words = await watchWords(page);
    await discard(
      page,
      'What needs it goes too: Bounce of “Filter”, Tag “Kitchen” on “Filter”, Reminder for “Filter” and later changes to it.',
    );
    await expect(syncStatus(page)).toHaveCount(0, { timeout: SYNC_TIMEOUT });
    expect((await words()).unsaved).toEqual([]);
    await expectAgreement(page, account);
    await expectAgreement(page, account, ['reminders']);
    const left = await serverRows(page.request, account, 'trackers');
    expect(left.map(({ name }) => name)).toEqual(['Lamp']);
  });
}

test('a page that closes during a discard leaves all of it or none', async ({ page, context }) => {
  test.slow();
  const { account, ids } = await withTags(page, 'Kitchen');
  await refuseToMake(context, 'Filter');
  await makeTracker(page, ids[0] ?? '');
  await expect(syncStatus(page)).toHaveText('Blocked · 6 unsaved');
  await page.getByRole('button', { name: 'Details' }).click();
  await page.getByRole('button', { name: 'Discard change…' }).click();
  const button = page.getByRole('button', { name: 'Discard', exact: true });
  await Promise.all([
    page.waitForEvent('load'),
    button.evaluate((element: HTMLElement) => {
      element.click();
      location.reload();
    }),
  ]);
  // Which of the two is up to the browser. What is left of half a discard would be neither.
  const isKept = async () =>
    (await syncStatus(page).allTextContents())[0] === 'Blocked · 6 unsaved';
  const left = async () =>
    (await serverRows(page.request, account, 'trackers')).map(({ name }) => name);
  await expect
    .poll(async () => (await isKept()) || (await left()).includes('Lamp'), {
      timeout: SYNC_TIMEOUT,
    })
    .toBe(true);
  if (await isKept()) await discard(page, 'What needs it goes too: Bounce of “Filter”');
  await expect(syncStatus(page)).toHaveCount(0, { timeout: SYNC_TIMEOUT });
  await expect(unsaved(page)).toHaveCount(0);
  expect(await queuedCount(page)).toBe(0);
  await expectAgreement(page, account);
  expect(await left()).toEqual(['Lamp']);
});

test('another tab that takes over finds nothing of what was discarded', async ({
  page,
  context,
}) => {
  test.slow();
  const { account, ids } = await withTags(page, 'Kitchen');
  await refuseToMake(context, 'Filter');
  await makeTracker(page, ids[0] ?? '');
  await expect(syncStatus(page)).toHaveText('Blocked · 6 unsaved');
  const other = await context.newPage();
  await other.goto('/');
  // Only the tab with the outbox can say what is blocked, and discard it.
  await expectAgreement(other, account);
  await expect(syncStatus(other)).toHaveCount(0);
  let isCut = true;
  await context.route('**/api/trackers', (route) =>
    isCut && route.request().postData()?.includes('Lamp') ? route.abort() : route.fallback(),
  );
  await discard(page, 'What needs it goes too: Bounce of “Filter”');
  await expect(syncStatus(page)).toHaveText('Offline · 1 unsaved');
  await page.close();
  isCut = false;
  await rename(other, ids[0] ?? '', 'Pantry');
  await expectTags(other, account, ['Pantry']);
  // It can take the closed tab's outbox over ten seconds later.
  const left = async () =>
    (await serverRows(other.request, account, 'trackers')).map(({ name }) => name);
  await expect.poll(left, { timeout: SYNC_TIMEOUT }).toEqual(['Lamp']);
  await expectAgreement(other, account);
  await expect(unsaved(other)).toHaveCount(0);
});

test('discarding a new tag takes along the tags under it, and trackers keep the tag they had', async ({
  page,
  context,
}) => {
  test.slow();
  const { account, ids } = await withTags(page, 'Kitchen');
  await page.evaluate(async (primaryTagId) => {
    const { createTracker } = await import(/* @vite-ignore */ '/src/lib/trackers.ts');
    const schedule = { scheduleType: 'none' as const, schedule: {} };
    createTracker({ name: 'Lamp', primaryTagId, ...schedule }, null);
  }, ids[0] ?? '');
  await expectAgreement(page, account);
  await refuseToMake(context, 'Attic');
  await page.evaluate(async () => {
    const trackers = await import(/* @vite-ignore */ '/src/lib/trackers.ts');
    const tags = await import(/* @vite-ignore */ '/src/lib/tags.ts');
    const { trackersCollection } = await import(/* @vite-ignore */ '/src/lib/collections.ts');
    const [lamp] = trackersCollection.values();
    const attic = tags.createTag('Attic');
    const shelf = tags.createTag('Shelf', { parentId: attic });
    const box = tags.createTag('Box', { parentId: shelf });
    trackers.updateTracker(lamp.id, { primaryTagId: box, priority: 'high' });
    const schedule = { scheduleType: 'none' as const, schedule: {} };
    trackers.createTracker({ name: 'Rug', primaryTagId: attic, ...schedule }, null, [shelf]);
  });
  await expect(syncStatus(page)).toHaveText('Blocked · 5 unsaved');
  const words = await watchWords(page);
  await discard(
    page,
    'What needs it goes too: Tag “Shelf”, Tag “Box”, Tag “Box” on “Lamp” and 2 more.',
  );
  await expect(syncStatus(page)).toHaveCount(0, { timeout: SYNC_TIMEOUT });
  expect((await words()).unsaved).toEqual([]);
  await expectAgreement(page, account);
  await expectTags(page, account, ['Kitchen']);
  const left = await serverRows(page.request, account, 'trackers');
  expect(
    left
      .map(({ name, primaryTagId, priority }) => ({ name, primaryTagId, priority }))
      .sort((a, b) => String(a.name).localeCompare(String(b.name))),
  ).toEqual([
    { name: 'Lamp', primaryTagId: ids[0], priority: 'high' },
    { name: 'Rug', primaryTagId: null, priority: 'normal' },
  ]);
});
