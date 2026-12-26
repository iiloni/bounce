import { randomUUID } from 'node:crypto';
import { TIME_ZONE_HEADER } from '@bounce/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestServer, type TestAccount, type TestServer, testPostgres } from './testing/server';

// Runs inside the worktree's stack, on an empty database that it makes and drops.
describe.skipIf(!testPostgres)('sessions against Postgres', { timeout: 30_000 }, () => {
  let server: TestServer;
  /** Whoever signed in last in this browser, so whose cookie it holds. */
  let other: TestAccount;
  let own: TestAccount;

  beforeAll(async () => {
    server = await startTestServer('auth');
  }, 60_000);
  afterAll(() => server?.stop());
  beforeAll(async () => {
    other = await server.account('UTC');
    own = await server.account('UTC');
  });

  const sessions = async ({ id }: TestAccount) =>
    (await server.sql`SELECT id FROM session WHERE user_id=${id}`).length;
  const emailOf = async ({ id }: TestAccount) =>
    (await server.sql`SELECT email FROM "user" WHERE id=${id}`)[0]!.email as string;

  it('answers only for the token a request carries, never for the browser’s cookie', async () => {
    const ask = async (path: string, authorization?: string) => {
      const response = await server.request(path, {
        headers: {
          Cookie: other.cookie,
          ...(authorization === undefined ? {} : { Authorization: authorization }),
        },
      });
      return { status: response.status, body: await response.text() };
    };
    const [value] = own.token.split('.');
    // None, an empty one, and one this server did not sign.
    for (const authorization of [undefined, 'Bearer ', `Bearer ${value}.forged`]) {
      expect((await ask('push/key', authorization)).status).toBe(401);
      expect((await ask('auth/get-session', authorization)).body).toBe('null');
    }
    expect((await ask('push/key', `Bearer ${own.token}`)).status).toBe(200);
    expect((await ask('auth/get-session', `Bearer ${own.token}`)).body).toContain(own.id);
  });

  it('takes no backup upload from an admin’s cookie, which that request cannot leave out', async () => {
    // The first account on a server is its admin.
    const upload = (token: string) =>
      server.request('admin/backups/upload', {
        method: 'POST',
        headers: { Cookie: other.cookie, Authorization: `Bearer ${token}` },
      });
    expect((await upload('')).status).toBe(401);
    expect((await upload(own.token)).status).toBe(403);
    // Turned away only for having no archive.
    expect((await upload(other.token)).status).toBe(400);
  });

  it('signs in and up in a browser that still holds a cookie', async () => {
    const credentials = { email: await emailOf(own), password: 'password123' };
    for (const Cookie of [other.cookie, 'better-auth.session_token=stale.signature']) {
      const signedIn = await server.request('auth/sign-in/email', {
        body: credentials,
        headers: { Cookie },
      });
      expect(signedIn.status, await signedIn.clone().text()).toBe(200);
      const Authorization = `Bearer ${signedIn.headers.get('set-auth-token')}`;
      const session = await server.request('auth/get-session', {
        headers: { Cookie, Authorization },
      });
      expect(await session.text()).toContain(own.id);

      const signedUp = await server.request('auth/sign-up/email', {
        body: { name: '', email: `${randomUUID()}@example.com`, password: 'password123' },
        headers: { Cookie, [TIME_ZONE_HEADER]: 'UTC' },
      });
      expect(signedUp.status, await signedUp.clone().text()).toBe(200);
      expect(signedUp.headers.get('set-auth-token')).toBeTruthy();
    }
  });

  it('changes the password of the token’s account, and of nobody without one', async () => {
    const user = await server.account('UTC');
    const change = (token?: string) =>
      server.request('auth/change-password', {
        body: { currentPassword: 'password123', newPassword: 'password456' },
        headers: { Cookie: other.cookie, ...(token && { Authorization: `Bearer ${token}` }) },
      });
    const signIn = async (account: TestAccount, password: string) =>
      (
        await server.request('auth/sign-in/email', {
          body: { email: await emailOf(account), password },
        })
      ).status;
    expect((await change()).status).toBe(401);
    expect((await change(user.token)).status).toBe(200);
    expect(await signIn(user, 'password456')).toBe(200);
    expect(await signIn(other, 'password123')).toBe(200);
  });

  it('signs out the account of the token, and nobody without one', async () => {
    const user = await server.account('UTC');
    const before = await sessions(other);
    const signOut = (headers: Record<string, string>) =>
      server.request('auth/sign-out', { body: {}, headers: { Cookie: other.cookie, ...headers } });
    await signOut({});
    expect(await sessions(other)).toBe(before);
    await signOut({ Authorization: `Bearer ${user.token}` });
    expect(await sessions(other)).toBe(before);
    expect(await sessions(user)).toBe(0);
  });
});
