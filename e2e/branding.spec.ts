import { expect, type Locator, type Page, test } from './fixtures';
import { signUp } from './helpers';

/** The contrast of an element's text against its own fill, or of its text or fill with the page. */
async function contrast(
  locator: Locator,
  surface: 'self' | 'page',
  ink: 'color' | 'backgroundColor' = 'color',
) {
  return locator.evaluate(
    (element, { surface, ink }) => {
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d')!;
      const luminance = (color: string) => {
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
        const [r, g, b] = [...context.getImageData(0, 0, 1, 1).data].slice(0, 3).map((channel) => {
          const value = channel / 255;
          return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
        });
        return r! * 0.2126 + g! * 0.7152 + b! * 0.0722;
      };
      const foreground = luminance(getComputedStyle(element)[ink]);
      const background = luminance(
        getComputedStyle(surface === 'self' ? element : document.body).backgroundColor,
      );
      return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
    },
    { surface, ink },
  );
}

const loaded = (image: Locator) =>
  image.evaluate(
    (element) =>
      element instanceof HTMLImageElement && element.complete && element.naturalWidth > 0,
  );

/**
 * Waits until each chosen option's indicator has slid under it and the colors have finished
 * changing, so a screenshot shows the settled page rather than a frame of the transition.
 */
async function settle(page: Page, chosen: string[]) {
  for (const name of chosen) {
    const button = page.getByRole('button', { name, exact: true });
    await expect
      .poll(() =>
        button.evaluate((element) => {
          const indicator = element.querySelector('span[aria-hidden]');
          const a = indicator?.getBoundingClientRect();
          const b = element.getBoundingClientRect();
          return a ? Math.abs(a.left - b.left) + Math.abs(a.width - b.width) : Infinity;
        }),
      )
      .toBeLessThan(0.5);
  }
  await page.evaluate(async () => {
    getComputedStyle(document.body).color;
    await Promise.allSettled(document.getAnimations().map((animation) => animation.finished));
  });
}

const iconLinks = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('link[rel="icon"], link[rel="apple-touch-icon"]')].map((link) =>
      link.getAttribute('href'),
    ),
  );

for (const theme of ['light', 'dark'] as const) {
  test(`sign-in shows the lockup and readable cobalt accents in the ${theme} theme`, async ({
    page,
  }, info) => {
    // The stored preference wins over the OS, so emulate the other scheme.
    await page.emulateMedia({ colorScheme: theme === 'light' ? 'dark' : 'light' });
    await page.addInitScript((theme) => {
      localStorage.setItem('bounce-theme', JSON.stringify(theme));
    }, theme);
    await page.goto('/login');
    const brand = page.getByRole('img', { name: 'Bounce', exact: true });
    await expect(brand).toHaveCount(1);
    await expect(page.getByRole('heading', { name: 'Bounce', exact: true })).toBeVisible();
    // Lettering inks the opposite of the surface; a 48 px icon is the small tier.
    await expect(brand).toHaveAttribute(
      'src',
      `/wordmarks/bounce-lockup-horizontal-stable-${theme === 'light' ? 'dark' : 'light'}-small.svg`,
    );
    await expect.poll(() => loaded(brand)).toBe(true);
    // The development stack is the dev channel, so its favicons are dev's.
    expect(await iconLinks(page)).toEqual([
      '/dev/favicon.ico',
      '/dev/favicon-mark.svg',
      '/dev/apple-touch-icon.png',
    ]);

    const primary = page.getByRole('button', { name: 'Sign in', exact: true });
    const link = page.getByRole('button', { name: 'Need an account? Sign up' });
    expect(await contrast(primary, 'self')).toBeGreaterThanOrEqual(4.5);
    expect(await contrast(link, 'page')).toBeGreaterThanOrEqual(4.5);
    await page.screenshot({ path: info.outputPath(`login-${theme}.png`) });
  });
}

test('a dev build switches its app icon from Appearance and keeps it over a reload', async ({
  page,
}, info) => {
  await signUp(page);
  // The header carries the stable lockup, whatever the build.
  await expect(page.getByRole('img', { name: 'Bounce', exact: true }).first()).toHaveAttribute(
    'src',
    /^\/wordmarks\/bounce-lockup-horizontal-stable-(dark|light)-micro\.svg$/,
  );
  await page.goto('/settings/appearance');
  const section = page.getByRole('region', { name: 'App icon' });
  for (const name of ['Stable', 'Preview', 'Dev'])
    await expect(section.getByRole('button', { name, exact: true })).toBeVisible();
  await expect(section.getByRole('button', { name: 'Dev', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const preview = section.getByRole('img');
  await expect(preview).toHaveAttribute('src', '/dev/pwa-512x512.png');
  await expect.poll(() => loaded(preview)).toBe(true);
  // Where the service worker reads the icon its reminder notifications show.
  const notificationIcon = () =>
    page.evaluate(() =>
      import('/src/lib/notifications.ts').then((m) => m.rememberedNotificationIcon()),
    );
  await expect.poll(notificationIcon).toBe('dev');

  await section.getByRole('button', { name: 'Stable', exact: true }).click();
  await expect(preview).toHaveAttribute('src', '/pwa-512x512.png');
  await expect(preview).toHaveAccessibleName('Stable app icon');
  await expect.poll(notificationIcon).toBe('stable');
  expect(await iconLinks(page)).toEqual([
    '/favicon.ico',
    '/favicon-mark.svg',
    '/apple-touch-icon.png',
  ]);

  await page.reload();
  await expect(section.getByRole('button', { name: 'Stable', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect(await iconLinks(page)).toEqual([
    '/favicon.ico',
    '/favicon-mark.svg',
    '/apple-touch-icon.png',
  ]);

  await section.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(preview).toHaveAttribute('src', '/preview/pwa-512x512.png');
  await expect.poll(() => loaded(preview)).toBe(true);
  await expect.poll(notificationIcon).toBe('preview');
  for (const theme of ['Light', 'Dark']) {
    await page.getByRole('button', { name: theme, exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme.toLowerCase());
    await settle(page, [theme, 'Preview']);
    // The page is darker than any track in the dark theme, so a chosen option well clear of it is
    // the lighter fill, not the card's or the page's own.
    if (theme === 'Dark')
      for (const name of [theme, 'Preview', 'Automatic']) {
        const chosen = page
          .getByRole('button', { name, exact: true, pressed: true })
          .locator('span[aria-hidden]');
        expect(await contrast(chosen, 'page', 'backgroundColor')).toBeGreaterThanOrEqual(1.5);
        expect(await contrast(chosen, 'self')).toBeGreaterThanOrEqual(4.5);
      }
    await page.screenshot({ path: info.outputPath(`appearance-${theme.toLowerCase()}.png`) });
  }
});
