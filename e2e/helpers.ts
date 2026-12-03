import {
  type APIRequestContext,
  type APIResponse,
  type BrowserContext,
  expect,
  type Locator,
  type Page,
  test,
} from '@playwright/test';
import { z } from 'zod';
import { TIME_ZONE_HEADER } from '../packages/shared/src/homes.ts';
import { parseTimestamptz } from '../packages/shared/src/sync.ts';

// Signing in reloads the page. The dev server sends the app unbundled, so on a busy machine
// that load far outlasts the default five seconds.
export const APP_LOAD_TIMEOUT = 30_000;

const signUpResponse = z.object({
  user: z.object({ id: z.string(), name: z.string(), email: z.string() }),
});

export const origin = () => new URL(test.info().project.use.baseURL ?? '').origin;
export const freshEmail = () => `e2e-${crypto.randomUUID()}@example.com`;

/**
 * The bearer token of the session a sign-in or sign-up response opened. The `token` in its
 * body is the bare session token, which the API does not take: only this signed one.
 */
export function bearerToken(response: APIResponse) {
  const token = response.headers()['set-auth-token'];
  expect(token).toBeTruthy();
  return token as string;
}

/** Makes an account through the API and returns what a request as that user needs. */
export async function createAccount(request: APIRequestContext, timeZone = 'UTC') {
  const email = freshEmail();
  const response = await request.post('/api/auth/sign-up/email', {
    headers: { Origin: origin(), [TIME_ZONE_HEADER]: timeZone },
    data: { email, name: '', password: 'password123' },
  });
  expect(response.ok()).toBeTruthy();
  const { user } = signUpResponse.parse(await response.json());
  const token = bearerToken(response);
  return { email, user, token, timeZone, headers: { Authorization: `Bearer ${token}` } };
}

export type TestAccount = Awaited<ReturnType<typeof createAccount>>;

/** Opens Trackers, where a stand-in for the catalog says whose home it is and lists its trackers. */
export async function openTrackers(page: Page) {
  const { pathname } = new URL(page.url());
  if (pathname.endsWith('/trackers')) return;
  // A phone's dock is Settings' page picker there, so it leaves the way it came.
  if (pathname.includes('/settings')) {
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(page).not.toHaveURL(/\/settings/);
    if (new URL(page.url()).pathname.endsWith('/trackers')) return;
  }
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Trackers', exact: true })
    .click({ timeout: APP_LOAD_TIMEOUT });
  await expect(page.getByRole('heading', { level: 1, name: 'Trackers' })).toBeVisible();
}

/** Opens Settings' Categories & tags, where the home's categories and tags are managed. */
export async function openCategories(page: Page) {
  const { pathname } = new URL(page.url());
  if (pathname.endsWith('/settings/categories')) return;
  if (!pathname.includes('/settings')) {
    await page
      .getByRole('link', { name: 'Settings', exact: true })
      .click({ timeout: APP_LOAD_TIMEOUT });
    await expect(page).toHaveURL(/\/settings\//);
  }
  if (test.info().project.use.isMobile) {
    await page.getByRole('button', { name: /^Settings page: / }).click();
    await page
      .getByRole('navigation', { name: 'Settings pages' })
      .getByRole('button', { name: 'Categories & tags', exact: true })
      .click();
  } else {
    await page
      .getByRole('navigation', { name: 'Settings pages' })
      .getByRole('link', { name: 'Categories & tags', exact: true })
      .click();
  }
  await expect(page).toHaveURL(/\/settings\/categories$/);
  await expect(page.getByRole('heading', { name: 'Categories', exact: true })).toBeVisible();
}

/** The page is the account's: the header names it, and it has the home the server keeps. */
export async function expectHomeOf(page: Page, account: TestAccount) {
  const name = account.user.name || account.email;
  await expect(page.getByRole('button', { name: `Account: ${name}`, exact: true })).toBeVisible({
    timeout: APP_LOAD_TIMEOUT,
  });
  await expect
    .poll(async () => (await shownRows(page, 'homes')).map(({ timeZone }) => timeZone), {
      timeout: APP_LOAD_TIMEOUT,
    })
    .toEqual([account.timeZone]);
}

/**
 * The page is the account's, as Trackers' stand-in says, and is left open at Categories & tags,
 * whose rows the sync tests watch.
 */
export async function openHomeOf(page: Page, account: TestAccount) {
  await expectHomeOf(page, account);
  await openTrackers(page);
  await expect(page.getByText(`Signed in as ${account.email}`)).toBeVisible();
  await expect(page.getByText(`Time zone: ${account.timeZone}`)).toBeVisible();
  await openCategories(page);
}

/**
 * Signs up a fresh user. The account is made through the API and its session stored as the app
 * stores one, which takes one page load where the form takes two. `auth.spec.ts` covers the form.
 */
export async function signUp(page: Page, timeZone?: string) {
  const account = await createAccount(page.request, timeZone);
  const context = page.context();
  await context.setStorageState({
    // The form's request leaves the session cookie in the browser too.
    cookies: await context.cookies(),
    origins: [
      {
        origin: origin(),
        localStorage: [
          { name: 'bounce-auth-token', value: account.token },
          { name: 'bounce-user', value: JSON.stringify(account.user) },
        ],
      },
    ],
  });
  await page.goto('/');
  await expectHomeOf(page, account);
  return account;
}

const shapeMessages = z.array(
  z.object({
    key: z.string().optional(),
    value: z.record(z.string(), z.unknown()).optional(),
    headers: z.object({ operation: z.string().optional() }),
  }),
);

/** A collection's rows as the server streams them to an account. */
export async function shapeRows(request: APIRequestContext, shape: string, account: TestAccount) {
  const rows = new Map<string, Record<string, unknown>>();
  let offset = '-1';
  let handle: string | undefined;
  for (let reads = 0; reads < 50; reads++) {
    const query = new URLSearchParams({ offset, ...(handle ? { handle } : {}) });
    const response = await request.get(`/api/shapes/${shape}?${query}`, {
      headers: account.headers,
    });
    expect(response.ok()).toBeTruthy();
    for (const { key, value, headers } of shapeMessages.parse(await response.json())) {
      if (!key) continue;
      if (headers.operation === 'delete') rows.delete(key);
      else rows.set(key, { ...rows.get(key), ...value });
    }
    handle = response.headers()['electric-handle'];
    offset = response.headers()['electric-offset'] ?? offset;
    if ('electric-up-to-date' in response.headers()) return [...rows.values()];
  }
  throw new Error(`The ${shape} shape never caught up`);
}

/** The names of an account's categories on the server, sorted. */
export async function categoryNames(request: APIRequestContext, account: TestAccount) {
  const rows = await shapeRows(request, 'categories', account);
  return rows.map(({ name }) => String(name)).sort();
}

/** Long enough for a queued write to be retried and streamed back. */
export const SYNC_TIMEOUT = 45_000;

/** Waits until these are all the categories the server has for an account. */
export async function expectCategories(page: Page, account: TestAccount, names: string[]) {
  await expect
    .poll(() => categoryNames(page.request, account), { timeout: SYNC_TIMEOUT })
    .toEqual([...names].sort());
}

/** A category or tag as Categories & tags lists it. */
export const category = (page: Page, name: string) => page.getByText(name, { exact: true });

/** The sheet that makes, edits or deletes a category or tag. */
const sheet = (page: Page, title: string) => page.getByRole('dialog', { name: title, exact: true });

async function fillName(page: Page, title: string, name: string, submit: string) {
  const dialog = sheet(page, title);
  await dialog.getByLabel('Name', { exact: true }).fill(name);
  await dialog.getByRole('button', { name: submit, exact: true }).click();
  return dialog;
}

/** Makes a category, without waiting to see it: a write can be refused on the device. */
export async function submitCategory(page: Page, name: string) {
  await openCategories(page);
  await page.getByRole('button', { name: 'New category', exact: true }).click();
  return fillName(page, 'New category', name, 'Add category');
}

export async function addCategory(page: Page, name: string) {
  await expect(await submitCategory(page, name)).toHaveCount(0);
  await expect(category(page, name)).toBeVisible();
}

export async function renameCategory(page: Page, name: string, next: string) {
  await openCategories(page);
  await page.getByRole('button', { name: `Edit ${name}`, exact: true }).click();
  await expect(await fillName(page, 'Edit category', next, 'Save')).toHaveCount(0);
  await expect(category(page, next)).toBeVisible();
}

/** Deletes a category, first reading how many trackers the confirmation says it affects. */
export async function deleteCategory(page: Page, name: string, affected?: string) {
  await openCategories(page);
  await page.getByRole('button', { name: `Edit ${name}`, exact: true }).click();
  await sheet(page, 'Edit category').getByRole('button', { name: 'Delete category' }).click();
  const confirm = sheet(page, `Delete ${name}?`);
  if (affected) await expect(confirm).toContainText(affected);
  await confirm.getByRole('button', { name: 'Delete category', exact: true }).click();
  await expect(category(page, name)).toHaveCount(0);
}

export async function addTag(page: Page, name: string) {
  await openCategories(page);
  await page.getByRole('button', { name: 'New tag', exact: true }).click();
  await expect(await fillName(page, 'New tag', name, 'Add tag')).toHaveCount(0);
  await expect(category(page, name)).toBeVisible();
}

export async function renameTag(page: Page, name: string, next: string) {
  await openCategories(page);
  await page.getByRole('button', { name: `Edit ${name}`, exact: true }).click();
  await expect(await fillName(page, 'Rename tag', next, 'Save')).toHaveCount(0);
  await expect(category(page, next)).toBeVisible();
}

/** Deletes a tag, first reading how many trackers the confirmation says it affects. */
export async function deleteTag(page: Page, name: string, affected?: string) {
  await openCategories(page);
  await page.getByRole('button', { name: `Edit ${name}`, exact: true }).click();
  await sheet(page, 'Rename tag').getByRole('button', { name: 'Delete tag' }).click();
  const confirm = sheet(page, `Delete ${name}?`);
  if (affected) await expect(confirm).toContainText(affected);
  await confirm.getByRole('button', { name: 'Delete tag', exact: true }).click();
  await expect(category(page, name)).toHaveCount(0);
}

/** What the header says about sync: nothing when all is well. */
export const syncStatus = (page: Page) => page.locator('[data-sync-indicator]').getByRole('status');

export type Collection =
  | 'homes'
  | 'categories'
  | 'tags'
  | 'trackers'
  | 'trackerTags'
  | 'completions'
  | 'reminders'
  | 'userSettings';

/** A collection's rows as a page shows them, unsent changes included. */
export const shownRows = (page: Page, collection: Collection) =>
  page.evaluate(async (id) => {
    const collections = await import(/* @vite-ignore */ '/src/lib/collections.ts');
    const rows = [...collections[`${id}Collection`].values()] as Record<string, unknown>[];
    return rows.map((row) =>
      Object.fromEntries(Object.entries(row).filter(([field]) => !field.startsWith('$'))),
    );
  }, collection);

/** Columns that are not text, as Electric streams them, and what they are on a device. */
const parsers: Record<string, (value: string) => unknown> = {
  completedAt: parseTimestamptz,
  createdAt: parseTimestamptz,
  updatedAt: parseTimestamptz,
  deletedAt: parseTimestamptz,
  setAt: parseTimestamptz,
  snoozedUntil: parseTimestamptz,
  firedAt: parseTimestamptz,
  timeKnown: (value) => value === 't',
  outsideWindow: (value) => value === 't',
  initial: (value) => value === 't',
  repeatDaily: (value) => value === 't' || value === 'true',
  showHomeFreshness: (value) => value === 't' || value === 'true',
  sound: (value) => value === 't' || value === 'true',
  snoozeMinutes: Number,
  reminderTimes: (value) => JSON.parse(value),
  leadDays: Number,
  daysBefore: Number,
  durationMinutes: Number,
  schedule: (value) => JSON.parse(value),
  notes: (value) => JSON.parse(value),
};

/** A collection's rows as the server has them, in the form a device keeps. */
export async function serverRows(
  request: APIRequestContext,
  account: TestAccount,
  collection: Collection,
) {
  const rows = await shapeRows(request, collection, account);
  return rows.map(({ home_id: _, ...row }) =>
    Object.fromEntries(
      Object.entries(row).map(([column, value]) => {
        const field = column.replace(/_(.)/g, (_match, letter: string) => letter.toUpperCase());
        const parse = parsers[field];
        return [field, parse && value !== null ? parse(String(value)) : value];
      }),
    ),
  );
}

const sorted = (rows: Record<string, unknown>[]) => {
  const key = ({ id, trackerId, tagId }: Record<string, unknown>) =>
    String(id ?? `${trackerId}${tagId}`);
  return [...rows].sort((a, b) => (key(a) < key(b) ? -1 : 1));
};

/** Waits until a page shows exactly what the server has. */
export async function expectAgreement(
  page: Page,
  account: TestAccount,
  collections: Collection[] = ['categories', 'tags', 'trackers', 'trackerTags', 'completions'],
) {
  for (const collection of collections) {
    await expect(async () => {
      const server = sorted(await serverRows(page.request, account, collection));
      expect(sorted(await shownRows(page, collection)), collection).toEqual(server);
    }).toPass({ timeout: SYNC_TIMEOUT });
  }
}

export const tracker = (page: Page, name: string) =>
  page.getByRole('article', { name, exact: true });

/** Chooses one of a form's pill options, as a tap on its label does. */
export const choose = (scope: Locator, name: string) =>
  scope
    .locator('label')
    .filter({ has: scope.page().getByRole('radio', { name, exact: true }) })
    .click();

/** Picks a date on or before today in a date picker, turning back through the months. */
export async function pickDate(scope: Locator, date: string) {
  const day = scope.locator(`[data-date="${date}"]`);
  for (let turns = 0; turns < 24 && !(await day.isVisible()); turns += 1) {
    await scope.getByRole('button', { name: 'Previous month' }).click();
  }
  await day.click();
}

/**
 * Adds a tracker from the dock's New tracker: every so many days after it was done, on a past
 * date or, without one, never. A fresh one is shown on Pulse only once Fresh is opened.
 */
export async function addTracker(page: Page, name: string, days: number, lastDone?: string) {
  await page.getByRole('button', { name: 'New tracker', exact: true }).click();
  const form = page.getByRole('form', { name: 'New tracker' });
  await form.getByLabel('Name', { exact: true }).fill(name);
  await form.getByRole('button', { name: 'Next' }).click();
  await form.getByLabel('Every', { exact: true }).fill(String(days));
  await form.getByLabel('Period', { exact: true }).selectOption('day');
  await form.getByRole('button', { name: 'Next' }).click();
  if (lastDone) {
    await choose(form, 'Pick a past date');
    await pickDate(form, lastDone);
  } else {
    await choose(form, 'Unknown / Never');
  }
  await form.getByRole('button', { name: 'Create tracker' }).click();
  await expect(form).toBeHidden();
  await expect
    .poll(async () => (await shownRows(page, 'trackers')).map((row) => row.name))
    .toContain(name);
}

/** Completes a tracker from Trackers' stand-in. */
export const completeTracker = (page: Page, name: string) =>
  page.getByRole('button', { name: `Complete ${name}`, exact: true }).click();

/** One-tap Bounce on a tracker's card in Pulse. */
export const bounceTracker = (page: Page, name: string) =>
  tracker(page, name)
    .getByRole('button', { name: `Bounce ${name}`, exact: true })
    .click();

/** A tracker's history as the page lists it, latest first. */
export const trackerHistory = (page: Page, name: string) =>
  tracker(page, name).getByRole('listitem', { includeHidden: true });

/**
 * Waits until a collection's rows are in the device's database. A streamed row is shown before
 * it is stored, so going offline right after would test luck.
 */
export async function expectStored(page: Page, collection: Collection, count: number) {
  await expect
    .poll(
      () =>
        page.evaluate(async (id) => {
          const collections = await import(/* @vite-ignore */ '/src/lib/collections.ts');
          const { adapter } = collections[`${id}Collection`].config.persistence;
          return ((await adapter.scanRows(id)) as unknown[]).length;
        }, collection),
      { timeout: APP_LOAD_TIMEOUT },
    )
    .toBe(count);
}

/**
 * Cuts a browser off from the API, not from the app's own files: the development server has no
 * service worker to open the app without them. `scripts/production-offline.mjs` covers that.
 * Returns what connects it again.
 */
export async function disconnect(context: BrowserContext, url: string | RegExp = '**/api/**') {
  await context.route(url, (route) => route.abort('connectionrefused'));
  return () => context.unroute(url);
}

/** The writes a browser sends, as `POST Kitchen` with the token it sent them with. */
export function watchWrites(context: BrowserContext) {
  const writes: { what: string; token: string | undefined }[] = [];
  context.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (!path.startsWith('/api/categories')) return;
    const body: unknown = request.postDataJSON();
    const name = z.object({ name: z.string() }).safeParse(body).data?.name;
    writes.push({
      what: [request.method(), name].filter(Boolean).join(' '),
      token: request.headers().authorization?.replace('Bearer ', ''),
    });
  });
  return writes;
}

/** Signs an account in from the sign-in page, which must be showing. */
export async function signIn(page: Page, account: TestAccount) {
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill('password123');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

/** The list of the device's accounts (Throw's ADR 0016), behind the header's avatar. */
export async function openAccounts(page: Page) {
  await page.getByRole('button', { name: /^Account: / }).click();
  // The popover, not Settings' own list of them.
  const list = page.getByRole('dialog').getByRole('list', { name: 'Accounts' });
  await expect(list).toBeVisible();
  return list;
}

/** Signs another account in from the list's "Add account", beside the one in use. */
export async function addAccount(page: Page, timeZone?: string) {
  const account = await createAccount(page.request, timeZone);
  await openAccounts(page);
  await page.getByRole('link', { name: 'Add account' }).click();
  await expect(page.getByRole('button', { name: /^Back to / })).toBeVisible({
    timeout: APP_LOAD_TIMEOUT,
  });
  await signIn(page, account);
  await expectHomeOf(page, account);
  return account;
}

export async function switchAccount(page: Page, account: TestAccount) {
  const list = await openAccounts(page);
  await list.getByRole('button', { name: account.email, exact: true }).click();
}

export async function signOutAccount(page: Page, account: TestAccount) {
  const list = await openAccounts(page);
  await list.getByRole('button', { name: `Sign out ${account.email}`, exact: true }).click();
  const confirm = page.getByRole('dialog', { name: `Sign out ${account.email}?` });
  await confirm.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(confirm).toBeHidden({ timeout: APP_LOAD_TIMEOUT });
}

/** Ends an account's session on the server, as an admin's password reset does. */
export async function endSession(request: APIRequestContext, account: TestAccount) {
  const ended = await request.post('/api/auth/sign-out', {
    headers: { ...account.headers, Origin: origin() },
    data: {},
  });
  expect(ended.ok()).toBeTruthy();
}

/** The account with a session of its own, whatever becomes of the one it had. */
export async function newSession(request: APIRequestContext, account: TestAccount) {
  const response = await request.post('/api/auth/sign-in/email', {
    headers: { Origin: origin() },
    data: { email: account.email, password: 'password123' },
  });
  expect(response.ok()).toBeTruthy();
  const token = bearerToken(response);
  return { ...account, token, headers: { Authorization: `Bearer ${token}` } };
}

/** What a browser keeps for accounts: the names of its databases, whichever kind. */
export const keptData = (page: Page) =>
  page.evaluate(async () => {
    const names: string[] = [];
    const root = await navigator.storage.getDirectory();
    for await (const name of root.keys()) names.push(name);
    for (const { name } of await indexedDB.databases()) names.push(name ?? '');
    return names.filter((name) => name.startsWith('bounce-')).sort();
  });

/** Waits for an element to stop moving. */
export async function settled(target: Locator) {
  let last = '';
  for (;;) {
    const box = await target.boundingBox();
    const now = JSON.stringify(box);
    if (box && now === last) return box;
    last = now;
    await target.page().waitForTimeout(100);
  }
}
