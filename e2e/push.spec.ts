import { expect, test } from '@playwright/test';
import { z } from 'zod';
import { createAccount } from './helpers';

const pushKey = z.object({ publicKey: z.string() });

test('push subscriptions go only to browser push services, each account its own @api', async ({
  request,
}) => {
  // Before any sign-up leaves a session cookie in this context.
  expect((await request.get('/api/push/key')).status()).toBe(401);
  const ada = await createAccount(request);
  const bob = await createAccount(request);
  const { headers } = ada;

  const key = pushKey.parse(await (await request.get('/api/push/key', { headers })).json());
  // An uncompressed P-256 point, as `pushManager.subscribe` takes it.
  expect(Buffer.from(key.publicKey, 'base64url')).toHaveLength(65);
  // One server identity, whoever asks.
  expect(
    pushKey.parse(await (await request.get('/api/push/key', { headers: bob.headers })).json()),
  ).toEqual(key);

  const keys = { p256dh: `B${'A'.repeat(86)}`, auth: 'A'.repeat(22) };
  const subscribe = (endpoint: string, as = ada) =>
    request.post('/api/push/subscriptions', { headers: as.headers, data: { endpoint, keys } });
  // Keys no browser could have made are turned away.
  expect(
    (
      await request.post('/api/push/subscriptions', {
        headers,
        data: {
          endpoint: 'https://fcm.googleapis.com/fcm/send/short',
          keys: { ...keys, auth: 'c2VjcmV0' },
        },
      })
    ).status(),
  ).toBe(400);
  // The server posts to a subscription's endpoint, so it must be a push service's.
  for (const endpoint of [
    'https://example.com/push',
    'http://fcm.googleapis.com/fcm/send/abc',
    'https://localhost/push',
    'https://169.254.169.254/latest',
  ]) {
    expect((await subscribe(endpoint)).status(), endpoint).toBe(400);
  }

  // One browser, both accounts: each takes only its own row away.
  const endpoint = `https://fcm.googleapis.com/fcm/send/e2e-${crypto.randomUUID()}`;
  expect((await subscribe(endpoint)).ok()).toBeTruthy();
  expect((await subscribe(endpoint)).ok()).toBeTruthy();
  expect((await subscribe(endpoint, bob)).ok()).toBeTruthy();
  const remove = (as = ada) =>
    request.delete('/api/push/subscriptions', { headers: as.headers, data: { endpoint } });
  expect((await remove(bob)).ok()).toBeTruthy();
  // With no subscription of Bob's left, there is nowhere to send his test.
  expect(
    await (
      await request.post('/api/push/test', { headers: bob.headers, data: { endpoint } })
    ).json(),
  ).toEqual({ sent: 0 });
  expect((await remove()).ok()).toBeTruthy();
  expect(
    await (await request.post('/api/push/test', { headers, data: { endpoint } })).json(),
  ).toEqual({ sent: 0 });
});
