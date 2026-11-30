import { expect, test } from '@playwright/test';
import { TIME_ZONE_HEADER } from '../packages/shared/src/homes.ts';
import { bearerToken, createAccount, freshEmail, origin, shapeRows } from './helpers';

const signUpWith = (
  request: Parameters<typeof createAccount>[0],
  headers: Record<string, string>,
  email = freshEmail(),
) =>
  request.post('/api/auth/sign-up/email', {
    headers: { Origin: origin(), ...headers },
    data: { email, name: '', password: 'password123' },
  });

test('a home is read by its own account @api', async ({ request }) => {
  const ada = await createAccount(request, 'America/St_Johns');
  // The context's cookie is now the second account's.
  const bob = await createAccount(request, 'Pacific/Chatham');
  for (const account of [ada, bob]) {
    const homes = await shapeRows(request, 'homes', account);
    expect(homes).toMatchObject([{ time_zone: account.timeZone }]);
  }
});

test('a new home takes a valid zone, UTC without one, and refuses an invalid one @api', async ({
  request,
}) => {
  const unusual = await signUpWith(request, {
    [TIME_ZONE_HEADER]: 'America/Argentina/ComodRivadavia',
  });
  expect(unusual.ok()).toBeTruthy();

  const missing = await signUpWith(request, {});
  expect(missing.ok()).toBeTruthy();
  const homes = await request.get('/api/shapes/homes?offset=-1', {
    headers: { Authorization: `Bearer ${bearerToken(missing)}` },
  });
  expect(await homes.json()).toContainEqual(
    expect.objectContaining({ value: expect.objectContaining({ time_zone: 'UTC' }) }),
  );

  for (const zone of ['Mars/Olympus', '+05:30']) {
    const email = freshEmail();
    const refused = await signUpWith(request, { [TIME_ZONE_HEADER]: zone }, email);
    expect(refused.status(), zone).toBe(400);
    // Nothing of it was kept: the same address can still sign up.
    expect((await signUpWith(request, {}, email)).ok()).toBeTruthy();
  }
});
