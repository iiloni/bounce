import { expect, type Locator, type Page, test } from './fixtures';
import {
  APP_LOAD_TIMEOUT,
  bounceTracker,
  disconnect,
  expectStored,
  openTrackerDetail,
  openTrackers,
  settled,
  signUp,
  tracker,
  trackerDetail,
} from './helpers';

/** The catalog's groups as the page shows them: each heading with the cards under it. */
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

const search = (page: Page) => page.getByRole('searchbox', { name: 'Search trackers' });

/**
 * Opens the search: on a desktop the panel the dock's Search and filter button opens beside it;
 * a phone's floats above its dock all along.
 */
async function openSearch(page: Page, isMobile: boolean) {
  if (isMobile) return page.locator('[data-catalog-search]');
  const button = page.getByRole('button', { name: /^Search and filter/ });
  if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click();
  return page.locator('#filter-panel');
}

type Section = 'Group' | 'Tags' | 'Energy' | 'Duration';
/**
 * The grouping and filters, at `section`: the desktop's panel, which has every section at once,
 * or on a phone the card the floating bar's button raises, turned to the section's tab.
 */
async function filters(page: Page, section: Section, isMobile: boolean) {
  if (!isMobile) return openSearch(page, isMobile);
  const button = page.getByRole('button', { name: /^Group and filter/ });
  if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click();
  const card = page.getByRole('region', { name: 'Group and filter' });
  await card.getByRole('tab', { name: section }).click();
  return card;
}

/** A tag's filter: a checkbox in a phone's tree, a toggle in the desktop's panel. */
const tagFilter = (within: Locator, path: string, isMobile: boolean) =>
  isMobile
    ? within.getByRole('checkbox', { name: path, exact: true })
    : within.getByRole('button', { name: new RegExp(`^${path}, \\d+ trackers?$`) });

/** A home with a small tree of tags and trackers across it, made on the device. */
async function seedHome(page: Page) {
  await page.evaluate(async () => {
    const { createTag } = await import(/* @vite-ignore */ '/src/lib/tags.ts');
    const { createTracker } = await import(/* @vite-ignore */ '/src/lib/trackers.ts');
    const home = createTag('Home', { color: 'teal', icon: 'house' });
    const kitchen = createTag('Kitchen', { parentId: home });
    const car = createTag('Car', { color: 'amber', icon: 'car' });
    const quick = createTag('Quick');
    const days = (every: number) => ({
      scheduleType: 'relative' as const,
      schedule: { every, unit: 'day' as const },
    });
    createTracker(
      { ...days(30), name: 'Descale kettle', primaryTagId: kitchen, durationMinutes: 10 },
      null,
    );
    createTracker({ ...days(14), name: 'Bed sheets', primaryTagId: home, energy: 'low' }, null);
    createTracker({ ...days(90), name: 'Tyres', primaryTagId: car, priority: 'high' }, null);
    createTracker(
      {
        scheduleType: 'fixed_calendar',
        schedule: {
          frequency: 'monthly',
          interval: 1,
          anchor: '2026-01-01',
          startsOn: '2026-01-01',
          earlyDays: null,
          lateDays: null,
          monthDays: [1],
        },
        name: 'Rent',
        energy: 'high',
        durationMinutes: 90,
      },
      null,
      [kitchen, quick],
    );
  });
}

test('groups and filters the catalog, remembered over a reload and offline', async ({
  page,
  context,
  isMobile,
}) => {
  await signUp(page);
  await openTrackers(page);
  await seedHome(page);
  await expectStored(page, 'trackers', 4);
  await expectStored(page, 'trackerTags', 2);
  // The roots in the tree's order, and trackers by name.
  await expect
    .poll(() => groups(page))
    .toEqual([
      ['Car1', ['Tyres']],
      ['Home2', ['Bed sheets', 'Descale kettle']],
      ['No primary tag1', ['Rent']],
    ]);
  const reconnect = await disconnect(context);

  await openSearch(page, isMobile);
  if (!isMobile) {
    // The panel stands between the dock and the gallery, which moves aside only as it must.
    await expect
      .poll(async () => {
        const panel = await page.locator('#filter-panel').boundingBox();
        const card = await page.getByRole('article').first().boundingBox();
        return panel && card && card.x - (panel.x + panel.width);
      })
      .toBeGreaterThanOrEqual(0);
    await expect(search(page)).toBeFocused();
  }
  await search(page).fill('KETTLE');
  await expect.poll(() => groups(page)).toEqual([['Home1', ['Descale kettle']]]);
  await search(page).fill('nothing like it');
  await expect(page.getByRole('heading', { name: 'No trackers match' })).toBeVisible();
  await page.getByRole('button', { name: 'Show all trackers' }).click();
  await expect(search(page)).toHaveValue('');

  await (await filters(page, 'Group', isMobile))
    .getByRole('button', { name: 'Schedule', exact: true })
    .click();
  // A tag keeps its branch, as a primary or a secondary tag.
  await tagFilter(await filters(page, 'Tags', isMobile), 'Home / Kitchen', isMobile).click();
  await expect
    .poll(() => groups(page))
    .toEqual([
      ['Bounce timer1', ['Descale kettle']],
      ['Fixed calendar1', ['Rent']],
    ]);
  // Several tags keep what reaches any of them, or with All, each of them.
  const tagsSection = await filters(page, 'Tags', isMobile);
  await tagFilter(tagsSection, 'Quick', isMobile).click();
  await expect
    .poll(() => groups(page))
    .toEqual([
      ['Bounce timer1', ['Descale kettle']],
      ['Fixed calendar1', ['Rent']],
    ]);
  await tagsSection.getByRole('button', { name: 'All tags' }).click();
  await expect.poll(() => groups(page)).toEqual([['Fixed calendar1', ['Rent']]]);
  await (await filters(page, 'Duration', isMobile))
    .getByRole('button', { name: /^Over 1 h, / })
    .click();
  await expect.poll(() => groups(page)).toEqual([['Fixed calendar1', ['Rent']]]);
  await expect(search(page)).toHaveAccessibleDescription('1 tracker matches');
  if (isMobile) {
    // A press on the gallery puts the card away.
    await page.getByRole('heading', { name: /^Fixed calendar/ }).click();
    await expect(page.getByRole('region', { name: 'Group and filter' })).toHaveCount(0);
  }
  const chips = page.getByRole('group', { name: 'Active filters' });
  await expect(chips).toContainText('All of');
  await expect(chips.getByRole('button', { name: 'Home / Kitchen', exact: true })).toBeVisible();

  await page.reload();
  await expect
    .poll(() => groups(page), { timeout: APP_LOAD_TIMEOUT })
    .toEqual([['Fixed calendar1', ['Rent']]]);
  if (!isMobile)
    await expect(page.getByRole('button', { name: 'Search and filter, 3 on' })).toBeVisible();
  await openSearch(page, isMobile);
  await chips.getByRole('button', { name: 'Remove Quick' }).click();
  await expect.poll(() => groups(page)).toEqual([['Fixed calendar1', ['Rent']]]);
  await chips.getByRole('button', { name: 'Remove Over 1 h filter' }).click();
  await expect
    .poll(() => groups(page))
    .toEqual([
      ['Bounce timer1', ['Descale kettle']],
      ['Fixed calendar1', ['Rent']],
    ]);
  await chips.getByRole('button', { name: 'Clear all' }).click();
  await expect(chips.getByRole('button')).toHaveCount(0);
  await expect
    .poll(() => groups(page))
    .toEqual([
      ['Bounce timer3', ['Bed sheets', 'Descale kettle', 'Tyres']],
      ['Fixed calendar1', ['Rent']],
    ]);
  if (!isMobile) {
    // Escape takes the panel away, and focus back to the dock.
    await search(page).press('Escape');
    await expect(page.locator('#filter-panel')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Search and filter' })).toBeFocused();
  }
  await reconnect();
});

test('a card bounces in one tap with Undo, shows its tags’ paths and opens its detail', async ({
  page,
  isMobile,
}) => {
  await signUp(page);
  await openTrackers(page);
  await expect(page.getByRole('heading', { name: 'No trackers yet' })).toBeVisible();
  await expect(search(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Search and filter/ })).toHaveCount(0);
  await seedHome(page);

  const card = tracker(page, 'Descale kettle');
  await expect(card).toContainText('Not logged yet');
  await expect(card).toContainText('10 min');
  // A tooltip closes as the page scrolls, as reaching the card does. The badge is at the card's
  // foot, which at the viewport's edge a phone's floating search bar would cover.
  const badge = card.getByRole('button', { name: 'Home / Kitchen' });
  await badge.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  await settled(badge);
  await badge.click();
  await expect(page.getByRole('tooltip')).toHaveText('Home / Kitchen');
  await page.keyboard.press('Escape');

  // One compact card: its tags share Bounce's row, and there is no menu beside its name.
  await expect(card.getByRole('button', { name: /^More for/ })).toHaveCount(0);
  const bounceBox = await card.getByRole('button', { name: 'Bounce Descale kettle' }).boundingBox();
  const badgeBox = await badge.boundingBox();
  const middle = (badgeBox?.y ?? 0) + (badgeBox?.height ?? 0) / 2;
  expect(middle).toBeGreaterThan(bounceBox?.y ?? Number.POSITIVE_INFINITY);
  expect(middle).toBeLessThan((bounceBox?.y ?? 0) + (bounceBox?.height ?? 0));

  await bounceTracker(page, 'Descale kettle');
  await expect(card).toContainText('In 30d');
  const toast = page.locator('[data-sonner-toast]').filter({ hasText: 'Bounced Descale kettle' });
  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect(card).toContainText('Not logged yet');

  // Anywhere on the card but its controls opens it, as its name does.
  await card.getByText('Not logged yet').first().click();
  const detail = trackerDetail(page, 'Descale kettle');
  await expect(detail).toBeVisible();
  if (isMobile) {
    await page.keyboard.press('Escape');
    await expect(detail).toBeHidden();
  } else {
    // Beside the page, which marks the card it shows.
    await expect(card).toHaveClass(/ring-2/);
  }
  await openTrackerDetail(page, 'Rent');
  await expect(trackerDetail(page, 'Rent')).toBeVisible();
});

test('the desktop dock offers Search and filter on Trackers alone, without moving its tabs', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'A phone’s search floats above its dock.');
  await signUp(page);
  await page.evaluate(async () => {
    const { createTracker } = await import(/* @vite-ignore */ '/src/lib/trackers.ts');
    createTracker(
      { name: 'Bins', scheduleType: 'relative', schedule: { every: 7, unit: 'day' } },
      null,
    );
  });
  const nav = page.getByRole('navigation', { name: 'Main' });
  const button = page.getByRole('button', { name: /^Search and filter/ });
  const top = async () => (await nav.boundingBox())?.y;
  const resting = await top();
  await openTrackers(page);
  await expect(button).toBeVisible();
  expect(await top()).toBe(resting);
  await nav.getByRole('link', { name: 'Insights' }).click();
  await expect(button).toHaveCount(0);
  expect(await top()).toBe(resting);
});

test('the desktop panel slides in and out with the gallery laid out once, keeping a selection', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'A phone’s search floats above its dock.');
  await page.setViewportSize({ width: 1280, height: 800 });
  await signUp(page);
  await openTrackers(page);
  await seedHome(page);
  await expectStored(page, 'trackers', 4);
  await tracker(page, 'Rent').click({ modifiers: ['ControlOrMeta'] });
  const selected = page.getByRole('status', { name: /^1 selected/ });
  await expect(selected).toBeVisible();
  // The click scrolled Rent into view, as far down as Firefox can. The gallery beside the panel is
  // shorter, which would pull that scroll back for good, so the page measures from its top.
  await page.evaluate(() => window.scrollTo(0, 0));
  const card = page.getByRole('article').first();
  const resting = await card.boundingBox();

  // Every width the gallery is laid out at (to the pixel, as a transform blurs it), and where its
  // first card is drawn, frame by frame, while `act` runs. Its cards spring to their new columns.
  const frames = async (act: () => Promise<void>) => {
    await page.evaluate(() => {
      const w = window as unknown as { __frames: number[][]; __watch: boolean };
      w.__frames = [];
      w.__watch = true;
      const tick = () => {
        const canvas = document.querySelector('[data-catalog-canvas]')?.getBoundingClientRect();
        const box = document.querySelector('article')?.getBoundingClientRect();
        if (canvas && box) w.__frames.push([Math.round(canvas.width), box.left]);
        if (w.__watch) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await act();
    return page.evaluate(() => {
      const w = window as unknown as { __frames: number[][]; __watch: boolean };
      w.__watch = false;
      return w.__frames;
    });
  };
  const button = page.getByRole('button', { name: /^Search and filter/ });
  const opening = await frames(async () => {
    await button.click();
    await expect(search(page)).toBeFocused();
    // The narrow gutter at this width gives the panel room by moving the gallery aside.
    await expect.poll(async () => (await card.boundingBox())?.x).toBeGreaterThan(resting?.x ?? 0);
    await settled(card);
  });
  // The gallery takes its width beside the panel once, and moves there without a jump.
  expect(new Set(opening.map(([width]) => width)).size).toBeLessThanOrEqual(2);
  expect(opening[0]?.[1]).toBe(resting?.x);
  // The selection and its header stay as they were.
  await expect(selected).toBeVisible();
  await expect(page.getByRole('toolbar', { name: 'Selected trackers' })).toBeVisible();

  // Escape takes the panel away and focus back to the dock, and the selection outlives it.
  const closing = await frames(async () => {
    await search(page).press('Escape');
    await expect(page.locator('#filter-panel')).toHaveCount(0);
    await settled(card);
  });
  expect(new Set(closing.map(([width]) => width)).size).toBeLessThanOrEqual(2);
  expect(await card.boundingBox()).toEqual(resting);
  await expect(button).toBeFocused();
  await expect(selected).toBeVisible();
  await page.getByRole('button', { name: 'Clear selection' }).click();
  await expect(selected).toBeHidden();
});

/** The distinct left edges of the cards of the first group: one per column. */
const columns = (page: Page) =>
  page.locator('[data-catalog-canvas]').evaluate((canvas) => {
    const group = canvas.querySelector('[data-masonry="heading"]')?.getAttribute('data-group');
    const cards = [...canvas.querySelectorAll('[data-masonry="card"]')].filter(
      (card) => card.getAttribute('data-group') === group,
    );
    return new Set(cards.map((card) => card.getBoundingClientRect().left)).size;
  });

const scrollsSideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);

/** How many pairs of headings and cards in the gallery overlap, leaving out what is on its way out. */
const overlaps = (page: Page) =>
  page.locator('[data-catalog-canvas]').evaluate((canvas) => {
    const boxes = [...canvas.querySelectorAll('[data-masonry]:not([data-exiting])')].map((item) =>
      item.getBoundingClientRect(),
    );
    let count = 0;
    for (const [index, a] of boxes.entries()) {
      for (const b of boxes.slice(index + 1)) {
        const across = a.left < b.right - 1 && b.left < a.right - 1;
        if (across && a.top < b.bottom - 1 && b.top < a.bottom - 1) count++;
      }
    }
    return count;
  });

test('cards find their slots, and what left goes, when a filter brings cards back while they fade out', async ({
  page,
  isMobile,
}) => {
  await signUp(page);
  await openTrackers(page);
  await seedHome(page);
  await expect(page.getByRole('article')).toHaveCount(4);
  const scope = await filters(page, 'Tags', isMobile);
  const car = tagFilter(scope, 'Car', isMobile);
  // Each click lands once the cards it took away have started fading (0.2 s), before they finish.
  for (let round = 0; round < 3; round++) {
    await car.click();
    await expect(page.getByRole('article')).toHaveCount(1);
    await page.waitForTimeout(80);
    await car.click();
    await page.waitForTimeout(80);
  }
  await expect(page.getByRole('article')).toHaveCount(4);
  await expect.poll(() => overlaps(page)).toBe(0);
  // Nothing that went is left on the page once it has faded.
  await expect(page.locator('[data-catalog-canvas] [data-exiting]')).toHaveCount(0);
  expect(await groups(page)).toEqual([
    ['Car1', ['Tyres']],
    ['Home2', ['Bed sheets', 'Descale kettle']],
    ['No primary tag1', ['Rent']],
  ]);
});

test('the gallery is one column on a phone and reflows on a desktop as the detail opens', async ({
  page,
  isMobile,
}) => {
  await signUp(page);
  await openTrackers(page);
  await page.evaluate(async () => {
    const { createTracker } = await import(/* @vite-ignore */ '/src/lib/trackers.ts');
    for (const name of ['Bins', 'Dust', 'Filters', 'Gutters', 'Mop', 'Oven']) {
      createTracker({ name, scheduleType: 'relative', schedule: { every: 7, unit: 'day' } }, null);
    }
  });
  await expect(page.getByRole('article')).toHaveCount(6);
  if (isMobile) {
    // Cards fade and grow into their slots as they are made.
    await expect.poll(() => columns(page)).toBe(1);
    expect(await scrollsSideways(page)).toBe(false);
    return;
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect.poll(() => columns(page)).toBe(3);
  await openTrackerDetail(page, 'Bins');
  await expect(trackerDetail(page, 'Bins')).toBeVisible();
  await expect.poll(() => columns(page)).toBeLessThan(3);
  expect(await scrollsSideways(page)).toBe(false);
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect.poll(() => columns(page)).toBe(1);
  expect(await scrollsSideways(page)).toBe(false);
});

/**
 * The cards shown, each with the props React last drew it with. React keeps those on the element
 * and replaces them whenever the card's component runs again, even if nothing on the page changes.
 */
const drawings = (page: Page) =>
  page.evaluateHandle(() => {
    const cards = document.querySelectorAll('[data-masonry]:not([data-exiting]) article');
    return new Map(
      [...cards].map((card) => {
        const key = Object.keys(card).find((name) => name.startsWith('__reactProps$'));
        if (!key) throw new Error("React no longer keeps an element's props in __reactProps$.");
        return [card, (card as unknown as Record<string, unknown>)[key]];
      }),
    );
  });

/** The names of the cards shown that were drawn again, or anew, since `before`. */
const redrawn = async (page: Page, before: Awaited<ReturnType<typeof drawings>>) =>
  page.evaluate(
    ([before, now]) =>
      [...now]
        .filter(([card, props]) => before.get(card) !== props)
        .map(([card]) => card.getAttribute('aria-label')),
    [before, await drawings(page)] as const,
  );

test('two hundred trackers show at once, and a search or a bounce redraws only what it changes', async ({
  page,
  isMobile,
}) => {
  await signUp(page);
  await openTrackers(page);
  // Offline, so only the search and the bounce can redraw a card: a tracker that comes back from
  // the server redraws its own, and a tag redraws them all.
  await disconnect(page.context());
  await page.evaluate(async () => {
    const { createTag } = await import(/* @vite-ignore */ '/src/lib/tags.ts');
    const { createTracker } = await import(/* @vite-ignore */ '/src/lib/trackers.ts');
    const roots = ['Home', 'Car', 'Garden', 'Pets'].map((name) => createTag(name));
    for (let index = 0; index < 200; index++) {
      createTracker(
        {
          name: `Chore ${String(index).padStart(3, '0')}`,
          scheduleType: 'relative',
          schedule: { every: 7 + (index % 30), unit: 'day' },
          primaryTagId: roots[index % roots.length],
          energy: (['low', 'medium', 'high'] as const)[index % 3],
          durationMinutes: 5 + (index % 90),
        },
        null,
      );
    }
  });
  await expect(page.getByRole('article')).toHaveCount(200, { timeout: APP_LOAD_TIMEOUT });

  await openSearch(page, isMobile);
  // Counted rather than timed: a slow machine takes longer than a full redraw on a fast one.
  const before = await drawings(page);
  await search(page).fill('Chore 1');
  await expect(page.getByRole('article')).toHaveCount(100);
  expect(await redrawn(page, before)).toEqual([]);
  await bounceTracker(page, 'Chore 150');
  await expect(tracker(page, 'Chore 150')).not.toContainText('Not logged yet');
  expect(await redrawn(page, before)).toEqual(['Chore 150']);
  await search(page).fill('');
  await expect(page.getByRole('article')).toHaveCount(200);
});
