import { type BrowserContext, expect, type Page, test } from './fixtures';
import {
  APP_LOAD_TIMEOUT,
  addAccount,
  addTag,
  createAccount,
  disconnect,
  endSession,
  expectHomeOf,
  expectStored,
  expectTags,
  keptData,
  newSession,
  openAccounts,
  openHomeOf,
  openTags,
  SYNC_TIMEOUT,
  saveTagForm,
  signedOut,
  signIn,
  signOutAccount,
  signUp,
  switchAccount,
  syncStatus,
  type TestAccount,
  tag,
  tagsSection,
  watchWrites,
} from './helpers';

const WRITES = '**/api/tags**';
/** Long enough for a write that should never be sent to have been. */
const QUIET_MS = 4000;

/** What a device keeps for an account while it is signed in. */
const dataOf = ({ user }: TestAccount) => [
  `bounce-${user.id}.sqlite`,
  `bounce-${user.id}.sqlite-journal`,
  `bounce-${user.id}.sqlite-wal`,
  `bounce-outbox-${user.id}`,
];
const keptFor = async (page: Page, account: TestAccount) =>
  (await keptData(page)).filter((name) => name.includes(account.user.id));

test('accounts open side by side never see or send each other’s rows and queued writes', async ({
  page,
  context,
}) => {
  test.slow();
  const first = await signUp(page, 'Europe/Lisbon');
  await addTag(page, 'First kitchen');
  await expectTags(page, first, ['First kitchen']);
  await expectStored(page, 'tags', 1);
  const reconnect = await disconnect(context, WRITES);
  await addTag(page, 'First secret');

  // Another account signs in on the same device, with the first one's write still queued.
  const second = await addAccount(page, 'Asia/Seoul');
  await addTag(page, 'Second secret');
  for (const name of ['First kitchen', 'First secret'])
    await expect(tag(page, name)).toHaveCount(0);

  // Both are open side by side when the connection comes back.
  const tab = await context.newPage();
  await tab.goto('/u/1/');
  await openHomeOf(tab, first);
  await expect(tag(tab, 'First secret')).toBeVisible();
  await expect(tag(tab, 'Second secret')).toHaveCount(0);
  const writes = watchWrites(context);
  await reconnect();
  await expectTags(page, first, ['First kitchen', 'First secret']);
  await expectTags(page, second, ['Second secret']);
  for (const shown of [tab, page]) await expect(syncStatus(shown)).toHaveCount(0);
  // The browser's cookie is the second account's all along: the token says whose write it is.
  // The second's is not the one it signed up with, since it signed in on the page.
  expect(
    new Set(writes.map(({ what, token }) => `${what} as first: ${token === first.token}`)),
  ).toEqual(new Set(['POST First secret as first: true', 'POST Second secret as first: false']));
  await expect(tag(page, 'First secret')).toHaveCount(0);
  await expect(tag(tab, 'Second secret')).toHaveCount(0);
});

test('a page changed from one account to the other shows only the rows of the one it is on', async ({
  page,
  context,
}) => {
  test.slow();
  const first = await signUp(page, 'Europe/Lisbon');
  const reconnect = await disconnect(context, WRITES);
  await addTag(page, 'First secret');
  const second = await addAccount(page, 'Asia/Seoul');
  await addTag(page, 'Second secret');

  // Another tab sends the first account's queue, and closes.
  const tab = await context.newPage();
  await tab.goto('/u/1/');
  await expectHomeOf(tab, first);
  await reconnect();
  await expectTags(page, first, ['First secret']);
  await expectTags(page, second, ['Second secret']);
  for (const shown of [tab, page]) await expect(syncStatus(shown)).toHaveCount(0);
  await tab.close();

  await switchAccount(page, first);
  await openHomeOf(page, first);
  await expect(tag(page, 'First secret')).toBeVisible();
  await expect(tag(page, 'Second secret')).toHaveCount(0);
  expect(await keptData(page)).toEqual([...dataOf(first), ...dataOf(second)].sort());
});

test('an account not open in any tab keeps its queue until it is switched to', async ({
  page,
  context,
}) => {
  const first = await signUp(page);
  const reconnect = await disconnect(context, WRITES);
  await addTag(page, 'Waiting');
  const second = await addAccount(page);
  await reconnect();
  await addTag(page, 'Mine');
  await expectTags(page, second, ['Mine']);
  await page.waitForTimeout(QUIET_MS);
  await expectTags(page, first, []);

  await switchAccount(page, first);
  await openHomeOf(page, first);
  await expectTags(page, first, ['Waiting']);
  await expectTags(page, second, ['Mine']);
});

test('signing in as another account after a session ended leaves its queue alone', async ({
  page,
  context,
}) => {
  const first = await signUp(page, 'Europe/Lisbon');
  const second = await createAccount(page.request, 'Asia/Seoul');
  await addTag(page, 'Synced');
  await expectTags(page, first, ['Synced']);
  await expectStored(page, 'tags', 1);
  await endSession(page.request, first);
  const notice = signedOut(page);
  await expect(notice).toBeVisible({ timeout: SYNC_TIMEOUT });
  await addTag(page, 'Queued');

  const writes = watchWrites(context);
  await notice.getByRole('button', { name: 'Sign in again' }).click();
  await expect(page).toHaveURL(/\/login\?redirect=/, { timeout: APP_LOAD_TIMEOUT });
  // Until here the page may have tried the first account's again, as the first account.
  for (const { token } of writes.splice(0)) expect(token).toBe(first.token);
  await signIn(page, second);
  await openHomeOf(page, second);
  await page.waitForTimeout(QUIET_MS);
  for (const name of ['Synced', 'Queued']) await expect(tag(page, name)).toHaveCount(0);
  expect(writes).toEqual([]);
  await expectTags(page, second, []);

  // The first account's data and queue waited for it.
  await openAccounts(page);
  await page.getByRole('link', { name: 'Add account' }).click();
  await expect(page.getByRole('button', { name: /^Back to / })).toBeVisible({
    timeout: APP_LOAD_TIMEOUT,
  });
  await signIn(page, first);
  await openHomeOf(page, first);
  await expect(tag(page, 'Queued')).toBeVisible();
  await expectTags(page, second, []);
  await expect(syncStatus(page)).toHaveCount(0, { timeout: SYNC_TIMEOUT });
  expect(writes.map(({ what }) => what)).toEqual(['POST Queued']);
  expect([first.token, second.token]).not.toContain(writes[0]?.token);
});

test('signing out warns about unsent changes, then deletes them and the account’s data', async ({
  page,
  context,
}) => {
  const account = await signUp(page);
  await addTag(page, 'Kitchen');
  await expectTags(page, account, ['Kitchen']);
  const reconnect = await disconnect(context, WRITES);
  await addTag(page, 'Unsent');
  await addTag(page, 'Unsent too');
  expect(await keptData(page)).toEqual(dataOf(account).sort());

  await page.goto('/settings/account');
  const button = page.getByRole('button', { name: 'Sign out', exact: true });
  await button.click();
  const confirm = page.getByRole('dialog', { name: `Sign out ${account.email}?` });
  await expect(confirm).toContainText(
    'Signing out deletes 2 changes that have not reached the server.',
  );
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toHaveCount(0);
  await page.goto('/settings/tags');
  await expect(tag(page, 'Unsent')).toBeVisible({ timeout: APP_LOAD_TIMEOUT });

  await page.goto('/settings/account');
  await button.click();
  await confirm.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page).toHaveURL(/\/login$/, { timeout: APP_LOAD_TIMEOUT });
  expect(await keptData(page)).toEqual([]);

  const writes = watchWrites(context);
  await reconnect();
  await signIn(page, account);
  await openHomeOf(page, account);
  await expect(tag(page, 'Kitchen')).toBeVisible();
  await page.waitForTimeout(QUIET_MS);
  for (const name of ['Unsent', 'Unsent too']) await expect(tag(page, name)).toHaveCount(0);
  expect(writes).toEqual([]);
  await expectTags(page, await newSession(page.request, account), ['Kitchen']);
});

/**
 * Two accounts with a synced tag each, and the second open in two tabs: `page` keeps its outbox,
 * with a change that can't be sent until `reconnect`, and `tab` shows the same account.
 */
async function openWhereAnotherTabKeepsTheQueue(page: Page, context: BrowserContext) {
  const first = await signUp(page);
  await addTag(page, 'First kitchen');
  await expectTags(page, first, ['First kitchen']);
  const second = await addAccount(page);
  await addTag(page, 'Second kitchen');
  await expectTags(page, second, ['Second kitchen']);

  const writes = watchWrites(context);
  const reconnect = await disconnect(context, WRITES);
  await addTag(page, 'Unsent');
  const tab = await context.newPage();
  await tab.goto('/u/2/');
  await expectHomeOf(tab, second);
  return { first, second, tab, writes, reconnect };
}

/** Signs an account out in a tab that does not keep its queue, which must know of its change. */
async function signOutWithUnsent(tab: Page, account: TestAccount) {
  const list = await openAccounts(tab);
  await list.getByRole('button', { name: `Sign out ${account.email}`, exact: true }).click();
  const confirm = tab.getByRole('dialog', { name: `Sign out ${account.email}?` });
  await expect(confirm).toContainText(
    'Signing out deletes 1 change that has not reached the server.',
  );
  await confirm.getByRole('button', { name: 'Sign out', exact: true }).click();
}

/** The page went on as the account left, with its rows and none of the other's. */
async function expectOnlyFirst(page: Page, first: TestAccount) {
  await openHomeOf(page, first);
  await expect(tag(page, 'First kitchen')).toBeVisible();
  for (const name of ['Second kitchen', 'Unsent']) await expect(tag(page, name)).toHaveCount(0);
}

test('signing out where another tab keeps the queue clears the tab and only that account’s data', async ({
  page,
  context,
}) => {
  test.slow();
  const { first, second, tab } = await openWhereAnotherTabKeepsTheQueue(page, context);
  await openHomeOf(tab, second);
  await signOutWithUnsent(tab, second);

  await expectOnlyFirst(tab, first);
  await expectHomeOf(page, first);
  await expect.poll(() => keptFor(page, second)).toEqual([]);
  expect(await keptFor(page, first)).toEqual(dataOf(first).sort());
});

test('signing out in another tab clears the tab that keeps the queue, which never sends it', async ({
  page,
  context,
}) => {
  test.slow();
  const { first, second, tab, writes, reconnect } = await openWhereAnotherTabKeepsTheQueue(
    page,
    context,
  );
  await signOutWithUnsent(tab, second);

  await expectOnlyFirst(page, first);
  await expectHomeOf(tab, first);
  await expect.poll(() => keptFor(page, second)).toEqual([]);

  writes.length = 0;
  await reconnect();
  await page.waitForTimeout(QUIET_MS);
  expect(writes).toEqual([]);
  await expectTags(page, first, ['First kitchen']);
  await expectTags(page, second, ['Second kitchen']);
});

test('signing out another account deletes its queue and leaves the one showing alone', async ({
  page,
  context,
}) => {
  const first = await signUp(page);
  const reconnect = await disconnect(context, WRITES);
  await addTag(page, 'First unsent');
  const second = await addAccount(page);
  await addTag(page, 'Second unsent');
  await signOutAccount(page, first);
  expect(await keptFor(page, first)).toEqual([]);
  await openTags(page);
  await expect(tag(page, 'Second unsent')).toBeVisible();

  await reconnect();
  await expectTags(page, second, ['Second unsent']);
  await page.waitForTimeout(QUIET_MS);
  await expectTags(page, await newSession(page.request, first), []);
});

test('a page still open takes no writes for an account that is signing out', async ({
  page,
  context,
}) => {
  const account = await signUp(page);
  // What a sign-out in another tab sets first, before it ends the session.
  await page.evaluate((id) => {
    localStorage.setItem(`bounce-account-removed:${id}`, 'true');
  }, account.user.id);
  const writes = watchWrites(context);
  await openTags(page);
  await tagsSection(page).getByRole('button', { name: 'New tag', exact: true }).click();
  await saveTagForm(page, 'New tag', 'Too late');
  await expect(page.getByText(/This account is signing out\./).first()).toBeVisible();
  await expect(tag(page, 'Too late')).toHaveCount(0);
  expect(writes).toEqual([]);
});

test('a tab that had the outbox of an account open does not bring it back', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'The outbox does not depend on the layout.');
  await page.goto('/login');
  const left = await page.evaluate(async () => {
    const { openOutbox } = await import(/* @vite-ignore */ '/src/lib/localStore.ts');
    const failed = () => 'refused';
    const tab = await openOutbox('left');
    await tab.storage.set('tx:1', 'queued');
    // Another tab signs the account out while this one is still sending the change.
    await (await openOutbox('left')).destroy();
    const answers = [
      await tab.storage.get('tx:1').catch(failed),
      await tab.storage.set('tx:1', 'to retry').catch(failed),
      await tab.taken.take('1', 'taken').catch(failed),
      await tab.taken.forget('1').catch(failed),
    ];
    const names = (await indexedDB.databases()).map(({ name }) => name);
    return { answers, kept: names.includes('bounce-outbox-left') };
  });
  expect(left).toEqual({ answers: Array(4).fill('refused'), kept: false });
});

test('a sign-out that was cut short is finished before anything opens', async ({ page }) => {
  const account = await signUp(page);
  await addTag(page, 'Kitchen');
  await expectTags(page, account, ['Kitchen']);
  await expectStored(page, 'tags', 1);
  // The page closed right after the sign-out was confirmed.
  await page.evaluate((id) => {
    localStorage.setItem(`bounce-account-removed:${id}`, 'true');
  }, account.user.id);
  await page.reload();
  await expect(page).toHaveURL(/\/login/, { timeout: APP_LOAD_TIMEOUT });
  expect(await keptData(page)).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem('bounce-auth-token'))).toBeNull();
});

/**
 * Has a worker in `tab` hold a file open, as a tab with the database does, until the app in `page`
 * has failed to delete one. `signsIn` first takes the mark off, as signing in again does.
 */
async function holdUntilRefused(tab: Page, page: Page, file: string, signsIn?: string) {
  await tab.evaluate(
    async ([file, signsIn]) => {
      const code = `(async () => {
        const root = await navigator.storage.getDirectory();
        const file = await root.getFileHandle('${file}', { create: true });
        let handle;
        // The page that had it open may have left just now.
        while (!handle) {
          handle = await file.createSyncAccessHandle().catch((error) => {
            if (error.name !== 'NoModificationAllowedError') throw error;
            return new Promise((resolve) => setTimeout(resolve, 50));
          });
        }
        onmessage = () => handle.close();
        postMessage('open');
      })()`;
      const worker = new Worker(URL.createObjectURL(new Blob([code])));
      await new Promise((resolve) => {
        worker.onmessage = resolve;
      });
      new BroadcastChannel('refused').onmessage = async () => {
        const mark = `bounce-account-removed:${signsIn}`;
        if (signsIn) await navigator.locks.request(mark, () => localStorage.removeItem(mark));
        worker.postMessage('close');
      };
    },
    [file, signsIn] as const,
  );
  const watch = () => {
    const remove = FileSystemDirectoryHandle.prototype.removeEntry;
    FileSystemDirectoryHandle.prototype.removeEntry = async function (...args) {
      try {
        await remove.apply(this, args);
      } catch (error) {
        Object.assign(window, { refused: (error as Error).name });
        new BroadcastChannel('refused').postMessage('refused');
        throw error;
      }
    };
  };
  await page.addInitScript(watch);
  await page.evaluate(watch);
}

const refusal = (page: Page) =>
  page.evaluate(() => (window as unknown as { refused?: string }).refused);

for (const signsIn of [false, true])
  test(`what a closing tab still had open is ${signsIn ? 'kept if its account signs in again' : 'deleted without another start'}`, async ({
    page,
    context,
    isMobile,
  }) => {
    test.skip(isMobile, 'What is left on the device does not depend on the layout.');
    await page.goto('/login');
    const tab = await context.newPage();
    await tab.goto('/login');
    await holdUntilRefused(tab, page, 'bounce-gone.sqlite', signsIn ? 'gone' : undefined);
    await tab.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      for (const name of ['bounce-gone.sqlite-wal', 'bounce-gone2.sqlite'])
        await root.getFileHandle(name, { create: true });
      localStorage.setItem('bounce-account-removed:gone', 'true');
    });
    await page.reload();
    await expect.poll(() => refusal(page)).toBe('NoModificationAllowedError');
    const other = ['bounce-gone2.sqlite'];
    if (!signsIn) return expect.poll(() => keptData(page)).toEqual(other);
    // Longer than it goes on trying.
    await page.waitForTimeout(QUIET_MS);
    expect(await keptData(page)).toEqual([
      'bounce-gone.sqlite',
      'bounce-gone.sqlite-wal',
      ...other,
    ]);
  });

test('signing out another account deletes a database that was still in use, without another load', async ({
  page,
  context,
  isMobile,
}) => {
  test.skip(isMobile, 'What is left on the device does not depend on the layout.');
  const first = await signUp(page);
  const second = await addAccount(page);
  const tab = await context.newPage();
  await tab.goto('/build.json');
  await holdUntilRefused(tab, page, `bounce-${first.user.id}.sqlite`);
  let loads = 0;
  page.on('load', () => {
    loads += 1;
  });
  await signOutAccount(page, first);
  await expect.poll(() => keptFor(page, first)).toEqual([]);
  expect(await refusal(page)).toBe('NoModificationAllowedError');
  expect(loads).toBe(0);
  expect(await keptFor(page, second)).toEqual(dataOf(second).sort());
});

/** Asks to sign the account out in `tab`, and saves one more change in `page` meanwhile. */
async function askWhileAnotherTabSaves(tab: Page, page: Page, account: TestAccount) {
  const list = await openAccounts(tab);
  await list.getByRole('button', { name: `Sign out ${account.email}`, exact: true }).click();
  const confirm = tab.getByRole('dialog', { name: `Sign out ${account.email}?` });
  await expect(confirm).toContainText(
    'Signing out deletes 1 change that has not reached the server.',
  );
  await addTag(page, 'Late');
  const signOut = confirm.getByRole('button', { name: 'Sign out', exact: true });
  await signOut.click();
  await expect(confirm).toContainText(
    'There are new changes. Signing out deletes 2 changes that have not reached the server.',
  );
  return { confirm, signOut };
}

for (const shown of ['showing', 'not showing'])
  test(`signing out an account that is ${shown} asks again about a change saved meanwhile`, async ({
    page,
    context,
  }) => {
    test.slow();
    const { first, second, tab } = await openWhereAnotherTabKeepsTheQueue(page, context);
    if (shown === 'not showing') {
      await tab.goto('/u/1/');
      await expectHomeOf(tab, first);
    }
    const { confirm, signOut } = await askWhileAnotherTabSaves(tab, page, second);
    await signOut.click();
    await expect(confirm).toBeHidden({ timeout: APP_LOAD_TIMEOUT });
    await expectHomeOf(tab, first);
    await expectOnlyFirst(page, first);
    await expect.poll(() => keptFor(page, second)).toEqual([]);
  });

for (const end of ['cancelled', 'closed with its tab'])
  test(`a sign-out that asks again and is ${end} deletes nothing, and the rest is sent`, async ({
    page,
    context,
  }) => {
    test.slow();
    const { second, tab, writes, reconnect } = await openWhereAnotherTabKeepsTheQueue(
      page,
      context,
    );
    const { confirm } = await askWhileAnotherTabSaves(tab, page, second);
    // Another tab can save while it asks.
    await addTag(page, 'Later');
    if (end === 'cancelled') {
      await confirm.getByRole('button', { name: 'Cancel' }).click();
      await expect(confirm).toBeHidden();
    } else await tab.close();
    // Longer than an open tab takes to finish a sign-out that was cut short.
    await page.waitForTimeout(QUIET_MS);
    for (const name of ['Second kitchen', 'Unsent', 'Late', 'Later'])
      await expect(tag(page, name)).toBeVisible();
    writes.length = 0;
    await reconnect();
    await expectTags(page, second, ['Late', 'Later', 'Second kitchen', 'Unsent']);
    expect([...new Set(writes.map(({ what }) => what))]).toEqual([
      'POST Unsent',
      'POST Late',
      'POST Later',
    ]);
    // Nor does the next page finish it.
    await page.reload();
    await openHomeOf(page, second);
    await expect(tag(page, 'Later')).toBeVisible();
  });

test('a sign-out whose tab closed midway is finished by a tab that is still open', async ({
  page,
  context,
}) => {
  test.slow();
  const { first, second, tab, writes, reconnect } = await openWhereAnotherTabKeepsTheQueue(
    page,
    context,
  );
  // The server does not answer the first tab, which closes while it waits.
  let asked = 0;
  await context.route('**/api/auth/sign-out', (route) => {
    asked += 1;
    if (asked > 1) return route.fallback();
  });
  await signOutWithUnsent(tab, second);
  await expect.poll(() => asked).toBe(1);
  await tab.close();

  // The other one leaves as if that had finished, and deletes only what the user agreed to lose.
  await expectOnlyFirst(page, first);
  expect(asked).toBe(2);
  await expect.poll(() => keptFor(page, second)).toEqual([]);
  writes.length = 0;
  await reconnect();
  await page.waitForTimeout(QUIET_MS);
  expect(writes).toEqual([]);
  await expectTags(page, await newSession(page.request, second), ['Second kitchen']);
});

test('a page with an open form loads again after its account left and came back', async ({
  page,
  context,
}) => {
  test.slow();
  const account = await signUp(page);
  await openTags(page);
  await tagsSection(page).getByRole('button', { name: 'New tag', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'New tag' });
  await form.getByLabel('Name', { exact: true }).fill('Half done');
  let loads = 0;
  page.on('load', () => {
    loads += 1;
  });

  const tab = await context.newPage();
  await tab.goto('/');
  await expectHomeOf(tab, account);
  await signOutAccount(tab, account);
  await signIn(tab, account);
  await expectHomeOf(tab, account);
  await page.waitForTimeout(QUIET_MS);
  await expect(form.getByLabel('Name', { exact: true })).toHaveValue('Half done');
  expect(loads).toBe(0);

  // Emptied, it holds nothing that a load would drop.
  await form.getByLabel('Name', { exact: true }).fill('');
  await expect.poll(() => loads, { timeout: APP_LOAD_TIMEOUT }).toBe(1);
  await tab.close();
  await addTag(page, 'Kept');
  await expectTags(page, await newSession(page.request, account), ['Kept']);
});

test('a slow sign-out is left to the tab that runs it', async ({ page, context, isMobile }) => {
  test.skip(isMobile, 'Which tab signs out does not depend on the layout.');
  test.slow();
  const { first, second, tab } = await openWhereAnotherTabKeepsTheQueue(page, context);
  let asked = 0;
  await context.route('**/api/auth/sign-out', async (route) => {
    asked += 1;
    // Longer than the other tab waits once one has ended.
    await new Promise((resolve) => setTimeout(resolve, 4000));
    await route.fallback();
  });
  await signOutWithUnsent(tab, second);
  await expectOnlyFirst(page, first);
  await expectHomeOf(tab, first);
  await expect.poll(() => keptFor(page, second)).toEqual([]);
  expect(asked).toBe(1);
});

test('the sign-in page opens nobody’s data', async ({ page, isMobile }) => {
  test.skip(isMobile, 'What a page loads does not depend on the layout.');
  await signUp(page);
  const shapes: string[] = [];
  page.on('request', (request) => {
    if (/\/api\/shapes\/|\/lib\/collections\.ts/.test(request.url())) shapes.push(request.url());
  });
  await openAccounts(page);
  await page.getByRole('link', { name: 'Add account' }).click();
  await expect(page.getByRole('button', { name: /^Back to / })).toBeVisible({
    timeout: APP_LOAD_TIMEOUT,
  });
  // Add account changes the route within the signed-in document, which goes on reading its shapes
  // until the reload replaces it. Every document from there on is the sign-in page's own.
  await page.reload({ waitUntil: 'commit' });
  shapes.length = 0;
  await expect(page.getByRole('button', { name: /^Back to / })).toBeVisible({
    timeout: APP_LOAD_TIMEOUT,
  });
  await page.waitForTimeout(2000);
  expect(shapes).toEqual([]);
});
