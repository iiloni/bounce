import { readFile } from 'node:fs/promises';
import { API_PROTOCOL_VERSION } from '../packages/shared/src/protocol.ts';
import { type APIRequestContext, expect, type Page, test } from './fixtures';
import {
  APP_LOAD_TIMEOUT,
  bearerToken,
  createAccount,
  OWN_ANSWER,
  origin,
  signUp,
} from './helpers';

// A restore replaces every account the other tests use, so restores are tested in the
// production smoke test's own Compose project and in the server's Postgres tests instead.

async function signInAsAdmin(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Email').fill('admin@example.com');
  await page.getByLabel('Password').fill('adminadmin');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).not.toHaveURL(/login/, { timeout: APP_LOAD_TIMEOUT });
}

async function adminHeaders(request: APIRequestContext) {
  const response = await request.post('/api/auth/sign-in/email', {
    headers: { Origin: origin() },
    data: { email: 'admin@example.com', password: 'adminadmin' },
  });
  expect(response.ok()).toBeTruthy();
  return { Authorization: `Bearer ${bearerToken(response)}` };
}

type Listed = { name: string; kind: string; createdAt: string };

/**
 * The backup a start made. The server makes one at a time, so it is the first made after it
 * started, even while another test backs up too.
 */
async function startedBackup(request: APIRequestContext, startedAt: string) {
  const admin = await adminHeaders(request);
  let made: string | undefined;
  await expect(async () => {
    const response = await request.get('/api/admin/backups', { headers: admin });
    const { backups } = (await response.json()) as { backups: Listed[] };
    made = backups
      .filter((backup) => backup.kind === 'manual' && backup.createdAt > startedAt)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0]?.name;
    expect(made).toBeDefined();
  }).toPass({ timeout: 30_000 });
  return made!;
}

test('admins make, download, upload and delete backups and change the daily schedule', async ({
  page,
  isMobile,
}) => {
  await signInAsAdmin(page);
  await page.goto('/settings/admin/backups');
  if (isMobile) {
    await expect(page.getByRole('button', { name: 'Settings page: Backups' })).toBeVisible();
  } else {
    await expect(
      page
        .getByRole('navigation', { name: 'Settings pages' })
        .getByRole('link', { name: 'Backups' }),
    ).toHaveAttribute('aria-current', 'page');
  }
  const section = page.getByRole('region', { name: 'Server backups' });
  const backUp = section.getByRole('button', { name: 'Back up now' });
  await expect(backUp).toBeEnabled();
  // Another layout's run of this test may be backing up too; the server takes one at a time.
  let startedAt = '';
  await expect(async () => {
    await expect(backUp).toBeEnabled();
    const answered = page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/admin/backups') && response.request().method() === 'POST',
    );
    await backUp.click();
    const response = await answered;
    expect(response.status()).toBe(202);
    ({ startedAt } = (await response.json()) as { startedAt: string });
  }).toPass({ timeout: 45_000 });
  const made = await startedBackup(page.request, startedAt);
  const backups = page.getByRole('list', { name: 'Backups' });
  const row = backups.getByRole('listitem', { name: made });
  await expect(row).toContainText('Made by hand');
  await expect(row).toContainText(/\d+ trackers?/);

  const choose = async (name: string, item: string, options?: { timeout: number }) => {
    // A menu still animating closed dismisses one reopened from its trigger.
    await expect(page.getByRole('menu')).toHaveCount(0);
    await backups
      .getByRole('listitem', { name })
      .getByRole('button', { name: /^Manage the backup from/ })
      .click(options);
    await page.getByRole('menuitem', { name: item, exact: true }).click(options);
  };

  const downloading = page.waitForEvent('download');
  await choose(made, 'Download');
  const download = await downloading;
  expect(download.suggestedFilename()).toBe(made);
  const archive = await readFile((await download.path())!);
  expect(archive.includes('manifest.json')).toBe(true);
  expect(archive.includes('"format": "bounce-backup"')).toBe(true);

  const uploading = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/admin/backups/upload') &&
      response.request().method() === 'POST',
  );
  await page
    .getByLabel('Backup file', { exact: true })
    .setInputFiles({ name: 'copy.zip', mimeType: 'application/zip', buffer: archive });
  const upload = await uploading;
  expect(upload.status()).toBe(201);
  const uploaded = ((await upload.json()) as Listed).name;
  await expect(backups.getByRole('listitem', { name: uploaded })).toContainText('Uploaded');

  // Asked for and not confirmed: a restore would take the other tests' accounts.
  const question = page.getByRole('dialog', { name: 'Restore this backup?' });
  await expect(async () => {
    if ((await page.getByRole('menu').count()) > 0) await page.keyboard.press('Escape');
    await choose(uploaded, 'Restore', { timeout: 5_000 });
    await expect(question).toBeVisible();
  }).toPass({ timeout: 60_000 });
  await expect(question).toContainText(/This backup was made (less than a|\d+) minutes? ago, on /);
  await expect(question).toContainText(
    /The [\d,]+ accounts? and [\d,]+ trackers? here now make way for the backup’s [\d,]+ accounts? and [\d,]+ trackers?\./,
  );
  await question.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(question).toHaveCount(0);

  for (const name of [uploaded, made]) {
    // The server deletes nothing while a backup runs, and another layout's test may be making one.
    await expect(async () => {
      if ((await page.getByRole('menu').count()) > 0) await page.keyboard.press('Escape');
      await choose(name, 'Delete', { timeout: 5_000 });
      const confirm = page.getByRole('dialog', { name: 'Delete this backup?' });
      await confirm.getByRole('button', { name: 'Delete', exact: true }).click({ timeout: 5_000 });
      await expect(confirm).toHaveCount(0);
      await expect(backups.getByRole('listitem', { name })).toHaveCount(0, { timeout: 5_000 });
    }).toPass({ timeout: 60_000 });
  }

  // The schedule is the server's alone; only one layout changes it.
  if (isMobile) return;
  const schedule = page.getByRole('region', { name: 'Automatic backups' });
  const enabled = schedule.getByRole('switch', { name: 'Back up every day' });
  await enabled.click();
  await expect(schedule.getByLabel('Backup time', { exact: true })).toBeVisible();
  const keepField = schedule.getByLabel('Backups to keep', { exact: true });
  const keep = (await keepField.inputValue()) === '9' ? '8' : '9';
  const saved = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/admin/backups/schedule') &&
      response.request().method() === 'PUT',
  );
  await keepField.fill(keep);
  await keepField.press('Enter');
  expect((await saved).ok()).toBeTruthy();
  await page.reload();
  await expect(schedule.getByLabel('Backups to keep', { exact: true })).toHaveValue(keep);
  await enabled.click();
  await expect(schedule.getByLabel('Backup time', { exact: true })).toHaveCount(0);
});

test('the page opened during a restore waits until it is done', async ({ page }) => {
  await signInAsAdmin(page);
  // What the server answers meanwhile (`app.ts`), without replacing the other tests' data.
  let restoring = true;
  await page.route(/\/api\/(?!health$|compatibility$)/, (route) =>
    restoring
      ? route.fulfill({
          status: 503,
          headers: OWN_ANSWER,
          json: { error: 'Bounce is restoring a backup.' },
        })
      : route.continue(),
  );
  await page.goto('/settings/admin/backups');
  await expect(page.getByText('Connect to the server to open the admin pages.')).toBeVisible({
    timeout: APP_LOAD_TIMEOUT,
  });
  restoring = false;
  const section = page.getByRole('region', { name: 'Server backups' });
  await expect(section.getByRole('button', { name: 'Back up now' })).toBeVisible({
    timeout: 15_000,
  });
});

test('regular accounts cannot see or call server backups', async ({ page }) => {
  const { headers } = await signUp(page);
  await page.goto('/settings/admin/backups');
  await expect(page).toHaveURL(/\/settings\/appearance$/);
  await expect(page.getByRole('link', { name: 'Backups' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Server backups' })).toHaveCount(0);
  for (const path of ['', '/upload', '/missing/restore']) {
    const response = await page.request.fetch(`/api/admin/backups${path}`, {
      method: path ? 'POST' : 'GET',
      headers,
    });
    expect(response.status()).toBe(403);
  }
});

test('backups answer only the admin, and download from a plain link with a ticket @api', async ({
  request,
  playwright,
  baseURL,
}) => {
  // Signing up keeps the new account's cookie in `request`, so the signed-out calls get their own.
  const anonymous = await playwright.request.newContext({
    baseURL,
    extraHTTPHeaders: { 'X-Bounce-Protocol': String(API_PROTOCOL_VERSION) },
  });
  const member = await createAccount(request);
  const routes = [
    ['GET', ''],
    ['POST', ''],
    ['PUT', '/schedule'],
    ['POST', '/upload'],
    ['GET', '/bounce-backup-2026-10-01_03-04-05-manual.zip/access'],
    ['DELETE', '/bounce-backup-2026-10-01_03-04-05-manual.zip'],
    ['POST', '/bounce-backup-2026-10-01_03-04-05-manual.zip/restore'],
  ] as const;
  for (const [method, path] of routes) {
    const url = `/api/admin/backups${path}`;
    expect((await anonymous.fetch(url, { method })).status(), `${method} ${path}`).toBe(401);
    expect(
      (await request.fetch(url, { method, headers: member.headers })).status(),
      `${method} ${path}`,
    ).toBe(403);
  }

  await anonymous.dispose();

  const admin = await adminHeaders(request);
  const overview = await request.get('/api/admin/backups', { headers: admin });
  expect(overview.status()).toBe(200);
  expect(overview.headers()['cache-control']).toBe('no-store');
  // A name that is not a backup's is refused before it reaches the disk.
  expect(
    (await request.get('/api/admin/backups/..%2F.env/access', { headers: admin })).status(),
  ).toBe(400);

  // Another test may be backing up; the server takes one at a time.
  let startedAt = '';
  await expect(async () => {
    const started = await request.post('/api/admin/backups', { headers: admin, data: {} });
    expect(started.status()).toBe(202);
    ({ startedAt } = (await started.json()) as { startedAt: string });
  }).toPass({ timeout: 45_000 });
  const name = await startedBackup(request, startedAt);

  const { access } = (await (
    await request.get(`/api/admin/backups/${name}/access`, { headers: admin })
  ).json()) as { access: string };
  // A browser's plain link sends neither a token nor the protocol header.
  const link = await playwright.request.newContext({ baseURL, extraHTTPHeaders: {} });
  try {
    const path = `/api/admin/backups/${name}/download`;
    const file = await link.get(`${path}?access=${encodeURIComponent(access)}`);
    expect(file.status()).toBe(200);
    expect(file.headers()['content-type']).toBe('application/zip');
    expect(file.headers()['content-disposition']).toBe(`attachment; filename="${name}"`);
    expect((await file.body()).includes('manifest.json')).toBe(true);
    expect((await link.get(path)).status()).toBe(401);
  } finally {
    await link.dispose();
  }
  // Refused while a backup runs, which another layout's test may have started.
  await expect(async () => {
    const removed = await request.delete(`/api/admin/backups/${name}`, { headers: admin });
    expect(removed.status()).toBe(200);
  }).toPass({ timeout: 45_000 });
});
