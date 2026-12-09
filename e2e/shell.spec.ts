import { expect, type Page, test } from '@playwright/test';
import { addTracker, signUp, tracker } from './helpers';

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
