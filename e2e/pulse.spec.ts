import { COLORS } from '../packages/shared/src/colors.ts';
import {
  addDays,
  dateInZone,
  instantInZone,
  weekdayOf,
} from '../packages/shared/src/engine/dates.ts';
import { expect, type Locator, type Page, test } from './fixtures';
import {
  addTracker,
  bounceTracker,
  disconnect,
  masonryAtRest,
  openAppearance,
  pulseSection,
  SYNC_TIMEOUT,
  shownRows,
  signUp,
  syncStatus,
  tracker,
  trackerDetail,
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

const section = pulseSection;
/** A section's heading, with what stands in for its cards when it has none. */
const heading = (page: Page, name: Parameters<typeof pulseSection>[1]) =>
  section(page, name).and(page.locator('[data-masonry="heading"]'));
/** Opens Fresh on a page that has just opened, or just been given its trackers. */
async function openFresh(page: Page) {
  const bar = heading(page, 'Fresh').getByRole('button');
  await masonryAtRest(bar);
  await bar.click();
}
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

interface Seed {
  name: string;
  every?: number;
  lastDone?: string | null;
  priority?: 'low' | 'normal' | 'high';
  escalation?: 'gentle' | 'standard' | 'steep';
  /** A weekly calendar tracker on this date's weekday, with a one-day late window. */
  weeklyOn?: string;
}

/** Adds trackers through the app's own operation, faster than the form. */
async function seed(page: Page, trackers: Seed[]) {
  await page.evaluate(async (trackers) => {
    const { createTracker } = await import(/* @vite-ignore */ '/src/lib/trackers.ts');
    for (const { name, every, lastDone, priority, escalation, weeklyOn } of trackers) {
      const fields = { name, priority: priority ?? 'normal', escalation: escalation ?? 'standard' };
      if (weeklyOn) {
        const weekday = new Date(`${weeklyOn}T12:00:00Z`).getUTCDay();
        createTracker(
          {
            ...fields,
            scheduleType: 'fixed_calendar',
            schedule: {
              frequency: 'weekly',
              interval: 1,
              anchor: weeklyOn,
              startsOn: weeklyOn,
              earlyDays: null,
              lateDays: 1,
              weekdays: [weekday],
            },
          },
          lastDone ?? null,
        );
      } else {
        createTracker(
          { ...fields, scheduleType: 'relative', schedule: { every: every ?? 7, unit: 'day' } },
          lastDone ?? null,
        );
      }
    }
  }, trackers);
}

const meterOf = (page: Page, name: string) => tracker(page, name).locator('[data-meter]');

/**
 * The contrast of a meter part's color against the card it is drawn on, as painted: the page,
 * then the card's own fill over it, then the meter's track, then the part over them.
 */
function paintedContrast(part: Locator, property: 'backgroundColor' | 'borderTopColor' | 'color') {
  return part.evaluate((element, property) => {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { willReadFrequently: true })!;
    const card = element.closest('article')!;
    const paint = (...colors: string[]) => {
      context.clearRect(0, 0, 1, 1);
      for (const color of colors) {
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
      }
      const [r, g, b] = [...context.getImageData(0, 0, 1, 1).data].map((channel) => {
        const value = channel / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
      return r! * 0.2126 + g! * 0.7152 + b! * 0.0722;
    };
    const page = getComputedStyle(document.body).backgroundColor;
    const surface = getComputedStyle(card).backgroundColor;
    const ink = getComputedStyle(element)[property];
    // A part on the meter's track is measured against the track's tint too, and the lower counts.
    const track = element.closest('[data-meter]')?.querySelector('[data-meter-track="contained"]');
    const backs = [[page, surface]];
    if (track) backs.push([page, surface, getComputedStyle(track).backgroundColor]);
    return Math.min(
      ...backs.map((colors) => {
        const back = paint(...colors);
        const front = paint(...colors, ink);
        return (Math.max(front, back) + 0.05) / (Math.min(front, back) + 0.05);
      }),
    );
  }, property);
}

/** Records each reset step the meters play, by card, from here on. */
async function recordResets(page: Page) {
  await page.evaluate(() => {
    const steps: string[] = [];
    (window as unknown as { resetSteps: string[] }).resetSteps = steps;
    new MutationObserver((records) => {
      for (const { target } of records) {
        const step = (target as HTMLElement).dataset.reset;
        const name = (target as HTMLElement).closest('article')?.getAttribute('aria-label');
        if (step && steps.at(-1) !== `${name}:${step}`) steps.push(`${name}:${step}`);
      }
    }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-reset'] });
  });
}

const resets = (page: Page) =>
  page.evaluate(() => (window as unknown as { resetSteps: string[] }).resetSteps);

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
  await expect(heading(page, 'Fresh').getByRole('button')).toHaveText(/Fresh\s*1/);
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

test('a tap on a card opens its tracker, and Log past date on it is for a mouse or keyboard', async ({
  page,
  isMobile,
}) => {
  await signUp(page, ZONE);
  await addTracker(page, 'Bed sheets', 14, daysAgo(20));
  await addOnceReminderTomorrow(page, 'Bed sheets');
  const card = tracker(page, 'Bed sheets');
  await expect(card).toContainText(/Reminder tomorrow /);
  const logPast = card.getByRole('button', { name: 'Log past date for Bed sheets', exact: true });
  if (isMobile) {
    await expect(logPast).toHaveCount(0);
  } else {
    // Out of sight until the card is hovered or focus enters it.
    await expect(logPast).toHaveCSS('opacity', '0');
    await card.hover();
    await expect(logPast).toHaveCSS('opacity', '1');
    await page.mouse.move(0, 0);
    await expect(logPast).toHaveCSS('opacity', '0');
    await logPast.focus();
    await expect(logPast).toHaveCSS('opacity', '1');
    await page.keyboard.press('Enter');
    const sheet = page.getByRole('dialog', { name: 'Log past date' });
    await expect(sheet.getByText('When was Bed sheets done?')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
  }
  await card.getByText(`20d / 14d · Last ${written(daysAgo(20))}`).click();
  await expect(trackerDetail(page, 'Bed sheets', isMobile)).toBeVisible();
  // Beside the page, its card stays marked while it is open.
  if (!isMobile) await expect(card).toHaveAttribute('data-open', 'true');
});

/** Sets a one-off reminder for tomorrow evening through the app's own operation. */
async function addOnceReminderTomorrow(page: Page, name: string) {
  const id = (await shownRows(page, 'trackers')).find((row) => row.name === name)?.id;
  await page.evaluate(
    async ({ id, at }) => {
      const { addOnceReminder } = await import(/* @vite-ignore */ '/src/lib/reminders.ts');
      addOnceReminder(id, at);
    },
    { id: id ?? '', at: `${addDays(today(), 1)}T18:00` },
  );
}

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
  await openFresh(page);
  const card = tracker(page, 'Recycling');
  await expect(card).toContainText('In 6d');
  const names = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  await expect(card).toContainText(`Every ${names[weekday]} · Due ${written(addDays(today(), 6))}`);

  await recordResets(page);
  await bounceTracker(page, 'Recycling');
  await expect(
    toast(page, `Logged Recycling. ${written(addDays(today(), 6))} is still due.`),
  ).toBeVisible();
  // It stays where it was, as it was, and its meter plays no reset.
  await expect(card).toContainText('In 6d');
  await expect(section(page, 'Fresh').getByRole('article')).toHaveCount(1);
  await expect(meterOf(page, 'Recycling')).toHaveAttribute('data-status', 'fresh');
  expect(await resets(page)).toEqual([]);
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
  // Two rebounds, of three harmonics each.
  await expect.poll(strikes).toBe(6);
  await toast(page, 'Bounced Bed sheets').getByRole('button', { name: 'Undo' }).click();
  await expect(section(page, 'Needs Bounce').getByRole('article')).toHaveCount(2);
  // Two more, falling.
  await expect.poll(strikes).toBe(12);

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
  await openAppearance(page);
  await page.getByRole('switch', { name: 'Sound' }).click();
  await expect(page.getByRole('switch', { name: 'Sound' })).not.toBeChecked();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await bounceTracker(page, 'Bed sheets');
  await expect(toast(page, 'Bounced Bed sheets')).toBeVisible();
  await expect(heading(page, 'Needs Bounce')).toContainText('Nothing needs a bounce right now.');
  expect(await strikes()).toBe(0);
  expect(errors).toEqual([]);
});

test('Pulse moves on at the home’s midnight, with the page left open', async ({ page }) => {
  await page.clock.install();
  await signUp(page, ZONE);
  await addTracker(page, 'Bins', 2, daysAgo(1));
  await expect(heading(page, 'Needs Bounce')).toContainText('Nothing needs a bounce right now.');
  await expect(heading(page, 'Fresh').getByRole('button')).toHaveText(/Fresh\s*1/);

  const midnight = instantInZone(addDays(today(), 1), '00:00', ZONE).getTime();
  await page.clock.fastForward(midnight - Date.now() + 1000);
  await expect(tracker(page, 'Bins')).toContainText('Due today');
  await expect(section(page, 'Needs Bounce').getByRole('article')).toHaveCount(1);
});

test('Pulse reads well with Home Freshness % turned off in Settings', async ({ page }) => {
  await signUp(page, ZONE);
  await addTracker(page, 'Bed sheets', 14, daysAgo(20));
  await expect(freshness(page)).toBeVisible();
  await openAppearance(page);
  await page.getByRole('switch', { name: 'Show Home Freshness %' }).click();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(tracker(page, 'Bed sheets')).toContainText('6d overdue');
  await expect(freshness(page)).toHaveCount(0);
});

const meterCases: [name: string, status: string][] = [
  ['Trash', 'overdue'],
  ['Bed sheets', 'overdue'],
  ['Windows', 'overdue'],
  ['Bin day', 'missed'],
  ['Bins', 'dueToday'],
  ['Gutters', 'neverLogged'],
  ['Fridge', 'comingUp'],
  ['Vacuum', 'fresh'],
];

/** A tracker in each state the meter draws, with Fresh's opened. */
async function seedMeterCases(page: Page) {
  await seed(page, [
    { name: 'Trash', every: 3, lastDone: daysAgo(12), priority: 'high', escalation: 'steep' },
    { name: 'Bed sheets', every: 14, lastDone: daysAgo(20) },
    { name: 'Windows', every: 30, lastDone: daysAgo(32), priority: 'low', escalation: 'gentle' },
    // Done the day before its first tracked date, and not since: its last date is missed.
    { name: 'Bin day', weeklyOn: daysAgo(3), lastDone: daysAgo(11) },
    { name: 'Bins', every: 2, lastDone: daysAgo(2) },
    { name: 'Gutters', every: 30 },
    { name: 'Fridge', every: 30, lastDone: daysAgo(27) },
    { name: 'Vacuum', every: 7, lastDone: daysAgo(1) },
  ]);
}

/** The meter's parts, each on the card that shows it, and the color that draws it. */
const meterParts: [string, string, 'backgroundColor' | 'borderTopColor' | 'color'][] = [
  ['Vacuum', '[data-meter-lead-faint]', 'backgroundColor'],
  ['Fridge', '[data-meter-lead-full]', 'backgroundColor'],
  ['Trash', '[data-meter-severity]', 'backgroundColor'],
  ['Bed sheets', '[data-meter-severity]', 'backgroundColor'],
  ['Windows', '[data-meter-severity]', 'backgroundColor'],
  ['Bin day', '[data-meter-severity]', 'backgroundColor'],
  ['Bins', '[data-due-line]', 'backgroundColor'],
  ['Vacuum', '[data-due-line]', 'backgroundColor'],
  ['Gutters', '[data-meter-track="dashed"]', 'borderTopColor'],
];

for (const theme of ['light', 'dark'] as const) {
  test(`the due-line meter tells each state apart, at 3:1 or more, in the ${theme} theme`, async ({
    page,
  }, info) => {
    await page.emulateMedia({ colorScheme: theme });
    await signUp(page, ZONE);
    await seedMeterCases(page);
    await openFresh(page);
    for (const [name, status] of meterCases) {
      await expect(meterOf(page, name)).toHaveAttribute('data-status', status);
    }

    // Shape, side and thickness tell the states apart, not color alone.
    const part = (name: string, selector: string) => meterOf(page, name).locator(selector);
    const height = async (locator: Locator) => (await locator.boundingBox())?.height;
    const width = async (locator: Locator) => (await locator.boundingBox())?.width;
    expect(await width(part('Trash', '[data-due-line]'))).toBeCloseTo(4, 0);
    await expect(part('Gutters', '[data-meter-track="dashed"]')).toBeVisible();
    await expect(part('Gutters', '[data-due-line]')).toHaveCount(0);
    // A rounded track contains both fills, and the dashed one keeps its shape.
    const rounded = (locator: Locator) =>
      locator.evaluate((element) => Number.parseFloat(getComputedStyle(element).borderRadius));
    expect(await rounded(part('Fridge', '[data-meter-track="contained"]'))).toBeGreaterThanOrEqual(
      4,
    );
    expect(await rounded(part('Gutters', '[data-meter-track="dashed"]'))).toBeGreaterThanOrEqual(4);
    expect(await height(part('Fridge', '[data-meter-track="contained"]'))).toBeCloseTo(12, 0);
    expect(await height(part('Fridge', '[data-meter-lead]'))).toBeCloseTo(6, 0);
    expect(await height(part('Bed sheets', '[data-meter-severity]'))).toBeCloseTo(12, 0);
    await expect(part('Trash', '[data-meter-severity]')).toHaveAttribute('data-tone', 'severe');
    await expect(part('Windows', '[data-meter-severity]')).toHaveAttribute('data-tone', 'calm');
    await expect(meterOf(page, 'Trash')).toHaveAccessibleName(/^Meter: .*past the due line$/);

    // One due line, at the same x on every card, so down each column, once Fresh's cards have
    // grown into their places.
    const lines = () =>
      page
        .locator('[data-due-line]')
        .evaluateAll((elements) =>
          elements.map((element) =>
            Math.round(
              element.getBoundingClientRect().left -
                (element.closest('article')?.getBoundingClientRect().left ?? 0),
            ),
          ),
        );
    expect(await lines()).toHaveLength(meterCases.length - 1);
    await expect.poll(async () => new Set(await lines()).size).toBe(1);

    for (const [name, selector, property] of meterParts) {
      const ratio = await paintedContrast(part(name, selector), property);
      expect(ratio, `${name} ${selector} in ${theme}`).toBeGreaterThanOrEqual(3);
    }
    // The ramp gains contrast as it rises.
    const severity = (name: string) =>
      paintedContrast(part(name, '[data-meter-severity]'), 'backgroundColor');
    expect(await severity('Trash')).toBeGreaterThan(await severity('Bed sheets'));
    expect(await severity('Bed sheets')).toBeGreaterThan(await severity('Windows'));

    // Nothing reads as a score, a tag or an alarm.
    const words = await page.getByRole('article').allInnerTexts();
    expect(words.join('\n')).not.toMatch(/%|Gentle|Steep|Urgent/);
    await page.screenshot({ path: info.outputPath(`meter-${theme}.png`), fullPage: true });
  });

  test(`cards in their tag’s color keep the meter at 3:1 and their text at 4.5:1, on every color, in the ${theme} theme`, async ({
    page,
  }, info) => {
    await page.emulateMedia({ colorScheme: theme });
    await signUp(page, ZONE);
    await seedMeterCases(page);
    // Every tracker under a child of a colored root, which its card wears.
    await page.evaluate(async () => {
      const { createTag, setPrimaryTag } = await import(/* @vite-ignore */ '/src/lib/tags.ts');
      const { trackersCollection } = await import(/* @vite-ignore */ '/src/lib/collections.ts');
      const room = createTag('Room', { parentId: createTag('Home', { color: 'teal' }) });
      for (const tracker of trackersCollection.values()) setPrimaryTag(tracker.id, room);
    });
    await openFresh(page);
    const cards = page.getByRole('article');
    await expect(cards).toHaveCount(meterCases.length);
    for (const card of await cards.all()) await expect(card).toHaveAttribute('data-color', 'teal');
    // Needs Bounce wears all of the tint, Coming Up less of it.
    const fill = (name: string) =>
      tracker(page, name).evaluate((card) => getComputedStyle(card).backgroundColor);
    expect(await fill('Bed sheets')).not.toBe(await fill('Fridge'));
    await expect(tracker(page, 'Trash')).toHaveAttribute('data-emphasis', 'severe');
    await page.screenshot({ path: info.outputPath(`tinted-${theme}.png`), fullPage: true });

    const part = (name: string, selector: string) => meterOf(page, name).locator(selector);
    const text = (name: string, selector: string) => tracker(page, name).locator(selector);
    const texts: [string, Locator][] = [
      ['Trash status, in attention', text('Trash', 'h3 + p > span:first-child')],
      ['Fridge status', text('Fridge', 'h3 + p > span:first-child')],
      ['Vacuum status, muted', text('Vacuum', 'h3 + p > span:first-child')],
      ...['Bed sheets', 'Fridge', 'Vacuum'].map(
        (name) =>
          [`${name} dates, muted`, text(name, 'h3 + p > span:nth-child(2)')] as [string, Locator],
      ),
    ];
    // Each color in turn, as the card would wear it: tag colors share a lightness and chroma per
    // theme but for the earthy and neutral tones, so every one is measured.
    for (const color of COLORS) {
      await page.getByRole('article').evaluateAll((cards, color) => {
        for (const card of cards) card.setAttribute('data-color', color);
      }, color);
      for (const [name, selector, property] of meterParts) {
        const ratio = await paintedContrast(part(name, selector), property);
        expect(ratio, `${name} ${selector} on ${color} in ${theme}`).toBeGreaterThanOrEqual(3);
      }
      const severity = (name: string) =>
        paintedContrast(part(name, '[data-meter-severity]'), 'backgroundColor');
      expect(await severity('Trash')).toBeGreaterThan(await severity('Bed sheets'));
      expect(await severity('Bed sheets')).toBeGreaterThan(await severity('Windows'));
      for (const [label, locator] of texts) {
        const ratio = await paintedContrast(locator, 'color');
        expect(ratio, `${label} on ${color} in ${theme}`).toBeGreaterThanOrEqual(4.5);
      }
      const button = page.getByRole('button', { name: 'Bounce Bed sheets' });
      expect(
        await paintedContrast(button, 'backgroundColor'),
        `Bounce on ${color} in ${theme}`,
      ).toBeGreaterThanOrEqual(3);
    }
  });
}

test('a bounce resets the meter in place, then the card moves on', async ({ page }, info) => {
  await signUp(page, ZONE);
  await seed(page, [
    { name: 'Bed sheets', every: 14, lastDone: daysAgo(20) },
    { name: 'Fridge', every: 30, lastDone: daysAgo(27) },
    { name: 'Gutters', every: 30 },
  ]);
  const needs = section(page, 'Needs Bounce');
  await expect(needs.getByRole('article')).toHaveCount(2);
  await recordResets(page);

  await bounceTracker(page, 'Bed sheets');
  // The card keeps its place with its new state while the meter resets.
  await expect(meterOf(page, 'Bed sheets')).toHaveAttribute('data-status', 'fresh');
  await expect(needs.getByRole('article').first()).toHaveAttribute('aria-label', 'Bed sheets');
  await page.screenshot({ path: info.outputPath('meter-reset-during.png') });
  await expect(needs.getByRole('article')).toHaveCount(1);
  await expect(toast(page, 'Bounced Bed sheets')).toBeVisible();
  await expect
    .poll(() => resets(page))
    .toEqual(['Bed sheets:retract', 'Bed sheets:refill', 'Bed sheets:settle']);

  // On time, there is no severity to retract: only the refill.
  await bounceTracker(page, 'Fridge');
  await expect(section(page, 'Coming Up')).toHaveCount(0);
  expect((await resets(page)).filter((step) => step.startsWith('Fridge'))).toEqual([
    'Fridge:refill',
    'Fridge:settle',
  ]);
});

test('with reduced motion a bounce crossfades the meter instead', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await signUp(page, ZONE);
  await seed(page, [{ name: 'Bed sheets', every: 14, lastDone: daysAgo(20) }]);
  await expect(meterOf(page, 'Bed sheets')).toHaveAttribute('data-status', 'overdue');
  await recordResets(page);
  await bounceTracker(page, 'Bed sheets');
  await expect(section(page, 'Needs Bounce').getByRole('article')).toHaveCount(0);
  expect(await resets(page)).toEqual(['Bed sheets:crossfade']);
});
