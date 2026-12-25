import { expect, type Page, test } from './fixtures';
import {
  addTracker,
  dockPanel,
  openAppearance,
  openTrackerDetail,
  signUp,
  trackerDetail,
} from './helpers';

test.beforeEach(({ isMobile }) => {
  test.skip(!isMobile, 'Only a phone pulls a page or a tracker away.');
});

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name });
const toast = (page: Page, text: string | RegExp) =>
  page.locator('[data-sonner-toast]').filter({ hasText: text });

/**
 * A finger pulling down from a point on the screen, given as fractions of it, as Android sends
 * it: small steps first, so the page claims the touch before Chrome starts a scroll of its own.
 * A pause before lifting keeps it a pull rather than a fling.
 */
async function pull(page: Page, dy: number, at = { x: 0.5, y: 0.5 }) {
  const viewport = page.viewportSize() ?? { width: 412, height: 915 };
  const x = viewport.width * at.x;
  const from = viewport.height * at.y;
  // A page transition draws over the screen until it ends, and takes no touches meanwhile.
  await expect
    .poll(() =>
      page.evaluate(
        ([px, py]) => document.elementFromPoint(px, py) !== document.documentElement,
        [x, from],
      ),
    )
    .toBe(true);
  const session = await page.context().newCDPSession(page);
  let timestamp = Date.now() / 1000;
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', y?: number) =>
    session.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: y === undefined ? [] : [{ x, y, id: 1 }],
      timestamp,
    });
  await send('touchStart', from);
  for (const fraction of [0.03, 0.06, 0.1, 0.2, 0.4, 0.6, 0.8, 1]) {
    timestamp += 0.016;
    await send('touchMove', from + dy * fraction);
  }
  await page.waitForTimeout(110);
  timestamp += 0.11;
  await send('touchEnd');
  await session.detach();
}

test('a tracker over the screen pulls away, but not while its dock has a panel open', async ({
  page,
}) => {
  await signUp(page);
  await addTracker(page, 'Smoke alarm', 180);
  await openTrackerDetail(page, 'Smoke alarm');
  const detail = trackerDetail(page, 'Smoke alarm');
  await expect(detail).toBeVisible();
  // The view grows out of its card. Until it covers the point, a pull there lands on the dimmed
  // page behind it and moves nothing, so the short pull below would pass without being one.
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          !!document
            .elementFromPoint(window.innerWidth * 0.5, window.innerHeight * 0.6)
            ?.closest('[data-tracker-scroll]'),
      ),
    )
    .toBe(true);

  // A short pull springs back.
  await pull(page, 60, { x: 0.5, y: 0.6 });
  await expect(detail).toBeVisible();
  await expect(page).toHaveURL(/tracker=/);

  // A panel stays where it is: the pull that would close the view folds it first.
  await detail.getByRole('button', { name: 'Tags', exact: true }).click();
  await expect(dockPanel(detail, 'Tags')).toBeVisible();
  await pull(page, 320, { x: 0.5, y: 0.3 });
  await expect(dockPanel(detail, 'Tags')).toBeHidden();
  await expect(detail).toBeVisible();

  await pull(page, 320, { x: 0.5, y: 0.6 });
  await expect(detail).toBeHidden();
  await expect(page).not.toHaveURL(/tracker=/);
  await expect(heading(page, 'Pulse')).toBeVisible();
});

test('Settings pulls away to the page it was opened from, title and dock with it', async ({
  page,
}) => {
  await signUp(page);
  await openAppearance(page);
  await expect(heading(page, 'Appearance')).toBeVisible();
  await pull(page, 320, { x: 0.5, y: 0.12 });
  await expect(page).not.toHaveURL(/\/settings\//);
  await expect(heading(page, 'Pulse')).toBeVisible();
});

test('the new tracker page pulls away as Cancel leaves it, with Undo', async ({ page }) => {
  await signUp(page);
  await page.getByRole('button', { name: 'New tracker', exact: true }).click();
  const form = page.getByRole('form', { name: 'New tracker' });
  await form.getByLabel('Name', { exact: true }).fill('Gutters');
  // Above the field: the field keeps its own touches.
  await pull(page, 320, { x: 0.5, y: 0.12 });
  await expect(form).toBeHidden();
  await expect(heading(page, 'Pulse')).toBeVisible();

  await toast(page, 'Discarded “Gutters”.').getByRole('button', { name: 'Undo' }).click();
  await expect(form.getByLabel('Name', { exact: true })).toHaveValue('Gutters');
});
