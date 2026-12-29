import { type CDPSession, expect, type Page, test } from './fixtures';
import {
  APP_LOAD_TIMEOUT,
  addAccount,
  addTag,
  disconnect,
  expectHomeOf,
  expectStored,
  expectTags,
  newSession,
  openAccounts,
  openTags,
  settled,
  shapeRows,
  signIn,
  signOutAccount,
  signUp,
  switchAccount,
  type TestAccount,
  tag,
} from './helpers';

/** A swipe across the account's avatar: sideways with a mouse, or with a real finger. */
async function swipeAvatar(page: Page, isMobile: boolean) {
  const avatar = page.getByRole('button', { name: /^Account: / }).locator('[data-account-avatar]');
  const box = await settled(avatar);
  const y = box.y + box.height / 2;
  const from = box.x + box.width / 2;
  const points = [-6, -12, -18, -24, -30].map((dx) => ({ x: from + dx, y }));
  if (!isMobile) {
    await page.mouse.move(from, y);
    await page.mouse.down();
    for (const point of points) await page.mouse.move(point.x, point.y);
    await page.mouse.up();
    return;
  }
  const session: CDPSession = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', point?: { x: number; y: number }) =>
    session.send('Input.dispatchTouchEvent', { type, touchPoints: point ? [point] : [] });
  await send('touchStart', { x: from, y });
  for (const point of points) {
    await send('touchMove', point);
    await page.waitForTimeout(16);
  }
  await send('touchEnd');
}

const summary = (page: Page) => page.getByRole('region', { name: 'Signed in as' });

test('accounts signed in together keep their own homes, at their own addresses', async ({
  page,
  isMobile,
}) => {
  const first = await signUp(page, 'Europe/Lisbon');
  // One account has nobody to be told apart from.
  await expect(page).toHaveURL(/^https?:\/\/[^/]+\/$/);

  const second = await addAccount(page, 'Asia/Seoul');
  // With several signed in, the address says whose page it is.
  await expect(page).toHaveURL(/\/u\/2\/$/);

  // A swipe across the avatar goes to the other account. The browser's cookie stays the second
  // account's; the bearer token says whose home is read.
  await swipeAvatar(page, isMobile);
  await expect(page.getByText(`Switched to ${first.email}`)).toBeVisible({
    timeout: APP_LOAD_TIMEOUT,
  });
  await expect(page).toHaveURL(/\/u\/1\/$/);
  await expectHomeOf(page, first);
  await expect(page.getByRole('button', { name: `Account: ${second.email}` })).toHaveCount(0);

  // The list marks the account in use, and a tap on another switches to it.
  const list = await openAccounts(page);
  await expect(list.getByRole('button', { name: first.email, exact: true })).toHaveAttribute(
    'aria-current',
    'true',
  );
  await list.getByRole('button', { name: second.email, exact: true }).click();
  await expectHomeOf(page, second);
  await expect(page).toHaveURL(/\/u\/2\/$/);
  await switchAccount(page, first);
  await expectHomeOf(page, first);
});

test('tabs show different accounts side by side, and signing one out leaves the rest', async ({
  page,
}) => {
  // This scenario signs in three times and loads both tabs repeatedly.
  test.slow();
  const first = await signUp(page, 'Europe/Lisbon');
  const second = await addAccount(page, 'Asia/Seoul');

  // A new tab starts as the account last used.
  const tab = await page.context().newPage();
  await tab.goto('/');
  await expectHomeOf(tab, second);
  await expect(tab).toHaveURL(/\/u\/2\/$/);

  // The other tab keeps the second account through a switch here and a reload.
  await switchAccount(page, first);
  await expectHomeOf(page, first);
  await tab.reload();
  await expectHomeOf(tab, second);
  await expect(tab).toHaveURL(/\/u\/2\/$/);

  // Signing out elsewhere leaves this page as it is, and ends the session on the server. The
  // tab that showed the account moves to the one left, which needs no number.
  await signOutAccount(page, second);
  await expectHomeOf(page, first);
  await expectHomeOf(tab, first);
  await expect(tab).toHaveURL(/^https?:\/\/[^/]+\/$/);
  await tab.close();

  // Signing out the account in use goes on as another, and to sign-in only when none is left.
  await addAccount(page);
  await page.goto('/settings/account');
  await expect(page).toHaveURL(/\/u\/3\/settings\/account$/);
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expectHomeOf(page, first);
  await page.goto('/settings/account');
  await expect(summary(page)).toContainText(first.email);
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page).toHaveURL(/\/login$/, { timeout: APP_LOAD_TIMEOUT });
  await expect(page.getByRole('button', { name: /^Back to / })).toBeHidden();
  expect(
    await page.evaluate(() => [
      localStorage.getItem('bounce-auth-token'),
      localStorage.getItem('bounce-accounts'),
    ]),
  ).toEqual([null, null]);
});

test('a page whose account signed out elsewhere does nothing as another', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'Requests do not depend on the layout.');
  const first = await signUp(page, 'Europe/Lisbon');
  // The browser's cookie is now this account's.
  const second = await addAccount(page, 'Asia/Seoul');
  await page.goto('/u/1/settings/account');
  await expect(summary(page)).toContainText(first.email, { timeout: APP_LOAD_TIMEOUT });
  // An unsaved draft keeps the page where it is.
  await page.getByRole('button', { name: 'Change password' }).click();
  await page.getByLabel('Current password').fill('draft');

  const tab = await page.context().newPage();
  await tab.goto('/u/2/');
  await expectHomeOf(tab, second);
  await signOutAccount(tab, first);

  let changes = 0;
  page.on('request', (request) => {
    if (request.method() === 'PATCH') changes += 1;
  });
  const outcome = await page.evaluate(async () => {
    const { api } = await import(/* @vite-ignore */ '/src/lib/api.ts');
    const { authClient } = await import(/* @vite-ignore */ '/src/lib/auth.ts');
    const { ChangeHeldError } = await import(/* @vite-ignore */ '/src/lib/compatibility.ts');
    const written = await api.updateHome({ timeZone: 'Asia/Tokyo' }).then(
      () => 'changed a home',
      (error: unknown) => (error instanceof ChangeHeldError ? 'kept' : String(error)),
    );
    // Nothing keeps another request back, so the server has to refuse it.
    const asked = await api.pushKey().then(
      () => 'answered as another',
      (error: { status?: number }) => error.status,
    );
    const { data } = await authClient.getSession();
    await authClient.signOut();
    return { written, asked, session: data };
  });
  expect(outcome).toEqual({ written: 'kept', asked: 401, session: null });
  expect(changes).toBe(0);
  const homes = await shapeRows(page.request, 'homes', second);
  expect(homes).toMatchObject([{ time_zone: second.timeZone }]);
  await tab.close();
});

/**
 * Opens a tab that stays in the middle of signing an account out until `letGo`: either waiting for the
 * server, or in a step that deletes its data. The step itself is over by then, as what the tab does
 * next is what matters. The outbox is gone before the first file, which another tab can have in use.
 */
async function openStuckTab(page: Page, path: string, at: 'server' | 'deletion') {
  const tab = await page.context().newPage();
  await tab.addInitScript((at) => {
    const freed = new Promise((resolve) => window.addEventListener('test-go-on', resolve));
    const stop = () => {
      Object.assign(window, { isStuck: true });
      return freed;
    };
    if (at === 'deletion') {
      const remove = FileSystemDirectoryHandle.prototype.removeEntry;
      FileSystemDirectoryHandle.prototype.removeEntry = async function (...args) {
        try {
          await remove.apply(this, args);
        } finally {
          // The database's own library deletes files too.
          if (args[0].startsWith('bounce-')) await stop();
        }
      };
      return;
    }
    // The app gives up on the server after five seconds.
    const start = window.setTimeout;
    window.setTimeout = ((run: () => void, ms?: number, ...rest: unknown[]) => {
      if (ms !== 5000) return start(run, ms, ...rest);
      void freed.then(run);
      return 0;
    }) as typeof window.setTimeout;
    const send = window.fetch;
    window.fetch = async (input, init) => {
      const answer = await send(input, init);
      const url = input instanceof Request ? input.url : String(input);
      if (url.endsWith('/api/auth/sign-out')) await stop();
      return answer;
    };
  }, at);
  await tab.goto(path);
  return tab;
}

const untilStuck = (tab: Page) =>
  expect
    .poll(() => tab.evaluate(() => 'isStuck' in window), { timeout: APP_LOAD_TIMEOUT })
    .toBe(true);

const letGo = (tab: Page) => tab.evaluate(() => window.dispatchEvent(new Event('test-go-on')));

const signOutHere = (page: Page) =>
  page.getByRole('button', { name: 'Sign out', exact: true }).click({ timeout: APP_LOAD_TIMEOUT });

/** Has `page` show the sign-in page, which has nothing of an account open. */
async function openSignIn(page: Page) {
  await page.goto('/login');
  await expect(page.getByLabel('Email')).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
}

/** How long signing in behind a stuck tab may take, and the page after it. */
const PAST_STUCK_TIMEOUT = 25_000 + APP_LOAD_TIMEOUT;

/**
 * `tab` goes on, and what was changed on `page` since it signed in again is kept, and is sent. A tab that
 * still has the outbox keeps `page` from storing a change to send later, so that one is sent at once.
 */
async function expectKept(page: Page, tab: Page, account: TestAccount, hasOutbox = false) {
  const reconnect = hasOutbox ? async () => {} : await disconnect(page.context(), '**/api/tags**');
  await addTag(page, 'Changed since');
  const kept = () =>
    page.evaluate((id) => {
      const names = ['bounce-auth-token', `bounce-push:${id}`, `bounce-notes-draft:${id}:tracker`];
      return names.map((name) => localStorage.getItem(name));
    }, account.user.id);
  await page.evaluate((id) => {
    localStorage.setItem(`bounce-push:${id}`, 'true');
    localStorage.setItem(`bounce-notes-draft:${id}:tracker`, '{}');
  }, account.user.id);
  const before = await kept();
  await letGo(tab);
  // Longer than the rest of a sign-out takes.
  await page.waitForTimeout(4000);
  expect(await kept()).toEqual(before);
  // It shows the account again by now, and would take the outbox as this page loads. Only the tab that
  // has it shows what is not sent yet.
  await tab.close();
  await page.reload();
  await openTags(page);
  for (const name of ['Kitchen', 'Changed since'])
    await expect(tag(page, name)).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
  await reconnect();
  const session = await newSession(page.request, account);
  await expectTags(page, session, ['Changed since', 'Kitchen']);
}

test('signing in again during a sign-out keeps what is changed from then on', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'What is kept does not depend on the layout.');
  test.slow();
  const account = await signUp(page);
  await addTag(page, 'Kitchen');
  await expectTags(page, account, ['Kitchen']);
  await openSignIn(page);
  const tab = await openStuckTab(page, '/settings/account', 'server');
  await signOutHere(tab);
  await untilStuck(tab);
  await signIn(page, account);
  await expectHomeOf(page, account);
  await expectKept(page, tab, account, true);
});

for (const which of ['the account in use', 'another account'])
  test(`signing in again does not wait for good for a tab stuck signing out ${which}`, async ({
    page,
    isMobile,
  }) => {
    const isOther = which === 'another account';
    test.skip(isMobile && isOther, 'The one with the account in use runs on both layouts.');
    test.slow();
    const account = await signUp(page);
    await addTag(page, 'Kitchen');
    await expectTags(page, account, ['Kitchen']);
    await expectStored(page, 'tags', 1);
    // Its database can be deleted only once no other tab has it open.
    await openSignIn(page);
    const tab = await openStuckTab(page, isOther ? '/' : '/settings/account', 'deletion');
    if (isOther) {
      await expectHomeOf(tab, account);
      await addAccount(tab);
      const list = await openAccounts(tab);
      await list.getByRole('button', { name: `Sign out ${account.email}`, exact: true }).click();
      await signOutHere(tab);
    } else await signOutHere(tab);
    await untilStuck(tab);
    await signIn(page, account);
    await expect(page.getByRole('button', { name: 'Finishing sign-out…' })).toBeDisabled();
    // It waits for 20 seconds.
    await expect(page).not.toHaveURL(/\/login/, { timeout: PAST_STUCK_TIMEOUT });
    await expectHomeOf(page, account);
    await expectKept(page, tab, account);
  });

test('an account signed in past a stuck tab can be signed out again', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'Signing out does not depend on the layout.');
  test.slow();
  const account = await signUp(page);
  await expectStored(page, 'homes', 1);
  await openSignIn(page);
  const tab = await openStuckTab(page, '/settings/account', 'deletion');
  await signOutHere(tab);
  await untilStuck(tab);
  await signIn(page, account);
  await expect(page).not.toHaveURL(/\/login/, { timeout: PAST_STUCK_TIMEOUT });
  await expectHomeOf(page, account);
  await page.goto('/settings/account');
  await signOutHere(page);
  await expect(page).toHaveURL(/\/login$/, { timeout: APP_LOAD_TIMEOUT });
  expect(await page.evaluate(() => localStorage.getItem('bounce-auth-token'))).toBeNull();
});

test('a tab with an open form loads again after its account signed in past a stuck tab', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'Which tab loads again does not depend on the layout.');
  test.slow();
  const account = await signUp(page);
  await addTag(page, 'Kitchen');
  await expectTags(page, account, ['Kitchen']);
  await openSignIn(page);
  const open = await page.context().newPage();
  await open.goto('/');
  await openTags(open);
  await open.getByRole('button', { name: 'New tag', exact: true }).click();
  const name = open.getByRole('dialog', { name: 'New tag' }).getByLabel('Name', { exact: true });
  await name.fill('Half done');
  let loads = 0;
  open.on('load', () => {
    loads += 1;
  });
  const tab = await openStuckTab(page, '/settings/account', 'deletion');
  await signOutHere(tab);
  await untilStuck(tab);
  await signIn(page, account);
  await expect(page).not.toHaveURL(/\/login/, { timeout: PAST_STUCK_TIMEOUT });
  await expectHomeOf(page, account);
  await expect(name).toHaveValue('Half done');
  expect(loads).toBe(0);

  // Emptied, it holds nothing that a load would drop.
  await name.fill('');
  await expect.poll(() => loads, { timeout: APP_LOAD_TIMEOUT }).toBe(1);
  await letGo(tab);
  await addTag(open, 'Kept');
  await expectTags(page, await newSession(page.request, account), ['Kept', 'Kitchen']);
});

test('a page that is opened behind a stuck tab starts, and can sign in', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'Starting does not depend on the layout.');
  test.slow();
  const account = await signUp(page);
  await addTag(page, 'Kitchen');
  await expectTags(page, account, ['Kitchen']);
  await openSignIn(page);
  const tab = await openStuckTab(page, '/settings/account', 'deletion');
  await signOutHere(tab);
  await untilStuck(tab);
  await page.goto('/login');
  await expect(page.getByLabel('Email')).toBeVisible({ timeout: PAST_STUCK_TIMEOUT });
  await signIn(page, account);
  await expectHomeOf(page, account);
  await expectKept(page, tab, account);
});

test('an address names its account, as a bookmark of it does', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Addresses do not depend on the layout.');
  const first = await signUp(page);
  const second = await addAccount(page);

  // The tab shows the second account; the address asks for the first.
  await page.goto('/u/1/');
  await expectHomeOf(page, first);
  await expect(page).toHaveURL(/\/u\/1\/$/);
  // Links within the app keep the account's number.
  await page.goto('/u/1/settings/account');
  await expect(summary(page)).toContainText(first.email, { timeout: APP_LOAD_TIMEOUT });
  await page.reload();
  await expect(summary(page)).toContainText(first.email, { timeout: APP_LOAD_TIMEOUT });

  // Another tab opens the other account's address beside it.
  const tab = await page.context().newPage();
  await tab.goto('/u/2/settings/account');
  await expect(summary(tab)).toContainText(second.email, { timeout: APP_LOAD_TIMEOUT });
  await tab.close();

  // An address of an account that signed out asks for it, then carries on to its page.
  await signOutAccount(page, second);
  await page.goto('/u/2/settings/account');
  await expect(page).toHaveURL(/\/login\?redirect=%2Fsettings%2Faccount$/, {
    timeout: APP_LOAD_TIMEOUT,
  });
  await signIn(page, second);
  // It signs in again with the number its bookmarks name.
  await expect(page).toHaveURL(/\/u\/2\/settings\/account$/, { timeout: APP_LOAD_TIMEOUT });
  await expect(summary(page)).toContainText(second.email, { timeout: APP_LOAD_TIMEOUT });
  // A number nobody has on this device asks to sign in, too.
  await page.goto('/u/9/');
  await expect(page).toHaveURL(/\/login$/, { timeout: APP_LOAD_TIMEOUT });
  await expect(page.getByRole('button', { name: /^Back to / })).toBeVisible();
});

test('putting the accounts in order renumbers their addresses, in every open tab', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'Addresses do not depend on the layout.');
  const first = await signUp(page);
  const second = await addAccount(page);
  await expect(page).toHaveURL(/\/u\/2\/$/);
  const tab = await page.context().newPage();
  await tab.goto('/u/1/');
  await expectHomeOf(tab, first);

  const list = await openAccounts(page);
  await page.getByRole('button', { name: `Move ${second.email}` }).press('ArrowUp');
  await expect(list.getByRole('listitem').first()).toContainText(second.email);

  // Both tabs keep their accounts and take their new numbers, without loading again.
  await expect(page).toHaveURL(/\/u\/1\/$/);
  await expect(tab).toHaveURL(/\/u\/2\/$/);
  await expectHomeOf(tab, first);
  await expect(tab.getByRole('link', { name: 'Settings' })).toHaveAttribute(
    'href',
    '/u/2/settings/appearance',
  );
  await page.keyboard.press('Escape');
  await expect(page.getByRole('link', { name: 'Settings' })).toHaveAttribute(
    'href',
    '/u/1/settings/appearance',
  );
  // The new numbers hold across loads.
  await page.goto('/u/1/');
  await expectHomeOf(page, second);
  await tab.reload();
  await expect(tab).toHaveURL(/\/u\/2\/$/, { timeout: APP_LOAD_TIMEOUT });
  await expectHomeOf(tab, first);
  await tab.close();
});
