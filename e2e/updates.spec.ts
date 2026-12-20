import { expect, type Page, test } from '@playwright/test';
import { API_PROTOCOL_VERSION } from '../packages/shared/src/protocol.ts';
import { addTag, keepWorkingOffline, signUp, syncStatus, tag } from './helpers';

const current = '00000000-0000-4000-8000-000000000001';
const newer = '00000000-0000-4000-8000-000000000002';

/** Looks for updates as the app does when it opens and when it is returned to. */
const check = (page: Page) =>
  page.evaluate(async () => {
    const { checkForUpdates } = await import(/* @vite-ignore */ '/src/lib/updates.ts');
    await checkForUpdates();
  });

test('a web update is offered for a build that differs, and waits after Later', async ({
  page,
  isMobile,
}) => {
  let deployed: unknown = { id: current };
  // Vite normally disables production update checks. Enable the unchanged production logic
  // against controlled metadata; `production-offline.mjs` covers the service worker.
  await page.route('**/src/lib/webUpdates.ts*', async (route) => {
    const response = await route.fetch();
    const body = (await response.text())
      .replace(/"BOUNCE_WEB_BUILD": "false"/, '"BOUNCE_WEB_BUILD": "true"')
      .replace(/"BOUNCE_BUILD_ID": "[^"]+"/, `"BOUNCE_BUILD_ID": "${current}"`);
    await route.fulfill({ response, body });
  });
  await page.route('**/build.json?*', (route) => route.fulfill({ json: deployed }));
  await page.route('**/sw.js', (route) =>
    route.fulfill({ contentType: 'application/javascript', body: '' }),
  );
  await signUp(page);
  const prompt = page.getByRole('dialog', { name: 'App update available' });
  await check(page);
  await expect(prompt).toHaveCount(0);
  deployed = { invalid: true };
  await check(page);
  await expect(prompt).toHaveCount(0);

  deployed = { id: newer };
  await check(page);
  await expect(prompt).toBeVisible();
  await prompt.getByRole('button', { name: 'Later' }).click();
  await expect(prompt).toHaveCount(0);
  await check(page);
  await expect(prompt).toHaveCount(0);

  // The ways into Settings mark the waiting build, and its Update page still offers it.
  const settings = page.getByRole('link', { name: 'Settings', exact: true });
  await expect(settings).toHaveAttribute('aria-description', 'Update available');
  await expect(settings.locator('[data-update-dot]')).toBeVisible();
  await settings.click();
  await expect(page).toHaveURL(/\/settings\/appearance$/);
  if (isMobile) {
    const selector = page.getByRole('button', { name: 'Settings page: Appearance' });
    await expect(selector).toHaveAttribute('aria-description', 'Update available');
    await selector.click();
  }
  const update = page
    .getByRole('navigation', { name: 'Settings pages' })
    .getByRole(isMobile ? 'button' : 'link', { name: 'Update', exact: true });
  await expect(update).toHaveAttribute('aria-description', 'Update available');
  await expect(update.locator('[data-update-dot]')).toBeVisible();
  await update.click();
  await expect(page).toHaveURL(/\/settings\/update$/);
  await expect(page.getByRole('button', { name: 'Reload to update' })).toBeVisible();
});

test('Settings › Update names the server’s release and lists its channel’s', async ({ page }) => {
  await signUp(page);
  await page.goto('/settings/update');
  // A development server has no release, and nothing to list.
  const server = page.getByText('Server version').locator('..').locator('..');
  await expect(server).toContainText('Development channel');
  await expect(server).toContainText('Development');
  await expect(page.getByRole('heading', { name: /releases$/ })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'GitHub releases' })).toHaveAttribute(
    'href',
    'https://github.com/iiloni/bounce/releases',
  );

  await page.route('**/api/updates', (route) =>
    route.fulfill({ json: { version: '1.2.0-preview', channel: 'preview' } }),
  );
  await page.route('**/api/updates/releases', (route) =>
    route.fulfill({
      json: {
        channel: 'preview',
        releases: [
          {
            version: '1.2.0-preview',
            name: 'Bounce 1.2.0-preview',
            publishedAt: '2026-11-20T09:00:00Z',
          },
        ],
      },
    }),
  );
  await page.getByRole('button', { name: 'Check for updates' }).click();
  await expect(server).toContainText('1.2.0-preview');
  await expect(server).toContainText('Preview channel');
  await expect(page.getByRole('heading', { name: 'Preview releases' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Bounce 1\.2\.0-preview/ })).toHaveAttribute(
    'href',
    'https://github.com/iiloni/bounce/releases/tag/v1.2.0-preview',
  );
  // A browser reloads into the server's build; it has no app to install.
  await expect(page.getByRole('button', { name: /Update to/ })).toHaveCount(0);
});

test('an update the server requires says so, even with no newer build known, and work goes on without it', async ({
  page,
}) => {
  await signUp(page);
  const nextVersion = API_PROTOCOL_VERSION + 1;
  await page.route('**/api/compatibility', (route) =>
    route.fulfill({ json: { min: nextVersion, max: nextVersion } }),
  );
  await check(page);
  const prompt = page.getByRole('dialog', { name: 'Update required to sync' });
  await expect(prompt).toBeVisible();
  await expect(prompt.getByRole('button', { name: 'Reload to update' })).toBeVisible();
  await keepWorkingOffline(page);
  // Put off, the header goes on saying so.
  await expect(syncStatus(page)).toHaveText('Update the app to sync');
  await check(page);
  await expect(prompt).toHaveCount(0);
  await addTag(page, 'Kitchen');
  await expect(syncStatus(page)).toHaveText('Update the app to sync · 1 unsaved');
  await expect(tag(page, 'Kitchen')).toBeVisible();

  // Version discovery skips the protocol gate, so the Update page still knows the server, and
  // says what to do.
  await page.goto('/settings/update');
  // A new page asks again.
  await keepWorkingOffline(page);
  await expect(page.getByRole('alert')).toContainText('This app needs an update to sync');
  await expect(page.getByText('Server version').locator('..').locator('..')).toContainText(
    'Development channel',
  );
  await expect(page.getByRole('button', { name: 'Reload to update' })).toBeVisible();
});
