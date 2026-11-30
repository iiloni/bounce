import {
  type APIRequestContext,
  type APIResponse,
  expect,
  type Locator,
  type Page,
  test,
} from '@playwright/test';
import { z } from 'zod';
import { TIME_ZONE_HEADER } from '../packages/shared/src/homes.ts';

// Signing in reloads the page. The dev server sends the app unbundled, so on a busy machine
// that load far outlasts the default five seconds.
export const APP_LOAD_TIMEOUT = 30_000;

const signUpResponse = z.object({
  user: z.object({ id: z.string(), name: z.string(), email: z.string() }),
});

export const origin = () => new URL(test.info().project.use.baseURL ?? '').origin;
export const freshEmail = () => `e2e-${crypto.randomUUID()}@example.com`;

/**
 * The bearer token of the session a sign-in or sign-up response opened. The `token` in its
 * body is the bare session token, which the API does not take: only this signed one.
 */
export function bearerToken(response: APIResponse) {
  const token = response.headers()['set-auth-token'];
  expect(token).toBeTruthy();
  return token as string;
}

/** Makes an account through the API and returns what a request as that user needs. */
export async function createAccount(request: APIRequestContext, timeZone = 'UTC') {
  const email = freshEmail();
  const response = await request.post('/api/auth/sign-up/email', {
    headers: { Origin: origin(), [TIME_ZONE_HEADER]: timeZone },
    data: { email, name: '', password: 'password123' },
  });
  expect(response.ok()).toBeTruthy();
  const { user } = signUpResponse.parse(await response.json());
  const token = bearerToken(response);
  return { email, user, token, timeZone, headers: { Authorization: `Bearer ${token}` } };
}

export type TestAccount = Awaited<ReturnType<typeof createAccount>>;

/** The home page shows whose it is, and the time zone the server keeps for their home. */
export async function expectHomeOf(page: Page, account: TestAccount) {
  await expect(page.getByText(`Signed in as ${account.email}`)).toBeVisible({
    timeout: APP_LOAD_TIMEOUT,
  });
  await expect(page.getByText(`Time zone: ${account.timeZone}`)).toBeVisible();
}

/**
 * Signs up a fresh user. The account is made through the API and its session stored as the app
 * stores one, which takes one page load where the form takes two. `auth.spec.ts` covers the form.
 */
export async function signUp(page: Page, timeZone?: string) {
  const account = await createAccount(page.request, timeZone);
  const context = page.context();
  await context.setStorageState({
    // The form's request leaves the session cookie in the browser too.
    cookies: await context.cookies(),
    origins: [
      {
        origin: origin(),
        localStorage: [
          { name: 'bounce-auth-token', value: account.token },
          { name: 'bounce-user', value: JSON.stringify(account.user) },
        ],
      },
    ],
  });
  await page.goto('/');
  await expectHomeOf(page, account);
  return account;
}

/** Waits for an element to stop moving. */
export async function settled(target: Locator) {
  let last = '';
  for (;;) {
    const box = await target.boundingBox();
    const now = JSON.stringify(box);
    if (box && now === last) return box;
    last = now;
    await target.page().waitForTimeout(100);
  }
}
