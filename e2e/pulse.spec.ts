import { expect, type Page, test } from '@playwright/test';
import {
  addDays,
  dateInZone,
  instantInZone,
  weekdayOf,
} from '../packages/shared/src/engine/dates.ts';
import {
  addTracker,
  bounceTracker,
  disconnect,
  SYNC_TIMEOUT,
  shownRows,
  signUp,
  syncStatus,
  tracker,
} from './helpers';

/** The zone of the tests' homes, where midnight is hours away. */
const ZONE = new Date().getUTCHours() < 18 ? 'UTC' : 'Pacific/Fiji';
const today = () => dateInZone(new Date(), ZONE);
const daysAgo = (days: number) => addDays(today(), -days);

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** A date as Pulse writes it in this year. */
const short = (date: string) => `${MONTHS[Number(date.slice(5, 7)) - 1]} ${Number(date.slice(8))}`;
const written = (date: string) =>
  date.slice(0, 4) === today().slice(0, 4) ? short(date) : `${short(date)}, ${date.slice(0, 4)}`;

const section = (page: Page, name: string) =>
  page.getByRole('region', { name: new RegExp(`^${name}`) });
const freshness = (page: Page) => page.getByRole('region', { name: 'Home Freshness' });
const toast = (page: Page, text: string | RegExp) =>
  page.locator('[data-sonner-toast]').filter({ hasText: text });

/** Counts the tones the page strikes, as oscillators made in any of its audio contexts. */
async function countStrikes(page: Page) {
  await page.addInitScript(() => {
    const strikes = window as unknown as { strikes: number };
    strikes.strikes = 0;
    const Base = window.AudioContext;
    if (!Base) return;
    window.AudioContext = class extends Base {
      override createOscillator() {
        strikes.strikes += 1;
        return super.createOscillator();
      }
    };
  });
  const errors: Error[] = [];
  page.on('pageerror', (error) => errors.push(error));
  return {
    strikes: () => page.evaluate(() => (window as unknown as { strikes: number }).strikes),
    errors,
  };
}

async function percent(page: Page) {
  const text = await freshness(page).locator('.sr-only').textContent();
  return Number(text?.replace('%', ''));
}

test('one tap bounces a tracker offline, raises Home Freshness, and Undo restores it', async ({
  page,
  context,
}) => {
  await signUp(page, ZONE);
  await addTracker(page, 'Bed sheets', 14, daysAgo(20));
  await addTracker(page, 'Gutters', 30);
  const needs = section(page, 'Needs Bounce');
  await expect(needs.getByRole('heading', { level: 2 })).toHaveText(/^Needs Bounce\s*2$/);
  // Ranked: a tracker never logged comes last.
  await expect(needs.getByRole('article').first()).toHaveAttribute('aria-label', 'Bed sheets');
  await expect(tracker(page, 'Bed sheets')).toContainText('6d overdue');
  await expect(tracker(page, 'Bed sheets')).toContainText(
    `20d / 14d · Last ${written(daysAgo(20))}`,
  );
  await expect(tracker(page, 'Gutters')).toContainText('Not logged yet');
  await expect(tracker(page, 'Gutters')).toContainText('Every 30 days');
  const before = await percent(page);

  const reconnect = await disconnect(context);
  await bounceTracker(page, 'Bed sheets');
  await expect(toast(page, 'Bounced Bed sheets')).toBeVisible();
  await expect(needs.getByRole('article')).toHaveCount(1);
  await expect(section(page, 'Fresh').getByRole('button')).toHaveText(/Fresh\s*1/);
  await expect.poll(() => percent(page)).toBeGreaterThan(before);

  // Fresh is collapsed until asked for.
  await expect(tracker(page, 'Bed sheets')).toHaveCount(0);
  await section(page, 'Fresh')
    .getByRole('button', { name: /^Fresh/ })
    .click();
  await expect(tracker(page, 'Bed sheets')).toContainText('In 14d');
  await expect(tracker(page, 'Bed sheets')).toContainText('0d / 14d · Last Today');

  await toast(page, 'Bounced Bed sheets').getByRole('button', { name: 'Undo' }).click();
  await expect(needs.getByRole('article').first()).toHaveAttribute('aria-label', 'Bed sheets');
  await expect(tracker(page, 'Bed sheets')).toContainText('6d overdue');
  await expect.poll(() => percent(page)).toBe(before);
  await expect(section(page, 'Fresh')).toHaveCount(0);

  // A note is offered after the tap, never before it.
  await bounceTracker(page, 'Bed sheets');
  await toast(page, 'Bounced Bed sheets').getByRole('button', { name: 'Add note' }).click();
  const sheet = page.getByRole('dialog', { name: 'Add a note' });
  await expect(sheet.getByLabel('Note')).toBeFocused();
  await sheet.getByLabel('Note').fill('New fitted set');
  await sheet.getByRole('button', { name: 'Save note' }).click();
  await expect(sheet).toBeHidden();
  await expect
    .poll(async () => (await shownRows(page, 'completions')).map(({ note }) => note).sort())
    .toEqual(['New fitted set', null]);

  await reconnect();
  await expect(syncStatus(page)).toHaveCount(0, { timeout: SYNC_TIMEOUT });
});

test('a tap before a calendar tracker’s window is logged, and says which date is still due', async ({
  page,
}) => {
  await signUp(page, ZONE);
  const weekday = weekdayOf(daysAgo(1));
  await page.evaluate(
    async ({ weekday, lastDone, previous, yesterday }) => {
      const { createTracker } = await import(/* @vite-ignore */ '/src/lib/trackers.ts');
      const { complete } = await import(/* @vite-ignore */ '/src/lib/completions.ts');
      const id = createTracker(
        {
          name: 'Recycling',
          scheduleType: 'fixed_calendar',
          schedule: {
            frequency: 'weekly',
            interval: 1,
            anchor: '2026-01-04',
            startsOn: '2026-01-04',
            earlyDays: null,
            lateDays: null,
            weekdays: [weekday],
          },
        },
        lastDone,
      );
      // Done on its last two dates, so the next one's window opens halfway to it.
      complete(id, { on: previous });
      complete(id, { on: yesterday });
    },
    { weekday, lastDone: daysAgo(9), previous: daysAgo(8), yesterday: daysAgo(1) },
  );
  await section(page, 'Fresh')
    .getByRole('button', { name: /^Fresh/ })
    .click();
  const card = tracker(page, 'Recycling');
  await expect(card).toContainText('In 6d');
  const names = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  await expect(card).toContainText(`Every ${names[weekday]} · Due ${written(addDays(today(), 6))}`);

  await bounceTracker(page, 'Recycling');
  await expect(
    toast(page, `Logged Recycling. ${written(addDays(today(), 6))} is still due.`),
  ).toBeVisible();
  // It stays where it was, as it was.
  await expect(card).toContainText('In 6d');
  await expect(section(page, 'Fresh').getByRole('article')).toHaveCount(1);
});

test('a Bounce and its Undo are heard on this device, never a completion that syncs in', async ({
  page,
}) => {
  const { strikes, errors } = await countStrikes(page);
  const account = await signUp(page, ZONE);
  await addTracker(page, 'Bed sheets', 14, daysAgo(20));
  await addTracker(page, 'Gutters', 30, daysAgo(40));
  expect(await strikes()).toBe(0);

  await bounceTracker(page, 'Bed sheets');
  await expect(toast(page, 'Bounced Bed sheets')).toBeVisible();
  // Two notes, each with its overtone.
  await expect.poll(strikes).toBe(4);
  await toast(page, 'Bounced Bed sheets').getByRole('button', { name: 'Undo' }).click();
  await expect(section(page, 'Needs Bounce').getByRole('article')).toHaveCount(2);
  // Two more, falling, without overtones.
  await expect.poll(strikes).toBe(6);

  // Another device bounces Gutters: it leaves the queue here without a sound.
  const gutters = (await shownRows(page, 'trackers')).find(({ name }) => name === 'Gutters');
  const response = await page.request.post(`/api/trackers/${gutters?.id}/completions`, {
    headers: account.headers,
    data: {
      id: crypto.randomUUID(),
      completedAt: new Date().toISOString(),
      timeKnown: true,
      completedOn: today(),
      zone: ZONE,
      initial: false,
      note: null,
    },
  });
  expect(response.status()).toBe(201);
  await expect(section(page, 'Needs Bounce').getByRole('article')).toHaveCount(1, {
    timeout: SYNC_TIMEOUT,
  });
  // Nor does the app opening with completions in it.
  await page.reload();
  await expect(tracker(page, 'Bed sheets')).toContainText('6d overdue');
  expect(await strikes()).toBe(0);

  // With Sound off, a Bounce is quiet, and still bounces.
  await page.goto('/settings/appearance');
  await page.getByRole('switch', { name: 'Sound' }).click();
  await expect(page.getByRole('switch', { name: 'Sound' })).not.toBeChecked();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await bounceTracker(page, 'Bed sheets');
  await expect(toast(page, 'Bounced Bed sheets')).toBeVisible();
  await expect(section(page, 'Needs Bounce')).toContainText('Nothing needs a bounce right now.');
  expect(await strikes()).toBe(0);
  expect(errors).toEqual([]);
});

test('Pulse moves on at the home’s midnight, with the page left open', async ({ page }) => {
  await page.clock.install();
  await signUp(page, ZONE);
  await addTracker(page, 'Bins', 2, daysAgo(1));
  await expect(section(page, 'Needs Bounce')).toContainText('Nothing needs a bounce right now.');
  await expect(section(page, 'Fresh').getByRole('button')).toHaveText(/Fresh\s*1/);

  const midnight = instantInZone(addDays(today(), 1), '00:00', ZONE).getTime();
  await page.clock.fastForward(midnight - Date.now() + 1000);
  await expect(tracker(page, 'Bins')).toContainText('Due today');
  await expect(section(page, 'Needs Bounce').getByRole('article')).toHaveCount(1);
});

test('Pulse reads well with Home Freshness % turned off in Settings', async ({ page }) => {
  await signUp(page, ZONE);
  await addTracker(page, 'Bed sheets', 14, daysAgo(20));
  await expect(freshness(page)).toBeVisible();
  await page.goto('/settings/appearance');
  await page.getByRole('switch', { name: 'Show Home Freshness %' }).click();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(tracker(page, 'Bed sheets')).toContainText('6d overdue');
  await expect(freshness(page)).toHaveCount(0);
});
