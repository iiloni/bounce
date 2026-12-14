import { expect, type Locator, type Page, test } from '@playwright/test';
import { addDays, dateInZone } from '../packages/shared/src/engine/dates.ts';
import {
  APP_LOAD_TIMEOUT,
  bounceTracker,
  choose,
  createTracker,
  disconnect,
  dockPanel,
  expectAgreement,
  expectStored,
  historyEntries,
  nextStep,
  openTrackerDetail,
  openTrackers,
  pickDate,
  SYNC_TIMEOUT,
  serverRows,
  signUp,
  syncStatus,
  type TestAccount,
  tracker,
  trackerDetail,
} from './helpers';

/** The zone of the tests' homes, where midnight is hours away. */
const ZONE = new Date().getUTCHours() < 18 ? 'UTC' : 'Pacific/Fiji';
const daysAgo = (days: number) => addDays(dateInZone(new Date(), ZONE), -days);

const toast = (page: Page, text: string | RegExp) =>
  page.locator('[data-sonner-toast]').filter({ hasText: text });

const section = (page: Page, name: string) =>
  page.getByRole('region', { name: new RegExp(`^${name}`) });

/** The catalog's groups as the page shows them: each heading, with its count, and its cards. */
const groups = (page: Page) =>
  page.locator('[data-catalog-canvas]').evaluateAll((canvases) => {
    const shown: [string, (string | null)[]][] = [];
    for (const item of canvases[0]?.querySelectorAll('[data-masonry]:not([data-exiting])') ?? []) {
      if (item.getAttribute('data-masonry') === 'heading') {
        shown.push([item.querySelector('h2')?.textContent ?? '', []]);
      } else {
        shown.at(-1)?.[1].push(item.querySelector('article')?.getAttribute('aria-label') ?? null);
      }
    }
    return shown;
  });

/** Groups the catalog by schedule type, from the desktop's panel or a phone's card. */
async function groupBySchedule(page: Page, isMobile: boolean) {
  let scope: Locator;
  if (isMobile) {
    await page.getByRole('button', { name: /^Group and filter/ }).click();
    scope = page.getByRole('region', { name: 'Group and filter' });
    await scope.getByRole('tab', { name: 'Group' }).click();
  } else {
    await page.getByRole('button', { name: /^Search and filter/ }).click();
    scope = page.locator('#filter-panel');
  }
  await scope.getByRole('button', { name: 'Schedule', exact: true }).click();
  // A phone's card stays up over the catalog until its button puts it away.
  if (isMobile) await page.getByRole('button', { name: /^Group and filter/ }).click();
}

/** +1 on a usage tracker's card. Every tap is a use, however quick. */
async function useTracker(page: Page, name: string) {
  await tracker(page, name)
    .getByRole('button', { name: `Log a use of ${name}`, exact: true })
    .click();
}

/** The kinds of a tracker's completions on the server, sorted. */
const kinds = async (page: Page, account: TestAccount) =>
  (await serverRows(page.request, account, 'completions')).map(({ kind }) => kind).sort();

/** Adds a usage counter from the dock's New tracker, last bounced on a past date. */
async function addUsage(page: Page, name: string, every: number, lastBounced: string) {
  await page.getByRole('button', { name: 'New tracker', exact: true }).click();
  const form = page.getByRole('form', { name: 'New tracker' });
  await form.getByLabel('Name', { exact: true }).fill(name);
  await nextStep(page);
  await choose(form, 'Usage counter');
  await expect(form).toContainText('Counts each use, and is due again after so many.');
  await expect(form.getByRole('radio', { name: 'Every week' })).toHaveCount(0);
  await choose(form, `Every ${every} uses`);
  await nextStep(page);
  await expect(form).toContainText('When did you last bounce it?');
  await choose(form, 'Pick a past date');
  await pickDate(form, lastBounced);
  await createTracker(page);
  await expect(form).toBeHidden();
}

test('a usage counter is counted with +1, comes due on Pulse by its count and starts again on a Bounce', async ({
  page,
  isMobile,
}) => {
  const account = await signUp(page, ZONE);
  await addUsage(page, 'Razor blade', 5, daysAgo(3));
  await expectAgreement(page, account, ['trackers', 'completions']);
  expect(await serverRows(page.request, account, 'trackers')).toMatchObject([
    { name: 'Razor blade', scheduleType: 'usage', schedule: { every: 5 } },
  ]);
  expect(await kinds(page, account)).toEqual(['complete']);

  // The catalog counts down its uses, in a group of its own.
  await openTrackers(page);
  const card = tracker(page, 'Razor blade');
  await expect(card).toContainText('5 uses left');
  await expect(card.locator('[data-meter]')).toHaveCount(1);
  await groupBySchedule(page, isMobile);
  await expect.poll(() => groups(page)).toEqual([['Usage counter1', ['Razor blade']]]);

  // +1 counts a use, says so, and Undo takes it back.
  await useTracker(page, 'Razor blade');
  const logged = toast(page, 'Logged a use of Razor blade: 1 of 5');
  await expect(logged).toBeVisible();
  await expect(card).toContainText('4 uses left');
  await logged.getByRole('button', { name: 'Undo' }).click();
  await expect(card).toContainText('5 uses left');
  // Gone before the next use, whose toast says 1 of 5 again.
  await expect(logged).toHaveCount(0);
  await expectAgreement(page, account, ['completions']);
  expect(await kinds(page, account)).toEqual(['complete']);

  for (let use = 1; use <= 4; use += 1) {
    await useTracker(page, 'Razor blade');
    await expect(toast(page, `Logged a use of Razor blade: ${use} of 5`)).toBeVisible();
  }
  await expect(card).toContainText('1 use left');

  // On Pulse it is Coming Up a use before it is due, and needs a Bounce at its count.
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Pulse', exact: true })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'Pulse' })).toBeVisible();
  await expect(
    section(page, 'Coming Up').getByRole('article', { name: 'Razor blade' }),
  ).toContainText('1 use left');
  await useTracker(page, 'Razor blade');
  const due = section(page, 'Needs Bounce').getByRole('article', { name: 'Razor blade' });
  await expect(due).toContainText('Due now');
  await expect(due).toContainText('5 / 5 uses');
  // Two quick taps are two uses: the card holds its place for the second.
  await useTracker(page, 'Razor blade');
  await useTracker(page, 'Razor blade');
  await expect(due).toContainText('2 uses over');
  await expectAgreement(page, account, ['completions']);
  expect(await kinds(page, account)).toEqual([
    'complete',
    'use',
    'use',
    'use',
    'use',
    'use',
    'use',
    'use',
  ]);

  // Bounce replaces it: the count starts again, and it leaves Needs Bounce.
  await bounceTracker(page, 'Razor blade');
  await expect(toast(page, 'Bounced Razor blade')).toBeVisible();
  await expect(
    section(page, 'Needs Bounce').getByRole('article', { name: 'Razor blade' }),
  ).toHaveCount(0);

  // Its detail has the count, the uses and the Bounces in its history, and its own +1.
  await openTrackers(page);
  await expect(card).toContainText('5 uses left');
  await openTrackerDetail(page, 'Razor blade');
  const detail = trackerDetail(page, 'Razor blade');
  const details = detail.getByRole('region', { name: 'Details' });
  await expect(details).toContainText('Every 5 uses');
  await expect(details).toContainText('0 of 5 since its last Bounce');
  const entries = historyEntries(detail);
  await expect(entries).toHaveCount(9);
  await expect(entries.filter({ has: page.getByText('Use', { exact: true }) })).toHaveCount(7);
  await expect(entries.filter({ hasText: 'Bounced, the count started again' })).toHaveCount(1);
  // Its own +1 counts every tap, however quick.
  const logUse = detail.getByRole('button', { name: 'Log a use', exact: true });
  await logUse.click();
  await logUse.click();
  await expect(details).toContainText('2 of 5 since its last Bounce');
  // A page of ten, and the rest behind Show all.
  await expect(detail.getByRole('button', { name: 'Show all 11' })).toBeVisible();

  // A past date can be a use or a Bounce. A use from before the last Bounce was the old blade's.
  await detail.getByRole('button', { name: 'Log past date' }).click();
  const panel = dockPanel(detail, 'Log past date');
  await expect(panel.getByRole('radio', { name: 'Used once' })).toBeChecked();
  await pickDate(panel, daysAgo(1));
  await panel.getByRole('button', { name: 'Log it' }).click();
  await expect(panel).toBeHidden();
  await expect(detail.getByRole('button', { name: 'Show all 12' })).toBeVisible();
  await expect(details).toContainText('2 of 5 since its last Bounce');
  await expectAgreement(page, account, ['completions']);
  expect((await kinds(page, account)).filter((kind) => kind === 'use')).toHaveLength(10);

  // Its due reminders wait: it is only offered a reminder just once.
  await detail.getByRole('button', { name: 'Add reminder' }).click();
  const reminders = dockPanel(detail, 'Reminders');
  await expect(reminders.getByRole('radio', { name: 'Before it’s due' })).toHaveCount(0);
});

test('uses counted offline are kept over a reload and arrive as they were shown', async ({
  page,
  context,
}) => {
  const account = await signUp(page, ZONE);
  await addUsage(page, 'Water filter', 10, daysAgo(4));
  await openTrackers(page);
  await expectAgreement(page, account, ['trackers', 'completions']);
  await expectStored(page, 'trackers', 1);
  await expectStored(page, 'completions', 1);
  const reconnect = await disconnect(context);

  const card = tracker(page, 'Water filter');
  await useTracker(page, 'Water filter');
  await useTracker(page, 'Water filter');
  await useTracker(page, 'Water filter');
  await expect(card).toContainText('7 uses left');
  await expect(toast(page, 'Logged a use of Water filter: 3 of 10')).toBeVisible();
  await expect(syncStatus(page)).toHaveText('Offline · 3 unsaved');

  await page.reload();
  await expect(tracker(page, 'Water filter')).toContainText('7 uses left', {
    timeout: APP_LOAD_TIMEOUT,
  });

  await reconnect();
  await expect(syncStatus(page)).toHaveCount(0, { timeout: SYNC_TIMEOUT });
  await expectAgreement(page, account, ['trackers', 'completions']);
  expect(await kinds(page, account)).toEqual(['complete', 'use', 'use', 'use']);
  const uses = (await serverRows(page.request, account, 'completions')).filter(
    ({ kind }) => kind === 'use',
  );
  expect(uses.every(({ dueOn, initial }) => dueOn === null && initial === false)).toBe(true);
  await expect(card).toContainText('7 uses left');
});

test('a tracker switches between days and a count, keeping its entries, and its due reminder waits meanwhile', async ({
  page,
}) => {
  const account = await signUp(page, ZONE);
  const id = crypto.randomUUID();
  const post = async (path: string, data: object) => {
    const response = await page.request.post(`/api/${path}`, { headers: account.headers, data });
    return response;
  };
  const created = await post('trackers', {
    id,
    name: 'Dish sponge',
    notes: [],
    primaryTagId: null,
    scheduleType: 'relative',
    schedule: { every: 14, unit: 'day' },
    leadDays: null,
    escalation: 'standard',
    priority: 'normal',
    durationMinutes: null,
    energy: null,
  });
  expect(created.status(), await created.text()).toBe(201);
  const completion = (on: string, extra: object = {}) => ({
    id: crypto.randomUUID(),
    completedAt: `${on}T12:00:00.000Z`,
    timeKnown: true,
    completedOn: on,
    zone: 'UTC',
    initial: false,
    note: null,
    ...extra,
  });
  const done = await post(`trackers/${id}/completions`, completion(daysAgo(5)));
  expect(done.status(), await done.text()).toBe(201);
  // A use is never the tracker's first Last done.
  const refused = await post(
    `trackers/${id}/completions`,
    completion(daysAgo(4), { kind: 'use', initial: true }),
  );
  expect(refused.status()).toBe(400);

  await openTrackers(page);
  await openTrackerDetail(page, 'Dish sponge');
  const detail = trackerDetail(page, 'Dish sponge');
  const details = detail.getByRole('region', { name: 'Details' });
  const listed = detail.getByRole('region', { name: 'Tracker reminders' });
  await detail.getByRole('button', { name: 'Add reminder' }).click();
  const sheet = dockPanel(detail, 'Reminders');
  await choose(sheet, 'Day before');
  await sheet.getByRole('button', { name: 'Set reminder' }).click();
  await expect(sheet).toBeHidden();
  await expect(listed.getByRole('button', { name: /^Reminder: 1 day before, / })).toBeVisible();

  // Counted in uses from its last Bounce, its due reminder pauses.
  await details.getByRole('button', { name: 'Edit schedule' }).click();
  const schedule = dockPanel(detail, 'Schedule');
  await choose(schedule, 'Usage counter');
  await choose(schedule, 'Every 3 uses');
  await schedule.getByRole('button', { name: 'Save' }).click();
  await expect(details).toContainText('Every 3 uses');
  await expect(details).toContainText('0 of 3 since its last Bounce');
  await expect(
    listed.getByRole('button', { name: /^Paused reminder: .+\. Paused while it counts uses$/ }),
  ).toBeVisible();
  await detail.getByRole('button', { name: 'Log a use', exact: true }).click();
  await expect(details).toContainText('1 of 3 since its last Bounce');
  await expect(historyEntries(detail)).toHaveCount(2);
  await expectAgreement(page, account, ['trackers', 'completions']);
  expect(
    (await serverRows(page.request, account, 'trackers')).find((row) => row.id === id),
  ).toMatchObject({ scheduleType: 'usage', schedule: { every: 3 } });

  // Back on days, the use stays in its history but counts for nothing, and the reminder rings again.
  await details.getByRole('button', { name: 'Edit schedule' }).click();
  await choose(schedule, 'Bounce timer');
  await choose(schedule, 'Every 2 weeks');
  await schedule.getByRole('button', { name: 'Save' }).click();
  await expect(details).not.toContainText('since its last Bounce');
  await expect(detail.getByText('In 9d', { exact: true })).toBeVisible();
  await expect(historyEntries(detail)).toHaveCount(2);
  await expect(listed.getByRole('button', { name: /^Reminder: 1 day before, / })).toBeVisible();
  await expectAgreement(page, account, ['trackers', 'completions']);
  expect(await kinds(page, account)).toEqual(['complete', 'use']);
});
