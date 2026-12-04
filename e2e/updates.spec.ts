import { expect, type Page, test } from '@playwright/test';
import { API_PROTOCOL_VERSION } from '../packages/shared/src/protocol.ts';
import { addTag, signUp, syncStatus, tag } from './helpers';

const current = '00000000-0000-4000-8000-000000000001';
const newer = '00000000-0000-4000-8000-000000000002';

/** Looks for updates as the app does when it opens and when it is returned to. */
const check = (page: Page) =>
  page.evaluate(async () => {
    const { checkForWebUpdates } = await import(/* @vite-ignore */ '/src/lib/webUpdates.ts');
    const { checkCompatibility } = await import(/* @vite-ignore */ '/src/lib/compatibility.ts');
    await Promise.allSettled([checkForWebUpdates(), checkCompatibility(true)]);
  });

test('a web update is offered for a build that differs, and waits after Later', async ({
  page,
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
});

test('an update the server requires says so, and work goes on without it', async ({ page }) => {
  await signUp(page);
  const nextVersion = API_PROTOCOL_VERSION + 1;
  await page.route('**/api/compatibility', (route) =>
    route.fulfill({ json: { min: nextVersion, max: nextVersion } }),
  );
  await check(page);
  const notice = page.getByRole('alert').filter({ hasText: 'older than the Bounce server' });
  await expect(notice).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await addTag(page, 'Kitchen');
  await expect(syncStatus(page)).toHaveText('Update the app to sync · 1 unsaved');
  await expect(tag(page, 'Kitchen')).toBeVisible();
});
