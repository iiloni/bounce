import { expect, type Locator, type Page, test } from '@playwright/test';
import { addDays, dateInZone } from '../packages/shared/src/engine/dates.ts';
import {
  addTracker,
  bounceTracker,
  choose,
  createTracker,
  dockPanel,
  expectAgreement,
  historyEntries,
  nextStep,
  openTrackerDetail,
  openTrackers,
  pickDate,
  serverRows,
  signUp,
  type TestAccount,
  tracker,
  trackerDetail,
} from './helpers';

/** The zone of the tests' homes, where midnight is hours away. */
const ZONE = new Date().getUTCHours() < 18 ? 'UTC' : 'Pacific/Fiji';
const daysAgo = (days: number) => addDays(dateInZone(new Date(), ZONE), -days);

const toast = (page: Page, text: string | RegExp) =>
  page.locator('[data-sonner-toast]').filter({ hasText: text });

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

/** Adds a tracker with no schedule from the dock's New tracker, last done on a past date. */
async function addUnscheduled(page: Page, name: string, lastDone: string) {
  await page.getByRole('button', { name: 'New tracker', exact: true }).click();
  const form = page.getByRole('form', { name: 'New tracker' });
  await form.getByLabel('Name', { exact: true }).fill(name);
  await nextStep(page);
  await choose(form, 'No schedule');
  await expect(form).toContainText('Just log when it’s done, with no due date.');
  await expect(form.getByRole('radio', { name: 'Every week' })).toHaveCount(0);
  const preview = form.getByRole('region', { name: 'Preview' });
  await expect(preview.locator('[data-meter]')).toHaveCount(0);
  await nextStep(page);
  await expect(form.getByRole('button', { name: /^Timing & Severity/ })).toHaveCount(0);
  await choose(form, 'Unknown / Never');
  await expect(form).toContainText('It starts with nothing logged.');
  await choose(form, 'Pick a past date');
  await pickDate(form, lastDone);
  await expect(preview).toContainText('5d ago');
  await createTracker(page);
  await expect(form).toBeHidden();
}

test('a tracker with no schedule is made, logged and kept off Pulse', async ({
  page,
  isMobile,
}) => {
  const account = await signUp(page, ZONE);
  await addTracker(page, 'Bed sheets', 14, daysAgo(20));
  await addUnscheduled(page, 'Dish sponge', daysAgo(5));
  await expectAgreement(page, account, ['trackers', 'completions']);
  expect(
    (await serverRows(page.request, account, 'trackers')).find(
      ({ name }) => name === 'Dish sponge',
    ),
  ).toMatchObject({ scheduleType: 'none', schedule: {} });

  // Pulse is the radar of what comes due: it has the sheets and not the sponge.
  await expect(tracker(page, 'Bed sheets')).toBeVisible();
  await expect(tracker(page, 'Dish sponge')).toHaveCount(0);

  // The catalog shows it by when it was done, with no meter, in a group of its own.
  await openTrackers(page);
  const card = tracker(page, 'Dish sponge');
  await expect(card).toContainText('5d ago');
  await expect(card).toContainText(/No schedule · Last /);
  await expect(card.locator('[data-meter]')).toHaveCount(0);
  await expect(tracker(page, 'Bed sheets').locator('[data-meter]')).toHaveCount(1);
  await groupBySchedule(page, isMobile);
  await expect
    .poll(() => groups(page))
    .toEqual([
      ['Bounce timer1', ['Bed sheets']],
      ['No schedule1', ['Dish sponge']],
    ]);

  // One tap logs it as any tracker, and Undo takes it back.
  await bounceTracker(page, 'Dish sponge');
  const bounced = toast(page, 'Bounced Dish sponge');
  await expect(bounced).toBeVisible();
  await expect(card).toContainText('Done today');
  await bounced.getByRole('button', { name: 'Undo' }).click();
  await expect(card).toContainText('5d ago');

  // Its detail: no meter, due date or timing; its history; and only a one-off reminder.
  await openTrackerDetail(page, 'Dish sponge');
  const detail = trackerDetail(page, 'Dish sponge');
  await expect(detail.getByText('5d ago', { exact: true })).toBeVisible();
  await expect(detail.locator('[data-meter]')).toHaveCount(0);
  const details = detail.getByRole('region', { name: 'Details' });
  await expect(details).toContainText('No schedule');
  await expect(details.getByRole('button', { name: 'Edit timing & severity' })).toHaveCount(0);
  await expect(historyEntries(detail)).toHaveCount(1);
  await detail.getByRole('button', { name: 'Add reminder' }).click();
  const sheet = dockPanel(detail, 'Reminders');
  await expect(sheet.getByRole('radio', { name: 'Before it’s due' })).toHaveCount(0);
  await choose(sheet, 'Tomorrow');
  await expect(sheet.getByRole('status')).toHaveText(/^Rings Tomorrow /);
  await sheet.getByRole('button', { name: 'Set reminder' }).click();
  await expect(
    detail
      .getByRole('region', { name: 'Tracker reminders' })
      .getByRole('button', { name: /^Reminder: Tomorrow .+\. Just once$/ }),
  ).toBeVisible();
  await expectAgreement(page, account, ['reminders']);
  expect(await serverRows(page.request, account, 'reminders')).toMatchObject([{ kind: 'once' }]);

  // Given a schedule from its details, done five days ago and due every three, it needs a Bounce.
  await details.getByRole('button', { name: 'Edit schedule' }).click();
  const schedule = dockPanel(detail, 'Schedule');
  await choose(schedule, 'Bounce timer');
  await choose(schedule, 'Every 3 days');
  await schedule.getByRole('button', { name: 'Save' }).click();
  await expect(detail.locator('[data-meter]')).toHaveCount(1);
  await expect(details.getByRole('button', { name: 'Edit timing & severity' })).toBeVisible();
  await detail.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(detail).toBeHidden();
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Pulse', exact: true })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'Pulse' })).toBeVisible();
  await expect(
    page
      .getByRole('region', { name: /^Needs Bounce/ })
      .getByRole('article', { name: 'Dish sponge' }),
  ).toBeVisible();
});

/** Adds a tracker through the API, done on each date. */
async function seedTracker(
  page: Page,
  account: TestAccount,
  name: string,
  schedule: object,
  dates: { on: string; dueOn?: string }[],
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
    primaryTagId: null,
    ...schedule,
    leadDays: null,
    escalation: 'standard',
    priority: 'normal',
    durationMinutes: null,
    energy: null,
  });
  for (const { on } of dates) {
    await post(`trackers/${id}/completions`, {
      id: crypto.randomUUID(),
      completedAt: `${on}T12:00:00.000Z`,
      timeKnown: true,
      completedOn: on,
      zone: 'UTC',
      initial: false,
      note: null,
    });
  }
}

test('Insights leaves a tracker with no schedule out of Drift and counts it in rhythm and History', async ({
  page,
}) => {
  const account = await signUp(page, ZONE);
  const relative = { scheduleType: 'relative', schedule: { every: 7, unit: 'day' } };
  await seedTracker(page, account, 'Bed sheets', relative, [
    { on: daysAgo(20) },
    { on: daysAgo(10) },
  ]);
  await seedTracker(page, account, 'Dish sponge', { scheduleType: 'none', schedule: {} }, [
    { on: daysAgo(12) },
    { on: daysAgo(3) },
  ]);
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Insights', exact: true })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'Insights' })).toBeVisible();
  const drift = page.getByRole('region', { name: 'Drift' }).locator('[data-drift]');
  await expect(drift).toHaveCount(1);
  await expect(drift).toContainText('Bed sheets');
  const weekdays = page
    .getByRole('table', { name: 'Completions by day of week' })
    .locator('tbody td');
  await expect
    .poll(async () =>
      (await weekdays.allTextContents()).reduce((sum, count) => sum + Number(count), 0),
    )
    .toBe(4);
  const history = page.getByRole('region', { name: 'History' });
  await expect
    .poll(() =>
      history
        .locator('[data-entry]')
        .evaluateAll((entries) => entries.map((entry) => entry.getAttribute('data-entry'))),
    )
    .toEqual(['Dish sponge', 'Bed sheets', 'Dish sponge', 'Bed sheets']);
});
