import { randomUUID } from 'node:crypto';
import {
  API_PROTOCOL_HEADER,
  createInviteResponseSchema,
  FALLBACK_TIME_ZONE,
  INVITE_HEADER,
  TIME_ZONE_HEADER,
} from '@bounce/shared';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { AppType } from '../app';
import type { Db } from '../db/client';
import { migrationsFolder } from '../db/migrations';

const signupResponse = z.object({ user: z.object({ id: z.string(), role: z.string() }) });
const testPostgres = process.env.BOUNCE_TEST_POSTGRES;
const origin = 'http://localhost:3000';

// Run inside the worktree stack. Each suite migrates and drops its own empty database.
describe.skipIf(!testPostgres)('homes against Postgres', { timeout: 30_000 }, () => {
  const database = `bounce_homes_test_${randomUUID().replaceAll('-', '')}`;
  let control: postgres.Sql;
  let sql: postgres.Sql;
  let db: Db;
  let app: AppType;
  let env: typeof import('../env').env;
  let homeOf: typeof import('./homes').homeOf;
  let admin: Awaited<ReturnType<typeof account>>;

  function request(
    path: string,
    { method = 'GET', body, token, headers }: RequestOptions = {},
  ): Promise<Response> {
    return Promise.resolve(
      app.request(`${origin}/api/${path}`, {
        method,
        headers: {
          [API_PROTOCOL_HEADER]: '1',
          'Content-Type': 'application/json',
          Origin: origin,
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );
  }
  type RequestOptions = {
    method?: string;
    body?: unknown;
    token?: string;
    headers?: Record<string, string>;
  };

  const signup = (
    { zone, invite, ...more }: { zone?: string; invite?: string; [field: string]: unknown } = {},
    email = `${randomUUID()}@example.com`,
  ) =>
    request('auth/sign-up/email', {
      method: 'POST',
      body: { name: 'Someone', email, password: 'password123', ...more },
      headers: {
        ...(zone === undefined ? {} : { [TIME_ZONE_HEADER]: zone }),
        ...(invite === undefined ? {} : { [INVITE_HEADER]: invite }),
      },
    });

  async function account(zone?: string, more: { invite?: string; [field: string]: unknown } = {}) {
    const response = await signup({ zone, ...more });
    expect(response.status, await response.clone().text()).toBe(200);
    const { user } = signupResponse.parse(await response.json());
    const rows = await sql`SELECT h.id, h.time_zone FROM homes h
      JOIN home_members m ON m.home_id=h.id WHERE m.user_id=${user.id}`;
    expect(rows).toHaveLength(1);
    return {
      ...user,
      token: response.headers.get('set-auth-token')!,
      cookie: response.headers.get('set-cookie')!.split(';')[0]!,
      homeId: rows[0]!.id as string,
      timeZone: rows[0]!.time_zone as string,
    };
  }

  async function invite() {
    const response = await request('admin/invites', {
      method: 'POST',
      body: {},
      token: admin.token,
    });
    return createInviteResponseSchema.parse(await response.json());
  }

  /** Every row an account is made of, to prove that a refused sign-up left none. */
  const rows = async () => ({
    users: await sql`SELECT id, name, role FROM "user" ORDER BY id`,
    accounts: await sql`SELECT id FROM account ORDER BY id`,
    sessions: await sql`SELECT id FROM session ORDER BY id`,
    homes: await sql`SELECT * FROM homes ORDER BY id`,
    members: await sql`SELECT * FROM home_members ORDER BY home_id, user_id`,
    invites: await sql`SELECT id, used_at, used_by FROM invites ORDER BY id`,
  });

  beforeAll(async () => {
    control = postgres(testPostgres!);
    await control`CREATE DATABASE ${control(database)}`;
    const url = new URL(testPostgres!);
    url.pathname = database;
    vi.stubEnv('DATABASE_URL', url.href);
    ({ env } = await import('../env'));
    const client = await import('../db/client');
    ({ sql, db } = client);
    await migrate(client.db, { migrationsFolder });
    ({ homeOf } = await import('./homes'));
    app = (await import('../app')).createApp();
    env.REGISTRATION = 'invite';
    admin = await account('Europe/Berlin');
  }, 60_000);
  beforeEach(() => {
    env.REGISTRATION = 'open';
  });
  afterAll(async () => {
    await sql?.end();
    if (control) {
      await control`DROP DATABASE IF EXISTS ${control(database)}`;
      await control.end();
    }
    vi.unstubAllEnvs();
  });

  describe('signing up', () => {
    it('makes a home for the first admin, and for an invited and an open account', async () => {
      expect(admin).toMatchObject({ role: 'admin', timeZone: 'Europe/Berlin' });
      env.REGISTRATION = 'invite';
      expect((await signup()).status).toBe(403);
      const { token } = await invite();
      const invited = await account('Asia/Kathmandu', { invite: token });
      expect(invited).toMatchObject({ role: 'user', timeZone: 'Asia/Kathmandu' });
      expect((await signup({ invite: token })).status).toBe(403);
      env.REGISTRATION = 'open';
      const open = await account('America/Argentina/Buenos_Aires');
      expect(open.timeZone).toBe('America/Argentina/Buenos_Aires');
      expect(new Set([admin.homeId, invited.homeId, open.homeId]).size).toBe(3);
    });

    it('starts a home in UTC when the device names no zone', async () => {
      expect((await account()).timeZone).toBe(FALLBACK_TIME_ZONE);
    });

    it.each(['', 'Mars/Olympus', '+05:30', 'Etc/Unknown', 'x'.repeat(200)])(
      'refuses the time zone %j, leaving nothing behind and the invite usable',
      async (zone) => {
        env.REGISTRATION = 'invite';
        const { token } = await invite();
        const before = await rows();
        expect((await signup({ zone, invite: token })).status).toBe(400);
        expect(await rows()).toEqual(before);
        await account('UTC', { invite: token });
      },
    );

    it.each([
      ['credential', 'account'],
      ['home', 'homes'],
      ['membership', 'home_members'],
      ['session', 'session'],
    ])('leaves nothing behind when the %s cannot be saved', async (_name, table) => {
      const { token } = await invite();
      const before = await rows();
      await sql`ALTER TABLE ${sql(table)} ADD CONSTRAINT refuse_new CHECK (false) NOT VALID`;
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      let response: Response;
      const email = `${randomUUID()}@example.com`;
      try {
        response = await signup({ invite: token }, email);
      } finally {
        log.mockRestore();
        await sql`ALTER TABLE ${sql(table)} DROP CONSTRAINT refuse_new`;
      }
      expect(response.ok).toBe(false);
      expect(response.headers.get('set-auth-token')).toBeNull();
      expect(await rows()).toEqual(before);
      // The same person can try again with the same invite.
      expect((await signup({ invite: token }, email)).status).toBe(200);
    });

    it('makes one home when two sign-ups race for one address', async () => {
      const email = `${randomUUID()}@example.com`;
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      const responses = await Promise.all([signup({}, email), signup({}, email)]);
      log.mockRestore();
      expect(responses.filter((response) => response.ok)).toHaveLength(1);
      expect(
        await sql`SELECT m.home_id FROM home_members m JOIN "user" u ON u.id=m.user_id
          WHERE u.email=${email}`,
      ).toHaveLength(1);
      const orphans = await sql`SELECT id FROM homes WHERE id NOT IN
        (SELECT home_id FROM home_members)`;
      expect(orphans).toHaveLength(0);
    });

    it('takes neither a home nor a role from the request', async () => {
      const homeId = randomUUID();
      const made = await account('UTC', {
        homeId,
        id: 'chosen',
        role: 'admin',
        home: admin.homeId,
      });
      expect(made.homeId).not.toBe(homeId);
      expect(made.homeId).not.toBe(admin.homeId);
      expect(made.id).not.toBe('chosen');
      expect(made.role).toBe('user');
    });
  });

  describe('isolation', () => {
    const zoneOf = async (response: Response) => {
      expect(response.status).toBe(200);
      return z
        .object({ timeZone: z.string() })
        .strict()
        .parse(await response.json()).timeZone;
    };

    it('reads only the home of the account whose token is sent', async () => {
      const ada = await account('Asia/Kathmandu');
      const bob = await account('Pacific/Chatham');
      expect(await zoneOf(await request('home', { token: ada.token }))).toBe('Asia/Kathmandu');
      expect(await zoneOf(await request('home', { token: bob.token }))).toBe('Pacific/Chatham');
      // A browser with several accounts sends the cookie of the last one to sign in.
      const others: Record<string, string>[] = [
        { Cookie: bob.cookie },
        { 'X-Bounce-Home': bob.homeId, 'X-Home-Id': bob.homeId, 'X-User-Id': bob.id },
      ];
      for (const headers of others) {
        const response = await request('home', { token: ada.token, headers });
        expect(await zoneOf(response)).toBe('Asia/Kathmandu');
      }
      const asked = await request(
        `home?homeId=${bob.homeId}&home_id=${bob.homeId}&userId=${bob.id}`,
        { token: ada.token },
      );
      expect(await zoneOf(asked)).toBe('Asia/Kathmandu');
      // Not even an admin reads another account's home.
      const admins = await request(`home?homeId=${bob.homeId}`, { token: admin.token });
      expect(await zoneOf(admins)).toBe('Europe/Berlin');
    });

    it('writes to no other home or membership, by any route', async () => {
      const ada = await account('Asia/Kathmandu');
      const bob = await account('Pacific/Chatham');
      const before = await rows();
      const body = { homeId: bob.homeId, userId: ada.id, timeZone: 'UTC', members: [ada.id] };
      for (const token of [ada.token, admin.token]) {
        for (const path of [
          'home',
          `home/${bob.homeId}`,
          `home/${bob.homeId}/members`,
          `homes/${bob.homeId}`,
          `homes/${bob.homeId}/members`,
          'home-members',
        ]) {
          for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
            const response = await request(path, { method, body, token });
            expect(response.status, `${method} ${path}`).toBe(404);
          }
        }
        for (const path of [`home/${bob.homeId}`, `homes/${bob.homeId}`, 'homes']) {
          expect((await request(path, { token })).status, path).toBe(404);
        }
      }
      // Better Auth's own update takes no field but the ones it knows.
      await request('auth/update-user', {
        method: 'POST',
        body: { name: 'Someone', homeId: bob.homeId, role: 'admin', id: bob.id },
        token: ada.token,
      });
      expect(await rows()).toEqual(before);
      expect(await homeOf(db, ada.id)).toBe(ada.homeId);
      expect(await homeOf(db, bob.id)).toBe(bob.homeId);
    });

    it('lists no home in the admin directory or an invite', async () => {
      for (const path of ['admin/users?limit=100', 'admin/invites']) {
        const text = await (await request(path, { token: admin.token })).text();
        expect(text).not.toMatch(/home|timeZone/i);
      }
    });

    it('gives no home to an account without a membership, or without a session', async () => {
      const ada = await account('Asia/Kathmandu');
      expect((await request('home')).status).toBe(401);
      expect((await request('home', { token: 'not-a-token' })).status).toBe(401);
      // The bare session token from the table, which a database dump would hold.
      const [session] = await sql`SELECT token FROM session WHERE user_id=${ada.id}`;
      expect((await request('home', { token: session!.token })).status).toBe(401);

      await sql`DELETE FROM home_members WHERE user_id=${ada.id}`;
      expect(await homeOf(db, ada.id)).toBeNull();
      const response = await request(`home?homeId=${ada.homeId}`, { token: ada.token });
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: 'Home not found' });
    });

    it('ends an account with its home and leaves the others', async () => {
      const ada = await account('Asia/Kathmandu');
      const bob = await account('Pacific/Chatham');
      const refused = await request(`admin/users/${bob.id}`, {
        method: 'DELETE',
        token: ada.token,
      });
      expect(refused.status).toBe(403);
      const response = await request(`admin/users/${ada.id}`, {
        method: 'DELETE',
        token: admin.token,
      });
      expect(response.status).toBe(200);
      expect(await sql`SELECT id FROM homes WHERE id=${ada.homeId}`).toHaveLength(0);
      expect((await request('home', { token: ada.token })).status).toBe(401);
      expect(await zoneOf(await request('home', { token: bob.token }))).toBe('Pacific/Chatham');
    });
  });
});
