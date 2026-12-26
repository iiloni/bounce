import { API_PROTOCOL_HEADER } from '../packages/shared/src/protocol.ts';
import { expect, type Page, test } from './fixtures';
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
