import { expect, type Page, type Route, test } from './fixtures';
import {
  APP_LOAD_TIMEOUT,
  addTag,
  disconnect,
  expectAgreement,
  expectStored,
  openHomeOf,
  openTags,
  renameTag,
  serverRows,
  signUp,
  tag,
} from './helpers';

// A change the server has taken, followed by two tabs that read the log at different speeds
// (`docs/sync.md`, "Taken").

type Message = {
  value?: { name?: string };
  headers: { control?: string; lsn?: string; op_position?: number };
};

/** Where a tab leaves when its comparison ended. */
type Comparing = { comparison: Promise<number> };

/**
 * Has a tab read the tags' log only up to where one gets a name, as if it had asked just before.
 * Its later requests are held.
 */
async function slowReader(page: Page) {
  let isHolding = false;
  let name: string | null = null;
  const held: Route[] = [];
  async function answer(route: Route) {
    if (name === null) return route.fallback();
    const response = await route.fetch();
    const messages: unknown = await response.json().catch(() => null);
    const end = Array.isArray(messages)
      ? messages.findIndex(({ value }: Message) => value?.name === name)
      : -1;
    if (end < 0) return route.fulfill({ response });
    const read = (messages as Message[]).slice(0, end);
    const last = read.at(-1);
    if (!last) throw new Error(`Nothing comes before ${name}.`);
    isHolding = true;
    await route.fulfill({
      response,
      headers: {
        ...response.headers(),
        'electric-offset': `${last.headers.lsn}_${last.headers.op_position}`,
        'electric-up-to-date': '',
      },
      json: [...read, { headers: { control: 'up-to-date' } }],
    });
  }
  await page.route(/\/api\/shapes\/tags\?/, async (route) => {
    if (isHolding) held.push(route);
    else await answer(route);
  });
  /** Waits until the tab has read all it was given: only then does it ask for more. */
  const isWaiting = () =>
    expect.poll(() => held.length, { timeout: APP_LOAD_TIMEOUT }).toBeGreaterThan(0);
  return {
    isWaiting,
    hold: async () => {
      isHolding = true;
      await isWaiting();
    },
    readUntil: async (next: string) => {
      name = next;
      isHolding = false;
      await Promise.all(held.splice(0).map(answer));
    },
  };
}

/** What the device keeps in the outbox's database, by key. */
const kept = (page: Page, userId: string) =>
  page.evaluate(
    (name) =>
      new Promise<Record<string, string>>((resolve, reject) => {
        const request = indexedDB.open(name);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const database = request.result;
          const transaction = database.transaction('transactions');
          const store = transaction.objectStore('transactions');
          const keys = store.getAllKeys();
          const values = store.getAll();
          transaction.oncomplete = () => {
            database.close();
            resolve(
              Object.fromEntries(keys.result.map((key, index) => [key, values.result[index]])),
            );
          };
        };
      }),
    `bounce-outbox-${userId}`,
  );

/** How far the device has read the log without the one change it keeps as taken. */
async function keptOffset(page: Page, userId: string) {
  const entries = Object.entries(await kept(page, userId));
  const taken = entries.find(([key]) => key.startsWith('taken:'))?.[1];
  return taken ? (JSON.parse(taken).sent[0].sentAt.offset as string) : null;
}

test('a change shows after an offline restart though a slower tab read the log after a faster one', async ({
  page,
  context,
}) => {
  test.slow();
  const slow = await slowReader(page);
  const account = await signUp(page);
  await addTag(page, 'Kitchen');
  await addTag(page, 'Garden');
  await expectAgreement(page, account, ['tags']);
  await expectStored(page, 'tags', 2);
  await expect.poll(() => keptOffset(page, account.user.id)).toBeNull();
  const rows = await serverRows(page.request, account, 'tags');
  /** Another device renames a tag. */
  const rename = async (from: string, name: string) => {
    const id = rows.find((row) => row.name === from)?.id;
    const renamed = await page.request.patch(`/api/tags/${String(id)}`, {
      headers: account.headers,
      data: { name },
    });
    expect(renamed.ok()).toBe(true);
  };

  // Something for the request that is under way, which may otherwise wait for it.
  const holding = slow.hold();
  await rename('Garden', 'Yard');
  await holding;
  // Another device renames the tag twice, and then this one does.
  await rename('Kitchen', 'Theirs, first');
  await rename('Kitchen', 'Theirs, second');
  await renameTag(page, 'Kitchen', 'Mine');
  await expect
    .poll(() => keptOffset(page, account.user.id), { timeout: APP_LOAD_TIMEOUT })
    .toEqual(expect.any(String));
  const before = await keptOffset(page, account.user.id);

  // A tab that opens now follows the change too, and has read both of the others.
  const second = await context.newPage();
  const fast = await slowReader(second);
  await fast.readUntil('Mine');
  await second.goto('/');
  await fast.isWaiting();
  await expect
    .poll(() => keptOffset(second, account.user.id), { timeout: APP_LOAD_TIMEOUT })
    .not.toBe(before);
  const further = await keptOffset(second, account.user.id);

  // The first tab only now reads the first of them.
  await slow.readUntil('Theirs, second');
  await slow.isWaiting();
  // Nothing says when it has kept its place, if it does.
  await page.waitForTimeout(1000);
  // Soft, so that a failure also says what the next page shows.
  expect.soft(await keptOffset(page, account.user.id)).toBe(further);

  await disconnect(context);
  const reopened = await context.newPage();
  await Promise.all([page.close(), second.close()]);
  await reopened.goto('/');
  await openTags(reopened);
  await expect(tag(reopened, 'Yard')).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
  await expect(tag(reopened, 'Mine')).toBeVisible();
  await expect(tag(reopened, 'Theirs, second')).toHaveCount(0);
});

test('a change made while another tab compares what is kept outlives the page', async ({
  page,
  context,
  isMobile,
}) => {
  test.skip(isMobile, 'What the device stores does not depend on the layout.');
  test.slow();
  const account = await signUp(page);
  await addTag(page, 'Kitchen');
  await expectAgreement(page, account, ['tags']);
  await expect.poll(() => keptOffset(page, account.user.id)).toBeNull();
  // It has no outbox, as the first tab keeps that.
  const other = await context.newPage();
  await other.goto('/');
  await openHomeOf(other, account);
  await disconnect(context);
  let hold = (_: Route) => {};
  const busy = new Promise<Route>((resolve) => {
    hold = resolve;
  });
  await other.route('**/busy', (route) => hold(route));

  // The other tab asks what is kept of a change, and is too busy to hear it until the test says so.
  // Not awaited before that: with a trace, Playwright ends a step only once it has a picture of its page.
  const asked = other.evaluate(async (userId) => {
    const { openOutbox } = await import(/* @vite-ignore */ '/src/lib/localStore.ts');
    const { taken } = await openOutbox(userId);
    await taken.take('compared', 'made up');
    const { get } = IDBObjectStore.prototype;
    await new Promise<void>((resolve) => {
      IDBObjectStore.prototype.get = function (key) {
        if (key === 'taken:compared') {
          IDBObjectStore.prototype.get = get;
          setTimeout(() => {
            // Nothing else runs in the tab until this is answered.
            const request = new XMLHttpRequest();
            request.open('GET', '/busy', false);
            request.send();
          });
          resolve();
        }
        return get.call(this, key);
      };
      (window as unknown as Comparing).comparison = taken
        .forget('compared', 'as found')
        .then(() => Date.now());
    });
  }, account.user.id);
  const held = await busy;
  // The page would ask first if it had not heard yet that the change is stored. One that is killed
  // cannot.
  page.on('dialog', (dialog) => dialog.accept());
  await renameTag(page, 'Kitchen', 'Pantry');
  await page.reload();
  const left = await page.evaluate(() => performance.timeOrigin);
  await held.fulfill({ body: '' });
  await asked;
  const queued = Object.entries(await kept(page, account.user.id))
    .filter(([key]) => key.startsWith('tx:'))
    .map(([, value]) => value);
  expect(queued).toEqual([expect.stringContaining('Pantry')]);
  // The other tab was still at it as the first one left the page. Otherwise this shows nothing.
  const compared = await other.evaluate(() => (window as unknown as Comparing).comparison);
  expect(compared).toBeGreaterThan(left);
});
