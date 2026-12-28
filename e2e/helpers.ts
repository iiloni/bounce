import { z } from 'zod';
import { TIME_ZONE_HEADER } from '../packages/shared/src/homes.ts';
import { API_PROTOCOL_HEADER, API_PROTOCOL_VERSION } from '../packages/shared/src/protocol.ts';
import { parseTimestamptz } from '../packages/shared/src/sync.ts';
import {
  type APIRequestContext,
  type APIResponse,
  type BrowserContext,
  expect,
  type Locator,
  type Page,
  test,
} from './fixtures';

/** Headers that make a faked answer the server's own, which a device drops a change over. */
export const OWN_ANSWER = { [API_PROTOCOL_HEADER]: String(API_PROTOCOL_VERSION) };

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

/** Opens Trackers, the catalog of the home's trackers. */
export async function openTrackers(page: Page) {
  if (new URL(page.url()).pathname.endsWith('/trackers')) return;
  // Settings is a page of its own, without the dock: Back leaves it in one step.
  if (new URL(page.url()).pathname.includes('/settings/')) {
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(page).not.toHaveURL(/\/settings\//);
    if (new URL(page.url()).pathname.endsWith('/trackers')) return;
  }
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Trackers', exact: true })
    .click({ timeout: APP_LOAD_TIMEOUT });
  await expect(page.getByRole('heading', { level: 1, name: 'Trackers' })).toBeVisible();
}

function accountButton(page: Page, account: TestAccount) {
  const name = account.user.name || account.email;
  return page.getByRole('button', { name: `Account: ${name}`, exact: true });
}

/** The page is the account's: the header names it, and it has the home the server keeps. */
export async function expectHomeOf(page: Page, account: TestAccount) {
  await expect(accountButton(page, account)).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
  await expectHomeTimeZone(page, account);
}

async function expectHomeTimeZone(page: Page, account: TestAccount) {
  await expect
    .poll(async () => (await shownRows(page, 'homes')).map(({ timeZone }) => timeZone), {
      timeout: APP_LOAD_TIMEOUT,
    })
    .toEqual([account.timeZone]);
}

/** Opens a page of Settings by its name in the list, from wherever the page is, without a reload. */
async function openSettingsPage(page: Page, name: string, path: string) {
  if (!new URL(page.url()).pathname.includes('/settings/')) {
    await page.getByRole('link', { name: 'Settings' }).click({ timeout: APP_LOAD_TIMEOUT });
    await expect(page).toHaveURL(/\/settings\//, { timeout: APP_LOAD_TIMEOUT });
  }
  if (new URL(page.url()).pathname.endsWith(path)) return;
  const pages = page.getByRole('navigation', { name: 'Settings pages' });
  if (test.info().project.use.isMobile) {
    await page.getByRole('button', { name: /^Settings page: / }).click();
    await pages.getByRole('button', { name, exact: true }).click();
  } else {
    await pages.getByRole('link', { name, exact: true }).click();
  }
  await expect(page).toHaveURL(new RegExp(`${path}$`));
}

/**
 * Waits for the page transition that brought the content on screen to end. Until then it takes
 * every tap, and from the third try Playwright scrolls the page in search of a spot that isn't
 * covered. On a phone that hides the dock, and Back with it. Wait for something on the new page
 * first: the address can change before the transition starts.
 */
async function transitionEnded(page: Page) {
  await expect(page.locator('html:active-view-transition')).toHaveCount(0);
}

/** Opens Settings › Appearance and waits for the section with Pulse's switches. */
export async function openAppearance(page: Page) {
  await openSettingsPage(page, 'Appearance', '/settings/appearance');
  await expect(page.getByRole('region', { name: 'Display and sound' })).toBeVisible({
    timeout: APP_LOAD_TIMEOUT,
  });
  await transitionEnded(page);
}

/** Opens Settings › Tags, the home's tags, from wherever the page is and without a reload. */
export async function openTags(page: Page) {
  await openSettingsPage(page, 'Tags', '/settings/tags');
  await expect(tagsSection(page)).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
  await transitionEnded(page);
}

/** The page is the account's: Settings › Home shows its time zone, and then its tags are open. */
export async function openHomeOf(page: Page, account: TestAccount) {
  await expectHomeOf(page, account);
  await openSettingsPage(page, 'Home', '/settings/home');
  await expect(page.getByText(account.timeZone.replaceAll('_', ' ')).first()).toBeVisible();
  await openTags(page);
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
    expect(response.ok(), `GET /api/shapes/${shape} answered ${response.status()}`).toBeTruthy();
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

/** The names of an account's tags on the server, sorted. */
export async function tagNames(request: APIRequestContext, account: TestAccount) {
  const rows = await shapeRows(request, 'tags', account);
  return rows.map(({ name }) => String(name)).sort();
}

/** Long enough for a queued write to be retried and streamed back. */
export const SYNC_TIMEOUT = 45_000;

/** Waits until these are all the tags the server has for an account. */
export async function expectTags(page: Page, account: TestAccount, names: string[]) {
  await expect
    .poll(() => tagNames(page.request, account), { timeout: SYNC_TIMEOUT })
    .toEqual([...names].sort());
}

/** Settings › Tags' list of the home's tags. */
export const tagsSection = (page: Page) => page.getByRole('region', { name: 'Tags', exact: true });

/** A tag in Settings › Tags, which must be open (`openTags`) for its absence to mean anything. */
export const tag = (page: Page, name: string) => tagsSection(page).getByText(name, { exact: true });

/** The open sheet or dialog of tag management, by its title. */
export const tagSheet = (page: Page, title: string) => page.getByRole('dialog', { name: title });

/** Fills the open tag form and saves it. */
export async function saveTagForm(page: Page, title: string, name: string) {
  const form = tagSheet(page, title);
  await form.getByLabel('Name', { exact: true }).fill(name);
  await form.getByRole('button', { name: 'Save tag', exact: true }).click();
}

export async function addTag(page: Page, name: string) {
  await openTags(page);
  await tagsSection(page).getByRole('button', { name: 'New tag', exact: true }).click();
  await saveTagForm(page, 'New tag', name);
  await expect(tagSheet(page, 'New tag')).toHaveCount(0);
  await expect(tag(page, name)).toBeVisible();
}

export async function renameTag(page: Page, name: string, next: string) {
  await openTags(page);
  await page.getByRole('button', { name: `Edit ${name}`, exact: true }).click();
  await saveTagForm(page, 'Edit tag', next);
  await expect(tag(page, next)).toBeVisible();
}

/** Deletes a tag and its branch through its menu and the confirmation. */
export async function deleteTag(page: Page, name: string) {
  await openTags(page);
  await page.getByRole('button', { name: `More for ${name}`, exact: true }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await tagSheet(page, `Delete ${name}?`).getByRole('button', { name: 'Delete tag' }).click();
  await expect(tag(page, name)).toHaveCount(0);
}

/** Puts off the update the server requires, as a user who carries on offline does. */
export async function keepWorkingOffline(page: Page) {
  const prompt = page.getByRole('dialog', { name: 'Update required to sync' });
  await prompt
    .getByRole('button', { name: 'Keep working offline' })
    .click({ timeout: SYNC_TIMEOUT });
  await expect(prompt).toHaveCount(0);
}

/** What the header says about sync: nothing when all is well. */
export const syncStatus = (page: Page) => page.locator('[data-sync-indicator]').getByRole('status');

/** How many changes of this page the server does not have yet. */
export const queuedCount = (page: Page) =>
  page.evaluate(async () => {
    const { getSyncStatus } = await import(/* @vite-ignore */ '/src/lib/syncStatus.ts');
    return getSyncStatus().pending as number;
  });

/** The header's word that the session has ended, with its Sign in again. */
export const signedOut = (page: Page) =>
  page.locator('[data-sync-indicator]').filter({ hasText: 'Signed out' });

export type Collection =
  | 'homes'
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
  collections: Collection[] = ['tags', 'trackers', 'trackerTags', 'completions'],
) {
  for (const collection of collections) {
    await expect(async () => {
      const server = sorted(await serverRows(page.request, account, collection));
      expect(sorted(await shownRows(page, collection)), collection).toEqual(server);
    }).toPass({ timeout: SYNC_TIMEOUT });
  }
}

const PULSE_GROUPS = { 'Needs Bounce': 'needsBounce', 'Coming Up': 'comingUp', Fresh: 'fresh' };

/**
 * A section of Pulse: its heading and its cards, which it draws in the catalog's masonry
 * (`CatalogMasonry`), each in its group, leaving out any fading away.
 */
export const pulseSection = (page: Page, name: keyof typeof PULSE_GROUPS) =>
  page.locator(`[data-masonry][data-group="${PULSE_GROUPS[name]}"]:not([data-exiting])`);

export const tracker = (page: Page, name: string) =>
  page.getByRole('article', { name, exact: true });

/**
 * Waits until the cards and headings around a card or heading of Pulse or Trackers are all in
 * their places. On the development server both pages open with their cards too far apart, and the
 * cards glide together for about half a second. Playwright waits only for the element it taps to
 * stand still, which one can do while cards still glide over it and the page grows shorter under
 * it. The press and the release then land on different elements, and the browser gives the click
 * to neither.
 *
 * Use it before the first tap on a page that has just opened. The cards also glide after a
 * Bounce, for people too, so a wait there would hide a tap that the app loses.
 */
export async function masonryAtRest(target: Locator) {
  await expect
    .poll(
      () =>
        target.evaluate(async (element) => {
          const canvas = element.closest('[data-pulse-canvas], [data-catalog-canvas]');
          if (!canvas) throw new Error('This is not in the masonry of Pulse or Trackers');
          const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
          // Each item right under another, 12px or 24px apart (`lib/masonry.ts`), and the canvas
          // as tall as they need: where the springs end, whatever they started from.
          const inPlace = () => {
            const items = [...canvas.querySelectorAll('[data-masonry]:not([data-exiting])')];
            const boxes = items.map((item) => item.getBoundingClientRect());
            const near = (a: number, b: number) => Math.abs(a - b) <= 1;
            const { top, bottom } = canvas.getBoundingClientRect();
            const placed = boxes.every(
              (box) =>
                near(box.top, top) ||
                boxes.some(
                  (above) =>
                    above.left < box.right &&
                    above.right > box.left &&
                    (near(box.top - above.bottom, 12) || near(box.top - above.bottom, 24)),
                ),
            );
            const lowest = Math.max(...boxes.map((box) => box.bottom));
            return placed && near(lowest, bottom) ? `${Math.round(top)}` : null;
          };
          // Twice, as a spring passes its end once before it settles there.
          await frame();
          const first = inPlace();
          await frame();
          return first !== null && first === inPlace();
        }),
      {
        message: `The cards around ${target} never came to rest`,
        intervals: [30],
        // As long as the tap after it would wait (`actionTimeout`).
        timeout: 20_000,
      },
    )
    .toBe(true);
}

/**
 * Taps something that a choice before it may still be unfolding. Until it is in sight, Playwright
 * scrolls the box that unfolds to reach it, which no person can. It then slides along as the box
 * grows, and on a busy machine it can leave the pointer between the press and the release: the
 * browser gives that click to neither place, and the choice is lost.
 */
async function tapUnfolded(target: Locator) {
  await expect
    .poll(
      () =>
        target.evaluate((element) => {
          const box = element.getBoundingClientRect();
          for (let outer = element.parentElement; outer; outer = outer.parentElement) {
            const { overflowY } = getComputedStyle(outer);
            // What is out of sight in there can be scrolled to.
            if (overflowY === 'auto' || overflowY === 'scroll') break;
            if (overflowY === 'visible') continue;
            const { top, bottom } = outer.getBoundingClientRect();
            if (box.top < top - 1 || box.bottom > bottom + 1) return false;
          }
          return true;
        }),
      { message: `${target} stayed cut off by the box around it`, intervals: [30] },
    )
    .toBe(true);
  await target.click();
}

/**
 * Chooses one of a form's pill options, as a tap on its label does. A choice that didn't take
 * fails here. It is never tapped again, which would hide a form that loses one.
 */
export async function choose(scope: Locator, name: string) {
  const radio = scope.page().getByRole('radio', { name, exact: true });
  await tapUnfolded(scope.locator('label').filter({ has: radio }));
  await expect(
    scope.getByRole('radio', { name, exact: true }),
    `"${name}" was tapped, but the form did not take it`,
  ).toBeChecked();
}

/**
 * Picks a date on or before today in a date picker, turning back through the months. As with
 * `choose`, a date that didn't take fails here.
 */
export async function pickDate(scope: Locator, date: string) {
  const day = scope.locator(`[data-date="${date}"]`);
  for (let turns = 0; turns < 24 && !(await day.isVisible()); turns += 1) {
    await tapUnfolded(scope.getByRole('button', { name: 'Previous month' }));
  }
  await tapUnfolded(day);
  await expect(day, `${date} was tapped, but the date picker did not take it`).toHaveAttribute(
    'aria-pressed',
    'true',
  );
}

/**
 * The new tracker form's way on: below its step on a desktop, in the dock on a phone, so it is
 * found on the page rather than in the form.
 */
export const nextStep = (page: Page) =>
  page.getByRole('button', { name: 'Next', exact: true }).click();
export const createTracker = (page: Page) =>
  page.getByRole('button', { name: 'Create tracker', exact: true }).click();

/**
 * Adds a tracker from the dock's New tracker: every so many days after it was done, on a past
 * date or, without one, never. A fresh one is shown on Pulse only once Fresh is opened.
 */
export async function addTracker(page: Page, name: string, days: number, lastDone?: string) {
  await page.getByRole('button', { name: 'New tracker', exact: true }).click();
  const form = page.getByRole('form', { name: 'New tracker' });
  await form.getByLabel('Name', { exact: true }).fill(name);
  await nextStep(page);
  await choose(form, 'Other interval');
  await form.getByLabel('Every', { exact: true }).fill(String(days));
  await choose(form, 'Days');
  await nextStep(page);
  if (lastDone) {
    await choose(form, 'Pick a past date');
    await pickDate(form, lastDone);
  } else {
    await choose(form, 'Unknown / Never');
  }
  await createTracker(page);
  await expect(form).toBeHidden();
  // What was saved is what was chosen, or a test would fail much later on a card in another place.
  await expect
    .poll(() => shownRows(page, 'trackers'), `"${name}" was not saved with the schedule chosen`)
    .toContainEqual(
      expect.objectContaining({
        name,
        scheduleType: 'relative',
        schedule: { every: days, unit: 'day' },
      }),
    );
  const ids = (await shownRows(page, 'trackers')).filter((row) => row.name === name);
  const done = (await shownRows(page, 'completions'))
    .filter((row) => ids.some(({ id }) => id === row.trackerId))
    .map((row) => row.completedOn);
  if (lastDone)
    expect(done, `"${name}" was not saved with the last date chosen`).toContain(lastDone);
  else expect(done, `"${name}" was saved as done, not as never done`).toEqual([]);
}

/** One-tap Bounce on a tracker's card, in Pulse or Trackers. */
export const bounceTracker = (page: Page, name: string) =>
  tracker(page, name)
    .getByRole('button', { name: `Bounce ${name}`, exact: true })
    .click();

/**
 * A tracker's view: in the pane beside the page where the screen splits, over the whole screen on
 * a phone.
 */
export const trackerDetail = (page: Page, name: string) =>
  page
    .getByRole('complementary', { name, exact: true })
    .or(page.getByRole('dialog', { name, exact: true }));

/** A panel the open tracker's dock has grown: Tags, Reminders, Log past date or Edit entry. */
export const dockPanel = (detail: Locator, name: string) =>
  detail.getByRole('region', { name, exact: true });

/** Opens a tracker's detail from its card's name, in Pulse or Trackers. */
export const openTrackerDetail = (page: Page, name: string) =>
  tracker(page, name).getByRole('button', { name, exact: true }).click();

/** The entries of the history in an open tracker's detail, latest first. */
export const historyEntries = (detail: Locator) =>
  detail
    .getByRole('region', { name: 'History' })
    .getByRole('list', { name: 'Entries' })
    .getByRole('listitem');

/** Deletes a tracker from its card's menu in Trackers. */
export async function deleteTrackerFromCard(page: Page, name: string) {
  await tracker(page, name)
    .getByRole('button', { name: `More for ${name}`, exact: true })
    .click();
  await page.getByRole('menuitem', { name: 'Delete', exact: true }).click();
}

/** Restores a deleted tracker from the catalog's Deleted section, opening it first. */
export async function restoreTrackerFromCatalog(page: Page, name: string) {
  const deleted = page.getByRole('button', { name: /^Deleted/ });
  if ((await deleted.getAttribute('aria-expanded')) === 'false') await deleted.click();
  await page.getByRole('button', { name: `Restore ${name}`, exact: true }).click();
}

/**
 * Waits until a collection's rows are in the device's database. A streamed row is shown before
 * it is stored, so going offline right after would test luck.
 */
export async function expectStored(page: Page, collection: Collection, count: number) {
  await expect
    .poll(
      async () => {
        const rows = await page.evaluate(async (id) => {
          const collections = await import(/* @vite-ignore */ '/src/lib/collections.ts');
          const { adapter } = collections[`${id}Collection`].config.persistence;
          if (typeof adapter.scanRows !== 'function') return null;
          return ((await adapter.scanRows(id)) as unknown[]).length;
        }, collection);
        if (rows !== null) return rows;
        const warning = (await page.consoleMessages()).findLast((message) =>
          message.text().startsWith('Local storage is unavailable'),
        );
        throw new Error(
          `${collection} is in memory only. ${warning?.text() ?? 'No database opened.'}`,
        );
      },
      { timeout: APP_LOAD_TIMEOUT },
    )
    .toBe(count);
}

/**
 * Cuts a browser off from the API, not from the app's own files: the development server has no
 * service worker to open the app without them. `scripts/production-offline.mjs` covers that.
 * Returns what connects it again.
 *
 * That keeps the route and lets requests through. Removing it would turn Chromium's request
 * interception off, which strands the requests a loading page has made meanwhile: a page that
 * had just navigated never gets its modules, and stays blank.
 */
export async function disconnect(context: BrowserContext, url: string | RegExp = '**/api/**') {
  let connected = false;
  await context.route(url, (route) =>
    connected ? route.fallback() : route.abort('connectionrefused'),
  );
  return async () => {
    connected = true;
  };
}

/** The writes a browser sends, as `POST Kitchen` with the token it sent them with. */
export function watchWrites(context: BrowserContext) {
  const writes: { what: string; token: string | undefined }[] = [];
  context.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (!path.startsWith('/api/tags')) return;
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
