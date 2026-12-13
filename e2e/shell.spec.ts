import { expect, type Page, test } from '@playwright/test';
import { addTracker, settled, signUp, tracker } from './helpers';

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
    time: number;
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

/**
 * Scrolls the page to each of `tops` in turn, `apart` ms after the last, each at once as a
 * fling's last frame leaves it, or taps the title's pill, and reads where the title is drawn on
 * every frame for a second.
 */
function titleFrames(page: Page, name: string, tops: number[] | 'tap', apart = 0) {
  return heading(page, name).evaluate(
    (title, { tops, apart }) =>
      new Promise<TitleFrames>((resolve) => {
        const row = title.parentElement?.parentElement?.getBoundingClientRect();
        const column = document.querySelector('[data-page-column]');
        const frames: TitleFrames['frames'] = [];
        const start = performance.now();
        const read = (time: number) => {
          const box = title.getBoundingClientRect();
          frames.push({
            time: time - start,
            left: box.left,
            right: box.right,
            top: box.top,
            centre: box.left + box.width / 2,
            size: Number.parseFloat(getComputedStyle(title).fontSize),
            scroll: window.scrollY,
            bounce: column ? Number.parseFloat(getComputedStyle(column).top) || 0 : 0,
          });
        };
        // Read once every animation of the frame has had its turn, whichever ran first.
        const sample = (time: number) =>
          setTimeout(() => {
            read(time);
            if (time - start < 1000) requestAnimationFrame(sample);
            else
              resolve({
                frames,
                middle: row ? row.left + row.width / 2 : 0,
                width: window.innerWidth,
              });
          });
        // Where it was before the page moves.
        read(start);
        if (tops === 'tap') title.parentElement?.querySelector('button')?.click();
        else
          for (const [index, top] of tops.entries())
            setTimeout(() => window.scrollTo({ top, behavior: 'instant' }), index * apart);
        requestAnimationFrame(sample);
      }),
    { tops, apart },
  );
}

/** The title stays on the screen, never passes the middle of its row and never jumps. */
function expectSmooth({ frames, middle, width }: TitleFrames) {
  expect(frames.length).toBeGreaterThan(10);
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
    const elapsed = Math.max(frame.time - last.time, 1000 / 60);
    const moved = Math.max(Math.abs(frame.top - last.top) - ride, 0);
    expect(moved / elapsed, `frame ${index}: ${JSON.stringify([last, frame])}`).toBeLessThan(0.8);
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
  await leave([400, 0, 400], 120);
  await leave([0, 400, 0], 120);
  await expect(scrollToTop).toBeDisabled();
  // A slow scroll back over the edge, a few pixels a frame.
  await leave([400]);
  await leave(
    Array.from({ length: 30 }, (_, step) => 60 - 2 * step),
    16,
  );
  // The pill's own way back to the top.
  await leave([1200]);
  await leave('tap');
  await expect(scrollToTop).toBeDisabled();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});
