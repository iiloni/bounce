import { expect, type Page, test } from './fixtures';
import { addTracker, openTrackerDetail, openTrackers, settled, signUp, tracker } from './helpers';

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name });
const pages = (page: Page) => page.getByRole('navigation', { name: 'Main' });

/**
 * A sideways finger across the page below its content (fields keep their own gestures), as
 * Android sends it: Catch's steps, small at
 * first so the page claims the touch before Chrome starts a pan of its own.
 */
async function swipe(page: Page, dx: number) {
  const session = await page.context().newCDPSession(page);
  const viewport = page.viewportSize() ?? { width: 412, height: 915 };
  const y = viewport.height * 0.75;
  const from = viewport.width / 2;
  let timestamp = Date.now() / 1000;
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number) =>
    session.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: x === undefined ? [] : [{ x, y, id: 1 }],
      timestamp,
    });
  await send('touchStart', from);
  for (const fraction of [0.03, 0.06, 0.1, 0.2, 0.4, 0.6, 0.8, 1]) {
    timestamp += 0.016;
    await send('touchMove', from + dx * fraction);
  }
  // A touch lifted in motion is a fling to Chrome, which drops the next tap's click.
  await page.waitForTimeout(110);
  timestamp += 0.11;
  await send('touchEnd');
  await session.detach();
}

test('Pulse opens first, and the dock moves between the three pages', async ({ page }) => {
  await signUp(page);
  await expect(heading(page, 'Pulse')).toBeVisible();
  await expect(page.getByText('Nothing to bounce yet')).toBeVisible();
  await expect(pages(page).getByRole('link', { name: 'Pulse' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await pages(page).getByRole('link', { name: 'Insights' }).click();
  await expect(page).toHaveURL(/\/insights$/);
  await expect(heading(page, 'Insights')).toBeVisible();
  await pages(page).getByRole('link', { name: 'Trackers' }).click();
  await expect(page).toHaveURL(/\/trackers$/);
  await expect(heading(page, 'Trackers')).toBeVisible();
  await expect(pages(page).getByRole('link', { name: 'Trackers' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  // Only the open page is there to read or reach.
  await expect(heading(page, 'Pulse')).toHaveCount(0);
});

test('New tracker is a page of its own from any page, and the tracker is on Pulse', async ({
  page,
  isMobile,
}) => {
  await signUp(page);
  await pages(page).getByRole('link', { name: 'Insights' }).click();
  await expect(heading(page, 'Insights')).toBeVisible();
  await page.getByRole('button', { name: 'New tracker', exact: true }).click();
  await expect(page).toHaveURL(/\/trackers\/new$/);
  await expect(heading(page, 'New tracker')).toBeVisible();
  const form = page.getByRole('form', { name: 'New tracker' });
  await expect(form.getByLabel('Name', { exact: true })).toBeFocused();
  // The side dock's button is Back there, as on Settings; a phone's dock is the form's own,
  // with Cancel in place of its tabs and Next where New tracker was.
  if (isMobile) {
    await expect(pages(page).getByRole('link', { name: 'Insights' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeVisible();
  }
  await page.getByRole('button', { name: isMobile ? 'Cancel' : 'Back', exact: true }).click();
  await expect(heading(page, 'Insights')).toBeVisible();
  await page.getByRole('button', { name: 'New tracker', exact: true }).click();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(heading(page, 'Insights')).toBeVisible();
  await pages(page).getByRole('link', { name: 'Pulse' }).click();
  await addTracker(page, 'Water filter', 60);
  await expect(tracker(page, 'Water filter')).toBeVisible();
});

test('a swipe moves to the page beside, and the dock follows', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Only a phone pages by swiping.');
  await signUp(page);
  await swipe(page, -220);
  await expect(page).toHaveURL(/\/trackers$/);
  await expect(heading(page, 'Trackers')).toBeVisible();
  await expect(pages(page).getByRole('link', { name: 'Trackers' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await swipe(page, 220);
  await expect(page).toHaveURL(/\/$/);
  await expect(heading(page, 'Pulse')).toBeVisible();
  // Nothing lies before Pulse.
  await swipe(page, 220);
  await expect(page).toHaveURL(/\/$/);
});

/** Where each of the pager's pages and their headers are drawn, frame by frame. */
type PagerFrame = {
  pages: { page: string; left: number }[];
  layers: { left: number; right: number }[];
  column: { left: number; right: number };
};

/**
 * Taps a page's tab in the dock and reads, frame by frame until a few after the slide has
 * ended, where the pager draws its pages and the layers their headers slide in.
 */
async function tabFrames(page: Page, tab: string) {
  await page.evaluate(() => {
    const frames: PagerFrame[] = [];
    const store = window as unknown as { pagerFrames: PagerFrame[]; pagerDone: boolean };
    store.pagerFrames = frames;
    store.pagerDone = false;
    const start = performance.now();
    let slid = false;
    let after = 0;
    const read = (time: number) => {
      const pager = document.querySelector('[data-page-pager]')?.getBoundingClientRect();
      frames.push({
        pages: [...document.querySelectorAll<HTMLElement>('[data-pager-page]')].map((page) => ({
          page: page.dataset.pagerPage ?? '',
          left: page.querySelector('[data-page-content]')?.getBoundingClientRect().left ?? 0,
        })),
        layers: [...document.querySelectorAll('[data-page-column-layer]')].map((layer) => {
          const { left, right } = layer.getBoundingClientRect();
          return { left, right };
        }),
        column: { left: pager?.left ?? 0, right: pager?.right ?? 0 },
      });
      const count = frames.at(-1)?.pages.length ?? 0;
      slid ||= count > 1;
      if (slid && count === 1) after++;
      if (after < 10 && time - start < 5000) requestAnimationFrame(read);
      else store.pagerDone = true;
    };
    requestAnimationFrame(read);
  });
  await pages(page).getByRole('link', { name: tab }).click();
  await page.waitForFunction(() => (window as unknown as { pagerDone: boolean }).pagerDone);
  return page.evaluate(() => (window as unknown as { pagerFrames: PagerFrame[] }).pagerFrames);
}

/**
 * The tapped page slides in from `side` across the page column on its spring, beside the
 * page it leaves, with nothing drawn outside the column, and then stands alone.
 */
function expectSlide(frames: PagerFrame[], to: string, side: 'left' | 'right') {
  const column = frames[0]?.column ?? { left: 0, right: 0 };
  const width = column.right - column.left;
  const arriving = frames.map((frame) => frame.pages.find(({ page }) => page === to)?.left);
  const sliding = frames.filter(
    (frame, index) =>
      frame.pages.length > 1 &&
      Math.abs((arriving[index] ?? column.left) - column.left) > 8 &&
      Math.abs((arriving[index] ?? column.left) - column.left) < width - 8,
  );
  expect(sliding.length, JSON.stringify(arriving)).toBeGreaterThan(5);
  const seen = arriving.filter((left) => left !== undefined);
  for (const [index, left] of seen.entries()) {
    const last = seen[index - 1];
    if (last === undefined) continue;
    // One way, without a jump back: the spring has no bounce.
    if (side === 'right') expect(left).toBeLessThanOrEqual(last + 1);
    else expect(left).toBeGreaterThanOrEqual(last - 1);
  }
  for (const frame of frames)
    for (const layer of frame.layers) {
      expect(layer.left).toBeGreaterThanOrEqual(column.left - 1);
      expect(layer.right).toBeLessThanOrEqual(column.right + 1);
    }
  const last = frames.at(-1);
  expect(last?.pages.map(({ page }) => page)).toEqual([to]);
  expect(Math.abs((last?.pages[0]?.left ?? 0) - column.left)).toBeLessThan(40);
}

test('a desktop slides between the pages its dock picks, beside an open tracker too', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'A phone slides the same way, and swipes too.');
  await signUp(page);
  await addTracker(page, 'Water the ferns', 7);
  await expect(heading(page, 'Pulse')).toBeVisible();
  expectSlide(await tabFrames(page, 'Trackers'), '/trackers', 'right');
  await expect(heading(page, 'Trackers')).toBeVisible();
  expectSlide(await tabFrames(page, 'Pulse'), '/', 'left');

  await openTrackerDetail(page, 'Water the ferns');
  const pane = page.locator('[data-detail-pane]');
  await expect(pane).toBeVisible();
  await settled(pane);
  // Past Trackers on the way, which slides by without stopping.
  const frames = await tabFrames(page, 'Insights');
  expectSlide(frames, '/insights', 'right');
  // The page column ends where the pane begins, which nothing sliding crosses.
  const paneLeft = (await pane.boundingBox())?.x ?? 0;
  expect(frames[0]?.column.right ?? Infinity).toBeLessThanOrEqual(paneLeft + 1);
  await expect(pane).toBeVisible();
  await expect(page).toHaveURL(/\/insights\?tracker=/);
});

/**
 * What each view transition's picture of the page it leaves shows: the page headings on screen
 * as the transition starts.
 */
async function watchTransitions(page: Page) {
  await page.evaluate(() => {
    const store = window as unknown as { leaving: string[][] };
    store.leaving = [];
    const start = document.startViewTransition.bind(document);
    document.startViewTransition = ((options: Parameters<typeof start>[0]) => {
      store.leaving.push(
        [...document.querySelectorAll('h1')]
          .filter((heading) => heading.closest('[inert]') === null)
          .map((heading) => heading.textContent ?? ''),
      );
      return start(options);
    }) as typeof start;
  });
}

test('a page another route replaces is still on screen as the transition starts', async ({
  page,
  isMobile,
}) => {
  await signUp(page);
  await expect(heading(page, 'Pulse')).toBeVisible();
  await watchTransitions(page);
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(heading(page, isMobile ? 'Appearance' : 'Settings')).toBeVisible();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(heading(page, 'Pulse')).toBeVisible();
  await page.getByRole('button', { name: 'New tracker', exact: true }).click();
  await expect(page.getByRole('form', { name: 'New tracker' })).toBeVisible();
  const leaving = await page.evaluate(() => (window as unknown as { leaving: string[][] }).leaving);
  expect(leaving).toEqual([['Pulse'], [isMobile ? 'Appearance' : 'Settings'], ['Pulse']]);
});

test('Settings has a way back to the page it was opened from', async ({ page, isMobile }) => {
  await signUp(page);
  await pages(page).getByRole('link', { name: 'Insights' }).click();
  await expect(heading(page, 'Insights')).toBeVisible();
  await page.getByRole('link', { name: 'Settings' }).click();
  // A phone names the open page of Settings, which a desktop lists beside it.
  await expect(heading(page, isMobile ? 'Appearance' : 'Settings')).toBeVisible();
  await expect(page.getByRole('button', { name: 'New tracker', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(heading(page, 'Insights')).toBeVisible();
});

test('the keyboard reaches the content, the dock and New tracker', async ({ page, isMobile }) => {
  test.skip(isMobile, 'A desktop is where the keyboard leads.');
  await signUp(page);
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: 'Skip to content' });
  await expect(skip).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#main-content')).toBeFocused();

  await pages(page).getByRole('link', { name: 'Insights' }).focus();
  await page.keyboard.press('Enter');
  await expect(heading(page, 'Insights')).toBeVisible();
  await expect(pages(page).getByRole('link', { name: 'Insights' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  // The button follows the tabs.
  await page.keyboard.press('Tab');
  const create = page.getByRole('button', { name: 'New tracker', exact: true });
  await expect(create).toBeFocused();
  await page.keyboard.press('Enter');
  const form = page.getByRole('form', { name: 'New tracker' });
  await expect(form.getByLabel('Name', { exact: true })).toBeFocused();
});

/** Where the page's title was drawn on each frame, and the middle of its row. */
type TitleFrames = {
  frames: {
    left: number;
    right: number;
    top: number;
    centre: number;
    size: number;
    scroll: number;
    bounce: number;
  }[];
  middle: number;
  width: number;
};

/** How far the page's clock moves on each frame (ms), once `clockByFrame` runs it. */
const FRAME_MS = 1000 / 60;

/**
 * Runs the page's clock by its frames, a sixtieth of a second each however long one took, and
 * sends the window `frame-drawn` before each next one is drawn. Motion keeps time by
 * `performance.now()` as its own callback runs, not by the frame's timestamp, so on a busy
 * machine neither that timestamp nor a timer after the frame says how long the title moved for.
 * Call it with nothing moving: its callback then comes before Motion's in every frame.
 */
async function clockByFrame(page: Page) {
  await page.evaluate((frameMs) => {
    let now = performance.now();
    performance.now = () => now;
    const frame = () => {
      window.dispatchEvent(new Event('frame-drawn'));
      now += frameMs;
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }, FRAME_MS);
}

/**
 * Scrolls the page to each of `tops` in turn, `apart` frames after the last, each at once as a
 * fling's last frame leaves it, or taps the title's pill, and reads where the title is drawn on
 * every frame for a second of the page's clock (`clockByFrame`).
 */
function titleFrames(page: Page, name: string, tops: number[] | 'tap', apart = 1) {
  return heading(page, name).evaluate(
    (title, { tops, apart }) =>
      new Promise<TitleFrames>((resolve) => {
        const row = title.parentElement?.parentElement?.getBoundingClientRect();
        const column = document.querySelector('[data-page-column]');
        const frames: TitleFrames['frames'] = [];
        const onFrame = () => {
          const box = title.getBoundingClientRect();
          // The first is where it was before the page moves.
          const index = frames.push({
            left: box.left,
            right: box.right,
            top: box.top,
            centre: box.left + box.width / 2,
            size: Number.parseFloat(getComputedStyle(title).fontSize),
            scroll: window.scrollY,
            bounce: column ? Number.parseFloat(getComputedStyle(column).top) || 0 : 0,
          });
          if (tops === 'tap') {
            if (index === 1) title.parentElement?.querySelector('button')?.click();
          } else {
            const top = tops[(index - 1) / apart];
            if (top !== undefined) window.scrollTo({ top, behavior: 'instant' });
          }
          if (index <= 60) return;
          window.removeEventListener('frame-drawn', onFrame);
          resolve({
            frames,
            middle: row ? row.left + row.width / 2 : 0,
            width: window.innerWidth,
          });
        };
        window.addEventListener('frame-drawn', onFrame);
      }),
    { tops, apart },
  );
}

/** The title stays on the screen, never passes the middle of its row and never jumps. */
function expectSmooth({ frames, middle, width }: TitleFrames) {
  for (const [index, frame] of frames.entries()) {
    expect(frame.right - frame.left).toBeGreaterThan(0);
    expect(frame.left).toBeGreaterThanOrEqual(0);
    expect(frame.right).toBeLessThanOrEqual(width);
    // Its spring overshoots by a pixel or two; pixels and percent mixed in its offset carried
    // it past by half of what it grows by, 20 px for Pulse and much more for longer titles.
    expect(frame.centre).toBeLessThanOrEqual(middle + 6);
    const last = frames[index - 1];
    if (!last) continue;
    // Until it is a pill, the title rides the page's first 20 px of scroll, and always its
    // bounce off the top, a frame after the page reports them...
    const before = frames[index - 2] ?? last;
    const riding = (scroll: number) => Math.min(Math.max(scroll, 0), 20);
    const ride =
      (before.size > 18 ? Math.abs(riding(frame.scroll) - riding(before.scroll)) : 0) +
      Math.abs(Math.max(frame.bounce, 0) - Math.max(before.bounce, 0));
    // ...and otherwise moves only by its spring, well under a pixel a millisecond. A pill
    // leaving the corner as the page reached the top used to drop 20 px in one frame.
    const moved = Math.max(Math.abs(frame.top - last.top) - ride, 0);
    expect(moved / FRAME_MS, `frame ${index}: ${JSON.stringify([last, frame])}`).toBeLessThan(0.8);
  }
}

test('the title turns into its pill and back without jumping', async ({ page }) => {
  await signUp(page);
  await pages(page).getByRole('link', { name: 'Trackers' }).click();
  await settled(heading(page, 'Trackers'));
  // Room to scroll on a page with nothing on it yet.
  await page.evaluate(() => {
    const room = document.createElement('div');
    room.style.height = '3000px';
    document.body.append(room);
  });
  await clockByFrame(page);
  const scrollToTop = page.getByRole('button', { name: 'Scroll to top' });
  const leave = async (tops: number[] | 'tap', apart?: number) => {
    expectSmooth(await titleFrames(page, 'Trackers', tops, apart));
  };
  // Into the corner and back at once, as a fling down and back up leaves it.
  await leave([400]);
  await expect(scrollToTop).toBeEnabled();
  await leave([0]);
  await expect(scrollToTop).toBeDisabled();
  // Turned back halfway, and again, before the springs settle.
  await leave([400, 0, 400], 7);
  await leave([0, 400, 0], 7);
  await expect(scrollToTop).toBeDisabled();
  // A slow scroll back over the edge, a few pixels a frame.
  await leave([400]);
  await leave(Array.from({ length: 30 }, (_, step) => 60 - 2 * step));
  // The pill's own way back to the top.
  await leave([1200]);
  await leave('tap');
  await expect(scrollToTop).toBeDisabled();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

/** Where the top blur and the page's title are drawn, and whether the blur is in. */
const topEdges = (page: Page) =>
  page.evaluate(() => {
    const box = (selector: string) => {
      const rect = document.querySelector(selector)?.getBoundingClientRect();
      return rect ? { left: rect.left, right: rect.right } : null;
    };
    const blur = document.querySelector('[data-page-top-blur]');
    return {
      viewport: document.documentElement.clientWidth,
      blur: box('[data-page-top-blur]'),
      blurs: document.querySelectorAll('.page-top-blur').length,
      opacity: blur ? Number(getComputedStyle(blur).opacity) : null,
      column: box('[data-pager-page]:not([inert]) [data-page-column-layer]'),
      title: box('[data-pager-page]:not([inert]) [data-page-header] h1'),
      pane: box('[data-detail-pane]'),
      // The filter panel comes after the blur at the same z-index, so it sits over it.
      panelOver: (() => {
        const panel = document.querySelector('[data-catalog-filter-panel]');
        return panel && blur
          ? Boolean(blur.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING)
          : null;
      })(),
    };
  });

test("the top blur spans the screen beside the dock, the filter panel and a tracker's pane", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'A phone has neither the side dock nor the pane beside the page.');
  await page.setViewportSize({ width: 1280, height: 800 });
  await signUp(page);
  await page.evaluate(async () => {
    const { createTracker } = await import(/* @vite-ignore */ '/src/lib/trackers.ts');
    for (let day = 1; day <= 12; day++)
      createTracker(
        { scheduleType: 'relative', schedule: { every: day, unit: 'day' }, name: `Chore ${day}` },
        null,
      );
  });
  await openTrackers(page);
  await openTrackerDetail(page, 'Chore 1');
  await settled(page.locator('[data-detail-pane]'));
  await page.mouse.move(400, 400);
  await page.mouse.wheel(0, 600);
  await expect.poll(async () => (await topEdges(page)).opacity).toBe(1);
  const split = await topEdges(page);
  // One blur, edge to edge, under the dock and the pane alike.
  expect(split.blurs).toBe(1);
  expect(split.blur).toEqual({ left: 0, right: split.viewport });
  // The header's controls still keep to the column, between the dock and the pane.
  expect(split.column?.left).toBeGreaterThan(0);
  // `--detail-pane` is whole pixels; the pane's edge need not be.
  expect(split.column?.right).toBeLessThanOrEqual((split.pane?.left ?? 0) + 1);
  expect(split.title?.left).toBeGreaterThanOrEqual(split.column?.left ?? Infinity);
  expect(split.title?.right).toBeLessThanOrEqual(split.column?.right ?? 0);

  await page.keyboard.press('Escape');
  await expect(page.locator('[data-detail-pane]')).toHaveCount(0);
  await page.getByRole('button', { name: /^Search and filter/ }).click();
  await expect(page.locator('[data-catalog-filter-panel]')).toBeVisible();
  const filtered = await topEdges(page);
  expect(filtered.blur).toEqual({ left: 0, right: filtered.viewport });
  expect(filtered.panelOver).toBe(true);

  // Back at the top, it goes as the title comes back.
  await page.mouse.move(800, 400);
  await page.mouse.wheel(0, -2000);
  await expect.poll(async () => (await topEdges(page)).opacity).toBe(0);
});

for (const reducedMotion of ['no-preference', 'reduce'] as const)
  test(`the dock leaves and returns with the scroll, motion: ${reducedMotion}`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion });
    await signUp(page);
    await page.setViewportSize({ width: 412, height: 915 });
    await page.goto('/insights');
    await expect(heading(page, 'Insights')).toBeVisible();
    await page.evaluate(() => {
      document.body.style.minHeight = '3000px';
    });
    const dock = page.locator('[data-dock]');
    const scrollTo = (top: number) =>
      page.evaluate((top) => window.scrollTo({ top, behavior: 'instant' }), top);
    await expect(dock).toBeInViewport();
    await scrollTo(400);
    await expect(dock).not.toBeInViewport();
    await scrollTo(200);
    await expect(dock).toBeInViewport();
    await scrollTo(600);
    await expect(dock).not.toBeInViewport();
    await scrollTo(0);
    await expect(dock).toBeInViewport();
  });
