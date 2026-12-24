import { expect, type Page, test } from './fixtures';
import { openTrackerDetail, openTrackers, settled, signUp } from './helpers';

/**
 * A tracker's pane opening and closing beside the page (`lib/splitView.ts`): the page column takes
 * its new width at once, and everything on the page glides to its new place with the pane rather
 * than jumping there, Catch's and Throw's split view.
 */

/** Trackers on Pulse and in the catalog, made on the device, and one deleted. */
async function seedTrackers(page: Page) {
  await page.evaluate(async () => {
    const { createTracker, deleteTracker } = await import(
      /* @vite-ignore */ '/src/lib/trackers.ts'
    );
    const every = (days: number) => ({
      scheduleType: 'relative' as const,
      schedule: { every: days, unit: 'day' as const },
    });
    createTracker({ ...every(7), name: 'Water the ferns' }, null);
    createTracker({ ...every(14), name: 'Wash the bed sheets on the big line outside' }, null);
    createTracker({ ...every(30), name: 'Descale the kettle' }, null);
    deleteTracker(createTracker({ ...every(90), name: 'Wax the car' }, null));
  });
}

type Box = { left: number; right: number; top: number; width: number };
/** `at` is when it was read (ms), which says how long the frame took. */
type Frame = { at: number; pane: number; boxes: Record<string, Box | null> };
/** How many frames the pane was seen moving in. */
const paneSteps = (frames: Frame[]) =>
  frames.filter(
    (frame, index) => index > 0 && Math.abs(frame.pane - (frames[index - 1]?.pane ?? 0)) > 0.5,
  ).length;

/**
 * Reads, frame by frame from before `act` until the pane has stood still for a while, where the
 * elements `targets` names are drawn (by a selector, within the page on screen) and where the
 * pane's left edge is.
 */
async function splitFrames(page: Page, targets: Record<string, string>, act: () => Promise<void>) {
  await page.evaluate((targets) => {
    const store = window as unknown as { splitFrames: Frame[]; splitDone: boolean };
    store.splitFrames = [];
    store.splitDone = false;
    const start = performance.now();
    let still = 0;
    let moved = false;
    const read = (time: number) => {
      const root = document.querySelector('[data-pager-page]:not([inert])') ?? document;
      const boxes: Record<string, Box | null> = {};
      for (const [name, selector] of Object.entries(targets)) {
        const element = name.startsWith('header')
          ? document.querySelector(selector)
          : root.querySelector(selector);
        const rect = element?.getBoundingClientRect();
        boxes[name] = rect
          ? { left: rect.left, right: rect.right, top: rect.top, width: rect.width }
          : null;
      }
      const pane = document.querySelector('[data-detail-pane]')?.getBoundingClientRect();
      const frame = {
        at: performance.now(),
        pane: pane ? pane.left : window.innerWidth,
        boxes,
      };
      const last = store.splitFrames.at(-1);
      store.splitFrames.push(frame);
      if (last && Math.abs(last.pane - frame.pane) > 0.5) {
        moved = true;
        still = 0;
      } else if (moved) {
        still++;
      }
      if (still < 15 && time - start < 5000) requestAnimationFrame(read);
      else store.splitDone = true;
    };
    requestAnimationFrame(read);
  }, targets);
  await act();
  await page.waitForFunction(() => (window as unknown as { splitDone: boolean }).splitDone);
  return page.evaluate(() => (window as unknown as { splitFrames: Frame[] }).splitFrames);
}

/**
 * The most of its way that anything on the page can cover in `ms`, from 0 to 1: the cards' spring
 * (`springs.smooth` in `lib/motion.ts`, the quickest here) over its fastest stretch, worked out as
 * Motion does.
 */
function springReach(ms: number) {
  const visualDuration = 400;
  const damping = 1 - 0.15;
  const frequency = (2 * Math.PI) / (visualDuration * 1.2);
  const ringing = frequency * Math.sqrt(1 - damping ** 2);
  const progress = (time: number) =>
    time <= 0
      ? 0
      : 1 -
        Math.exp(-damping * frequency * time) *
          (Math.cos(ringing * time) + ((damping * frequency) / ringing) * Math.sin(ringing * time));
  let most = 0;
  for (let from = -ms; from < visualDuration; from += 4) {
    most = Math.max(most, progress(from + ms) - progress(from));
  }
  return most;
}

/** Movement too small to see as a jump, in pixels. */
const SLIGHT = 4;

/**
 * Every element moves to its new place a step at a time, and nothing spills under the pane's edge
 * (`within`, for what stays in the page). Springs keep time, so on a busy machine a slow frame
 * carries a card further: a step is judged by how far the spring can go in the time it took. That
 * would excuse a jump in a very long frame, and the longest is the one that mounts the pane, so
 * nothing may move before the pane does.
 */
function expectGlide(frames: Frame[], within: string[], atOnce: string[] = []) {
  // The pane was seen on its way, so the page had frames in which to jump.
  expect(paneSteps(frames), 'frames with the pane moving').toBeGreaterThanOrEqual(3);
  const paneMoves = frames.findIndex(({ pane }) => Math.abs(pane - (frames[0]?.pane ?? 0)) > 0.5);
  const names = Object.keys(frames[0]?.boxes ?? {});
  for (const name of names) {
    const drawn = frames.flatMap(({ at, boxes }, index) => {
      const box = boxes[name];
      return box ? [{ at, box, early: index < paneMoves }] : [];
    });
    const first = drawn[0]?.box;
    const last = drawn.at(-1)?.box;
    expect(first, `${name} is drawn`).toBeTruthy();
    if (!first || !last) continue;
    // A gallery's box takes its new width at once, which its cards spring to.
    for (const side of atOnce.includes(name)
      ? (['left', 'top'] as const)
      : (['left', 'width', 'top'] as const)) {
      const distance = Math.abs(last[side] - first[side]);
      const path = JSON.stringify(drawn.map(({ box }) => Math.round(box[side])));
      drawn.forEach(({ at, box, early }, index) => {
        const previous = drawn[index - 1];
        if (!previous) return;
        if (early) {
          expect(
            Math.abs(box[side] - first[side]),
            `${name}'s ${side} waits for the pane: ${path}`,
          ).toBeLessThanOrEqual(SLIGHT);
        }
        const step = Math.abs(box[side] - previous.box[side]);
        if (step <= SLIGHT) return;
        // A frame may be read before or after Motion has drawn it, so a step can hold the movement
        // of the frame before it too.
        const took = at - (drawn[index - 2] ?? previous).at;
        expect(
          step,
          `${name}'s ${side} moves ${distance}px, ${step}px of it within ${Math.round(took)}ms: ${path}`,
        ).toBeLessThanOrEqual(Math.max(SLIGHT, distance * springReach(took)));
      });
    }
  }
  for (const frame of frames) {
    for (const name of within) {
      const box = frame.boxes[name];
      if (box) expect(box.right, `${name} beside the pane`).toBeLessThanOrEqual(frame.pane + 1);
    }
  }
}

/** Nothing on the page is left moved once the pane has come or gone. */
async function expectAtRest(page: Page) {
  const body = page.locator('[data-pager-page]:not([inert]) [data-page-body]');
  await expect(body).toHaveCSS('translate', 'none');
  expect(await body.evaluate((element) => element.style.width)).toBe('');
}

const sizes = [
  // Wide enough to split, narrower than a desktop: the page is its phone width, with no side dock.
  { width: 740, height: 800 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
];

for (const size of sizes) {
  test(`Pulse glides beside a tracker's pane at ${size.width}px, opening and closing`, async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'A phone covers the page with the tracker instead.');
    await page.setViewportSize(size);
    await signUp(page);
    await seedTrackers(page);
    const card = page.locator('[data-pulse-canvas] [data-masonry="card"]', {
      hasText: 'Water the ferns',
    });
    await expect(card).toBeVisible();
    await settled(card);
    // A gallery page, as the catalog is: its masonry springs its cards to the new width.
    const targets = {
      body: '[data-page-body]',
      // Its heading spans the canvas, as the catalog's do; its count moves with it.
      section: '[data-masonry="heading"] h2 > span',
      card: '[data-masonry="card"]',
      header: '[data-pager-page]:not([inert]) [data-page-header] h1',
    };
    const open = await splitFrames(page, targets, () => openTrackerDetail(page, 'Water the ferns'));
    expectGlide(open, ['card', 'section'], ['body']);
    await expectAtRest(page);
    await expect(page.locator('[data-detail-pane]')).toBeVisible();

    const close = await splitFrames(page, targets, () =>
      page
        .locator('[data-detail-pane]')
        .getByRole('button', { name: 'Close', exact: true })
        .click(),
    );
    expectGlide(close, ['card', 'section'], ['body']);
    await expect(page.locator('[data-detail-pane]')).toBeHidden();
    await expectAtRest(page);
  });
}

for (const size of sizes) {
  test(`the Trackers catalog glides beside a tracker's pane at ${size.width}px`, async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'A phone covers the page with the tracker instead.');
    await page.setViewportSize(size);
    await signUp(page);
    await openTrackers(page);
    await seedTrackers(page);
    const card = page.locator('[data-catalog-canvas] [data-masonry="card"]', {
      hasText: 'Water the ferns',
    });
    await expect(card).toBeVisible();
    await settled(card);
    const targets = {
      body: '[data-page-body]',
      heading: '[data-masonry="heading"] h2 > span',
      card: '[data-masonry="card"]',
      deleted: 'section:has(> h2 [aria-expanded])',
      header: '[data-pager-page]:not([inert]) [data-page-header] h1',
    };
    const open = await splitFrames(page, targets, () => openTrackerDetail(page, 'Water the ferns'));
    expectGlide(open, ['card', 'heading', 'deleted'], ['body']);
    await expectAtRest(page);

    const close = await splitFrames(page, targets, () =>
      page
        .locator('[data-detail-pane]')
        .getByRole('button', { name: 'Close', exact: true })
        .click(),
    );
    expectGlide(close, ['card', 'heading', 'deleted'], ['body']);
    await expectAtRest(page);
  });
}

test('the catalog turns back with the pane when it closes as it opens', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'A phone covers the page with the tracker instead.');
  await page.setViewportSize({ width: 1280, height: 800 });
  await signUp(page);
  await openTrackers(page);
  await seedTrackers(page);
  const card = page.locator('[data-catalog-canvas] [data-masonry="card"]', {
    hasText: 'Water the ferns',
  });
  await expect(card).toBeVisible();
  await settled(card);
  const targets = {
    card: '[data-masonry="card"]',
    deleted: 'section:has(> h2 [aria-expanded])',
  };
  // Closed again before the catalog has settled, as quickly as a window dragged across.
  const frames = await splitFrames(page, targets, async () => {
    await openTrackerDetail(page, 'Water the ferns');
    await page.waitForTimeout(60);
    await page.keyboard.press('Escape');
  });
  // Deleted keeps below the cards as they turn back, rather than jumping ahead of them.
  for (const frame of frames) {
    const { card, deleted } = frame.boxes;
    if (card && deleted) expect(deleted.top).toBeGreaterThan(card.top);
  }
  const tops = frames.flatMap((frame) => (frame.boxes.deleted ? [frame.boxes.deleted.top] : []));
  const steps = tops.slice(1).map((top, index) => Math.abs(top - (tops[index] ?? top)));
  const distance = Math.max(...tops) - Math.min(...tops);
  expect(Math.max(0, ...steps), JSON.stringify(tops.map(Math.round))).toBeLessThanOrEqual(
    // A spring turned back moves fast, so a dropped frame can carry a good share of the way; a
    // jump carries all of it.
    Math.max(4, distance * 0.75),
  );
  await expect(page.locator('[data-detail-pane]')).toBeHidden();
  await expectAtRest(page);
});

test('the page takes its place beside the pane at once under reduced motion', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'A phone covers the page with the tracker instead.');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1280, height: 800 });
  await signUp(page);
  await seedTrackers(page);
  await expect(
    page.locator('[data-pulse-canvas] [data-masonry="card"]', { hasText: 'Water the ferns' }),
  ).toBeVisible();
  const open = await splitFrames(page, { body: '[data-page-body]' }, () =>
    openTrackerDetail(page, 'Water the ferns'),
  );
  // The pane stands in place, and the page beside it, in the frame it opens.
  const lefts = new Set(open.map((frame) => Math.round(frame.boxes.body?.left ?? 0)));
  const widths = new Set(open.map((frame) => Math.round(frame.boxes.body?.width ?? 0)));
  expect(lefts.size, JSON.stringify([...lefts])).toBeLessThanOrEqual(2);
  expect(widths.size, JSON.stringify([...widths])).toBeLessThanOrEqual(2);
  await expectAtRest(page);
});
