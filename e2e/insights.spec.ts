import { expect, type Page, test } from '@playwright/test';
import { addDays, dateInZone, weekdayOf } from '../packages/shared/src/engine/dates.ts';
import {
  addTracker,
  bounceTracker,
  disconnect,
  expectStored,
  signUp,
  type TestAccount,
  tracker,
} from './helpers';

/** The zone of the tests' homes, where midnight is hours away. */
const ZONE = new Date().getUTCHours() < 18 ? 'UTC' : 'Pacific/Fiji';
const daysAgo = (days: number) => addDays(dateInZone(new Date(), ZONE), -days);

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

async function openInsights(page: Page) {
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Insights', exact: true })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'Insights' })).toBeVisible();
}

/** A tracker's detail: beside the page where the screen splits, in a sheet on a phone. */
const detail = (page: Page, name: string, isMobile: boolean) =>
  isMobile
    ? page.getByRole('dialog', { name, exact: true })
    : page.getByRole('complementary', { name, exact: true });

const driftRows = (page: Page) =>
  page.getByRole('region', { name: 'Drift' }).locator('[data-drift]');

/** The counts a chart's table gives, by the name of each row. */
async function chartCounts(page: Page, table: string) {
  const rows = page.getByRole('table', { name: table }).locator('tbody tr');
  const counts = new Map<string, number>();
  for (const row of await rows.all()) {
    counts.set(
      (await row.locator('th').textContent()) ?? '',
      Number(await row.locator('td').textContent()),
    );
  }
  return counts;
}

/** Adds a tag through the API, top-level unless given a parent. */
async function seedTag(page: Page, account: TestAccount, name: string, parentId: string | null) {
  const id = crypto.randomUUID();
  const response = await page.request.post('/api/tags', {
    headers: account.headers,
    data: { id, name, parentId, icon: null, color: null, position: null },
  });
  expect(response.status(), await response.text()).toBe(201);
  return id;
}

const history = (page: Page) => page.getByRole('region', { name: 'History' });

/** The trackers of History's entries as the log shows them, newest first. */
const historyEntries = (page: Page) =>
  history(page)
    .locator('[data-entry]')
    .evaluateAll((entries) => entries.map((entry) => entry.getAttribute('data-entry')));

/** Picks an option of one of History's filters. */
async function filterHistory(page: Page, filter: 'Tag' | 'Tracker', option: string) {
  await history(page)
    .getByRole('group', { name: 'Filters' })
    .getByRole('button', { name: new RegExp(`^${filter}`) })
    .click();
  await page
    .getByRole('dialog', { name: `Filter by ${filter.toLowerCase()}` })
    .getByRole('button', { name: option, exact: true })
    .click();
}

/** Adds a tracker every `every` days through the API, done as each entry says. */
async function seedTracker(
  page: Page,
  account: TestAccount,
  name: string,
  every: number,
  entries: { on: string; at?: string; initial?: boolean; note?: string }[],
  { primaryTagId = null, tagIds = [] }: { primaryTagId?: string | null; tagIds?: string[] } = {},
) {
  const id = crypto.randomUUID();
  const post = async (path: string, data: object) => {
    const response = await page.request.post(`/api/${path}`, { headers: account.headers, data });
    expect(response.status(), await response.text()).toBe(201);
  };
  await post('trackers', {
    id,
    name,
    notes: [],
    primaryTagId,
    scheduleType: 'relative',
    schedule: { every, unit: 'day' },
    leadDays: null,
    escalation: 'standard',
    priority: 'normal',
    durationMinutes: null,
    energy: null,
  });
  for (const tagId of tagIds) await post(`trackers/${id}/tags`, { tagId });
  for (const { on, at, initial = false, note = null } of entries) {
    await post(`trackers/${id}/completions`, {
      id: crypto.randomUUID(),
      completedAt: at ?? `${on}T12:00:00.000Z`,
      timeKnown: at !== undefined,
      completedOn: on,
      zone: 'UTC',
      initial,
      note,
    });
  }
  return id;
}

test('Insights is calm and empty until a tracker has been done', async ({ page }) => {
  await signUp(page, ZONE);
  await addTracker(page, 'Bed sheets', 14, daysAgo(3));
  await openInsights(page);
  await expect(page.getByRole('heading', { name: 'Nothing to describe yet' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Drift' })).toHaveCount(0);
});

test('Drift ranks trackers by average lateness and Completion Rhythm counts the days done', async ({
  page,
  isMobile,
}) => {
  const account = await signUp(page, 'UTC');
  await seedTracker(page, account, 'Bed sheets', 14, [
    { on: '2026-10-01', initial: true },
    // Due on 10-15: three days after, then the same day again, which counts once.
    { on: '2026-10-18', at: '2026-10-18T18:30:00.000Z' },
    { on: '2026-10-18', at: '2026-10-18T20:10:00.000Z' },
    // Due on 11-01: a day before, logged with only a date.
    { on: '2026-10-31' },
  ]);
  await seedTracker(page, account, 'Air filter', 7, [
    { on: '2026-10-01', initial: true },
    // Due on 10-08: five days before.
    { on: '2026-10-03', at: '2026-10-03T09:15:00.000Z' },
  ]);
  const gutters = await seedTracker(page, account, 'Gutters', 7, [
    { on: '2026-10-01', initial: true },
    { on: '2026-10-30', at: '2026-10-30T07:00:00.000Z' },
  ]);
  const deleted = await page.request.patch(`/api/trackers/${gutters}`, {
    headers: account.headers,
    data: { deleted: true },
  });
  expect(deleted.ok()).toBeTruthy();
  await expectStored(page, 'completions', 8);

  await openInsights(page);
  // Deleted trackers are left out.
  await expect(driftRows(page)).toHaveText([
    /^Bed sheets1d after due2 completions$/,
    /^Air filter5d before due1 completion$/,
  ]);

  const byDay = await chartCounts(page, 'Completions by day of week');
  const expected = new Map(WEEKDAYS.map((day) => [day, 0]));
  for (const on of ['2026-10-18', '2026-10-31', '2026-10-03']) {
    const day = WEEKDAYS[weekdayOf(on)]!;
    expected.set(day, expected.get(day)! + 1);
  }
  expect(byDay).toEqual(expected);
  await expect(
    page.getByRole('img', { name: 'Completions by day of week: 3 in all' }),
  ).toBeVisible();

  const byHour = await chartCounts(page, 'Completions by time of day');
  expect([...byHour].filter(([, count]) => count > 0)).toEqual([
    ['9 AM to 10 AM', 1],
    ['6 PM to 7 PM', 1],
  ]);
  const hours = page.getByRole('region', { name: 'By time of day' });
  await expect(hours).toContainText('1 entry logged without a time of day is left out.');

  await driftRows(page).filter({ hasText: 'Air filter' }).click();
  await expect(detail(page, 'Air filter', isMobile)).toBeVisible();
});

test('History logs every entry across trackers, by tag subtree, tracker and day', async ({
  page,
  isMobile,
}) => {
  const account = await signUp(page, 'UTC');
  const home = await seedTag(page, account, 'Home', null);
  const kitchen = await seedTag(page, account, 'Kitchen', home);
  const garden = await seedTag(page, account, 'Garden', null);
  await seedTracker(
    page,
    account,
    'Bed sheets',
    14,
    [{ on: '2026-10-18', at: '2026-10-18T18:30:00.000Z', note: 'Flannel ones' }],
    { primaryTagId: home },
  );
  // Under Garden first, and under Home through Kitchen, a secondary tag in its subtree.
  await seedTracker(
    page,
    account,
    'Fridge coils',
    180,
    [{ on: '2026-10-18', at: '2026-10-18T09:15:00.000Z' }],
    { primaryTagId: garden, tagIds: [kitchen] },
  );
  await seedTracker(page, account, 'Lawn', 7, [{ on: '2026-10-11' }, { on: '2026-10-25' }], {
    primaryTagId: garden,
  });
  const gutters = await seedTracker(page, account, 'Gutters', 90, [{ on: '2026-10-20' }], {
    primaryTagId: home,
  });
  const deleted = await page.request.patch(`/api/trackers/${gutters}`, {
    headers: account.headers,
    data: { deleted: true },
  });
  expect(deleted.ok()).toBeTruthy();
  await expectStored(page, 'completions', 5);
  await expectStored(page, 'trackerTags', 1);

  await openInsights(page);
  // Newest first, and deleted trackers are left out.
  await expect
    .poll(() => historyEntries(page))
    .toEqual(['Lawn', 'Bed sheets', 'Fridge coils', 'Lawn']);
  await expect(history(page).getByText('4 entries', { exact: true })).toBeVisible();
  await expect(history(page).getByRole('button', { name: /^Bed sheets/ })).toContainText(
    'Flannel ones',
  );
  // The calendar opens on the month of the newest entry.
  const calendar = history(page).getByRole('region', { name: 'Calendar' });
  await expect(calendar).toContainText('October 2026');

  await filterHistory(page, 'Tag', 'Home');
  await expect.poll(() => historyEntries(page)).toEqual(['Bed sheets', 'Fridge coils']);
  await filterHistory(page, 'Tracker', 'Fridge coils');
  await expect.poll(() => historyEntries(page)).toEqual(['Fridge coils']);
  await history(page).getByRole('button', { name: 'Clear filters' }).click();
  await expect.poll(() => historyEntries(page)).toHaveLength(4);

  const day = calendar.locator('[data-date="2026-10-18"]');
  await day.click();
  await expect(day).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => historyEntries(page)).toEqual(['Bed sheets', 'Fridge coils']);
  await expect(history(page)).toContainText('2 entries on Sunday, October 18, 2026');

  await history(page)
    .getByRole('button', { name: /^Fridge coils/ })
    .click();
  await expect(detail(page, 'Fridge coils', isMobile)).toBeVisible();
});

test('Insights are worked out on the device, offline', async ({ page, context }) => {
  await signUp(page, ZONE);
  await addTracker(page, 'Bed sheets', 14, daysAgo(20));
  await expectStored(page, 'completions', 1);

  const reconnect = await disconnect(context);
  await expect(tracker(page, 'Bed sheets')).toContainText('6d overdue');
  await bounceTracker(page, 'Bed sheets');
  await openInsights(page);
  await expect(driftRows(page)).toHaveText([/^Bed sheets6d after due1 completion$/]);
  await expect(
    page.getByRole('img', { name: 'Completions by time of day: 1 in all' }),
  ).toBeVisible();
  // History has the Bounce, and the Last Done entered with the tracker.
  await expect.poll(() => historyEntries(page)).toEqual(['Bed sheets', 'Bed sheets']);
  await reconnect();
});
