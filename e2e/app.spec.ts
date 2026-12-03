import { expect, test } from '@playwright/test';
import { createAccount } from './helpers';

test('the API reports health with closed headers @api', async ({ request }) => {
  const response = await request.get('/api/health');
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
  expect(response.headers()['content-security-policy']).toBe(
    "default-src 'none'; frame-ancestors 'none'",
  );
  expect(response.headers()['x-content-type-options']).toBe('nosniff');
});

test('version discovery wants a session but no protocol @api', async ({ request }) => {
  expect((await request.get('/api/updates')).status()).toBe(401);
  const { token } = await createAccount(request);
  // An app the server has outgrown sends a protocol it no longer takes, and still gets an answer.
  const response = await request.get('/api/updates', {
    headers: { Authorization: `Bearer ${token}`, 'X-Bounce-Protocol': '999' },
  });
  expect(response.status()).toBe(200);
  expect(response.headers()['cache-control']).toBe('no-store');
  // The development stack is no release.
  expect(await response.json()).toEqual({ version: null, channel: 'dev' });
  const releases = await request.get('/api/updates/releases', {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(await releases.json()).toEqual({ channel: 'dev', releases: [] });
});
