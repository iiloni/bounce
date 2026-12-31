import { randomBytes, randomUUID } from 'node:crypto';
import {
  API_PROTOCOL_HEADER,
  API_PROTOCOL_VERSION,
  createInviteResponseSchema,
  INVITE_HEADER,
  invitesResponseSchema,
  resetUserPasswordResponseSchema,
  SUPPORTED_API_PROTOCOLS,
  usersResponseSchema,
} from '@bounce/shared';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { AppType } from '../app';
import { migrationsFolder } from '../db/migrations';

const signupResponse = z.object({ user: z.object({ id: z.string(), role: z.string() }) });
const testPostgres = process.env.BOUNCE_TEST_POSTGRES;

// Run inside the worktree stack. Each suite migrates and drops its own empty database.
describe.skipIf(!testPostgres)('admin API against Postgres', { timeout: 30_000 }, () => {
  const database = `bounce_admin_test_${randomUUID().replaceAll('-', '')}`;
  let control: postgres.Sql;
  let sql: postgres.Sql;
  let app: AppType;
  let env: typeof import('../env').env;
  let admin: { id: string; role: string; token: string };

  function request(path: string, method = 'GET', body?: unknown, token?: string, invite?: string) {
    return app.request(`http://localhost:3000/api/${path}`, {
      method,
      headers: {
        [API_PROTOCOL_HEADER]: String(API_PROTOCOL_VERSION),
        'Content-Type': 'application/json',
        Origin: 'http://localhost:3000',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(invite === undefined ? {} : { [INVITE_HEADER]: invite }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }
  const signup = (name: string, invite?: string) =>
    request(
      'auth/sign-up/email',
      'POST',
      { name, email: `${randomUUID()}@example.com`, password: 'password123' },
      undefined,
      invite,
    );
  async function account(name: string) {
    const response = await signup(name);
    expect(response.status, await response.clone().text()).toBe(200);
    return {
      ...signupResponse.parse(await response.json()).user,
      token: response.headers.get('set-auth-token')!,
    };
  }
  /** A shape there is none of: 404 to a session, 401 without one. */
  const hasSession = async (token: string) =>
    (await request('shapes/none', 'GET', undefined, token)).status !== 401;
  const act = (path: string, method = 'GET', body?: unknown) =>
    request(`admin/${path}`, method, body, admin.token);
  async function waitForBlockedRequest(pid: number) {
    await expect
      .poll(async () => {
        const [row] =
          await sql`SELECT EXISTS(SELECT FROM pg_stat_activity WHERE ${pid} = ANY(pg_blocking_pids(pid))) AS waiting`;
        return row!.waiting;
      })
      .toBe(true);
  }
  async function issue() {
    const response = await act('invites', 'POST', { label: 'Guest' });
    expect(response.status).toBe(201);
    return createInviteResponseSchema.parse(await response.json());
  }

  beforeAll(async () => {
    control = postgres(testPostgres!);
    await control`CREATE DATABASE ${control(database)}`;
    const url = new URL(testPostgres!);
    url.pathname = database;
    vi.stubEnv('DATABASE_URL', url.href);
    ({ env } = await import('../env'));
    const client = await import('../db/client');
    sql = client.sql;
    await migrate(client.db, { migrationsFolder });
    app = (await import('../app')).createApp();
    env.REGISTRATION = 'closed';
    // Nobody can have invited the first account: a token it brings is refused like any other.
    const invited = await signup('Admin', randomBytes(32).toString('base64url'));
    expect(invited.status).toBe(403);
    admin = await account('Admin');
    expect(admin.role).toBe('admin');
  }, 60_000);
  beforeEach(() => {
    env.REGISTRATION = 'open';
  });
  afterAll(async () => {
    await sql?.end();
    if (control) {
      await control`DROP DATABASE IF EXISTS ${control(database)} WITH (FORCE)`;
      await control.end();
    }
    vi.unstubAllEnvs();
  });

  it('guards the directory and invites and forbids self administration', async () => {
    const member = await account('Member');
    for (const [path, method] of [
      ['users', 'GET'],
      ['invites', 'GET'],
      ['invites', 'POST'],
      [`invites/${randomUUID()}`, 'DELETE'],
      [`users/${admin.id}/role`, 'PATCH'],
      [`users/${admin.id}/reset-password`, 'POST'],
      [`users/${admin.id}`, 'DELETE'],
    ] as const) {
      const body = method === 'GET' || method === 'DELETE' ? undefined : { role: 'user' };
      expect((await request(`admin/${path}`, method, body, member.token)).status, path).toBe(403);
      expect((await request(`admin/${path}`, method, body)).status, path).toBe(401);
    }
    expect((await act(`users/${admin.id}/role`, 'PATCH', { role: 'user' })).status).toBe(409);
    expect((await act(`users/${admin.id}/reset-password`, 'POST')).status).toBe(409);
    expect((await act(`users/${admin.id}`, 'DELETE')).status).toBe(409);
    const first = await account('Directory %_ First');
    const second = await account('Directory %_ Second');
    await account('Directory XX Decoy');
    for (const [offset, expected] of [first, second].entries()) {
      const response = await act(`users?search=%25_&limit=1&offset=${offset}`);
      const { users, total } = usersResponseSchema.parse(await response.json());
      expect(total).toBe(2);
      expect(users).toMatchObject([{ id: expected.id, lastLoginAt: expect.any(String) }]);
    }
  });

  it('rejects an actor demoted after the guard while their mutation waits for the lock', async () => {
    const actor = await account('Second admin');
    const target = await account('Target');
    expect((await act(`users/${actor.id}/role`, 'PATCH', { role: 'admin' })).status).toBe(200);
    let pending: Promise<Response> | undefined;
    await sql.begin(async (tx) => {
      const [lock] =
        await tx`SELECT pg_backend_pid() AS pid, pg_advisory_xact_lock(hashtext('bounce-admin-roles'))`;
      await tx`UPDATE "user" SET role='user' WHERE id=${actor.id}`;
      pending = Promise.resolve(
        request(`admin/users/${target.id}/role`, 'PATCH', { role: 'admin' }, actor.token),
      );
      await waitForBlockedRequest(lock!.pid);
    });
    expect((await pending!).status).toBe(403);
    expect(await sql`SELECT role FROM "user" WHERE id=${target.id}`).toMatchObject([
      { role: 'user' },
    ]);
  });

  it('keeps a reset effective when sign-in is already verifying the credential', async () => {
    const target = await account('Concurrent reset');
    const [row] = await sql`SELECT email FROM "user" WHERE id=${target.id}`;
    const { auth } = await import('../auth');
    const { password } = await auth.$context;
    const verify = password.verify;
    const verifier = vi.spyOn(password, 'verify').mockImplementationOnce(async (input) => {
      const valid = await verify(input);
      expect(valid).toBe(true);
      expect((await act(`users/${target.id}/reset-password`, 'POST')).status).toBe(200);
      return valid;
    });
    try {
      const login = await request('auth/sign-in/email', 'POST', {
        email: row!.email,
        password: 'password123',
      });
      expect(login.status).toBe(401);
      expect(login.headers.has('set-auth-token')).toBe(false);
      expect(await sql`SELECT id FROM session WHERE user_id=${target.id}`).toHaveLength(0);
    } finally {
      verifier.mockRestore();
    }
  });

  it.each(['before it is saved', 'before its session is made'])(
    'keeps a reset effective when a password change is in flight, %s',
    async (moment) => {
      const target = await account('Concurrent change');
      const [row] = await sql`SELECT email FROM "user" WHERE id=${target.id}`;
      const { auth } = await import('../auth');
      const { password, internalAdapter } = await auth.$context;
      let temporary = '';
      const reset = async () => {
        const response = await act(`users/${target.id}/reset-password`, 'POST');
        temporary = resetUserPasswordResponseSchema.parse(await response.json()).temporaryPassword;
      };
      const { verify } = password;
      const { deleteUserSessions } = internalAdapter;
      const spy =
        moment === 'before it is saved'
          ? vi.spyOn(password, 'verify').mockImplementationOnce(async (input) => {
              const valid = await verify(input);
              await reset();
              return valid;
            })
          : vi.spyOn(internalAdapter, 'deleteUserSessions').mockImplementationOnce(async (id) => {
              await deleteUserSessions(id);
              await reset();
            });
      let changed: Response;
      try {
        changed = await request(
          'auth/change-password',
          'POST',
          {
            currentPassword: 'password123',
            newPassword: 'password456',
            revokeOtherSessions: true,
          },
          target.token,
        );
        expect(spy).toHaveBeenCalled();
      } finally {
        spy.mockRestore();
      }
      expect(changed.status).toBe(401);
      expect(changed.headers.get('set-auth-token')).toBeNull();
      expect(await sql`SELECT id FROM session WHERE user_id=${target.id}`).toHaveLength(0);
      const login = (password: string) =>
        request('auth/sign-in/email', 'POST', { email: row!.email, password });
      expect((await login('password456')).status).toBe(401);
      expect((await login(temporary)).status).toBe(200);
    },
  );

  it('changes a password, ending the other sessions and keeping the sign-in date', async () => {
    const target = await account('Change');
    const [before] = await sql`SELECT email, last_login_at FROM "user" WHERE id=${target.id}`;
    const change = (currentPassword: string) =>
      request(
        'auth/change-password',
        'POST',
        { currentPassword, newPassword: 'password456', revokeOtherSessions: true },
        target.token,
      );
    expect((await change('wrongpassword')).status).toBe(400);
    const changed = await change('password123');
    expect(changed.status).toBe(200);
    const token = changed.headers.get('set-auth-token')!;
    expect(await hasSession(token)).toBe(true);
    expect(await hasSession(target.token)).toBe(false);
    const [after] = await sql`SELECT last_login_at FROM "user" WHERE id=${target.id}`;
    expect(after!.last_login_at).toEqual(before!.last_login_at);
    const login = (password: string) =>
      request('auth/sign-in/email', 'POST', { email: before!.email, password });
    expect((await login('password123')).status).toBe(401);
    expect((await login('password456')).status).toBe(200);
  });

  it('resets credentials, revokes sessions and deletes the account with its home', async () => {
    const target = await account('Reset');
    const [row] = await sql`SELECT email FROM "user" WHERE id=${target.id}`;
    const login = (password: string) =>
      request('auth/sign-in/email', 'POST', { email: row!.email, password });
    const second = await login('password123');
    expect(second.status).toBe(200);
    const reset = await act(`users/${target.id}/reset-password`, 'POST');
    expect(reset.headers.get('cache-control')).toBe('no-store');
    const { temporaryPassword } = resetUserPasswordResponseSchema.parse(await reset.json());
    for (const token of [target.token, second.headers.get('set-auth-token')!]) {
      expect(await hasSession(token)).toBe(false);
      // What a device asks when something in front of the server put its own page over that 401.
      const session = await request('auth/get-session', 'GET', undefined, token);
      expect([session.status, await session.json()]).toEqual([200, null]);
    }
    const refused = await login('password123');
    expect(refused.status).toBe(401);
    expect(refused.headers.get(API_PROTOCOL_HEADER)).toBe(String(SUPPORTED_API_PROTOCOLS.max));
    expect((await login(temporaryPassword)).status).toBe(200);
    const [own] = await sql`SELECT home_id FROM home_members WHERE user_id=${target.id}`;
    const others = await sql`SELECT id FROM homes WHERE id<>${own!.home_id} ORDER BY id`;
    // Nothing shares a home yet. If something did, its home would outlive this account.
    const [shared] = await sql`SELECT home_id FROM home_members WHERE user_id=${admin.id}`;
    await sql`INSERT INTO home_members (home_id,user_id) VALUES (${shared!.home_id},${target.id})`;
    expect((await act(`users/${target.id}`, 'DELETE')).status).toBe(200);
    expect(await sql`SELECT id FROM homes ORDER BY id`).toEqual(others);
    expect(await sql`SELECT user_id FROM home_members WHERE user_id=${target.id}`).toHaveLength(0);
    expect(await sql`SELECT id FROM account WHERE user_id=${target.id}`).toHaveLength(0);
    expect((await login(temporaryPassword)).status).toBe(401);
  });

  describe.each(['closed', 'open'] as const)('sign-up while registration is %s', (mode) => {
    const usable = (id: string) =>
      sql`SELECT id FROM invites WHERE id=${id} AND used_at IS NULL AND used_by IS NULL`;

    beforeEach(() => {
      env.REGISTRATION = mode;
    });

    it('makes an account without an invite only while open', async () => {
      const response = await signup('No invite');
      if (mode === 'open') {
        expect(response.status).toBe(200);
      } else {
        expect(response.status).toBe(403);
        expect(await response.json()).toMatchObject({
          message: 'This server is not accepting new accounts. Ask its admin for an invite.',
        });
      }
    });

    it('takes a good invite once, and lists the account it made', async () => {
      const { invite, token } = await issue();
      const attempts = await Promise.all([signup('Guest', token), signup('Other', token)]);
      expect(attempts.map((r) => r.status).sort()).toEqual([200, 403]);
      const winner = signupResponse.parse(await attempts.find((r) => r.ok)!.json()).user;
      expect(winner.role).toBe('user');
      const text = await (await act('invites')).text();
      expect(text).not.toContain(token);
      expect(invitesResponseSchema.parse(JSON.parse(text)).invites).toContainEqual(
        expect.objectContaining({
          id: invite.id,
          usedAt: expect.any(String),
          usedBy: expect.objectContaining({ email: expect.any(String) }),
        }),
      );
      // Removing a used invite leaves the account it made.
      await act(`invites/${invite.id}`, 'DELETE');
      expect(await sql`SELECT id FROM "user" WHERE id=${winner.id}`).toHaveLength(1);
    });

    it.each(['used', 'revoked', 'expired', 'unknown', 'malformed', 'empty'])(
      'refuses an invite that is %s',
      async (kind) => {
        const { invite, token } = await issue();
        let sent = token;
        if (kind === 'used') expect((await signup('First use', token)).status).toBe(200);
        if (kind === 'revoked') await act(`invites/${invite.id}`, 'DELETE');
        if (kind === 'expired') {
          await sql`UPDATE invites SET expires_at=now() WHERE id=${invite.id}`;
        }
        if (kind === 'unknown') sent = randomBytes(32).toString('base64url');
        if (kind === 'malformed') sent = token.slice(1);
        if (kind === 'empty') sent = '';
        const before = await sql`SELECT id FROM "user" ORDER BY id`;
        const response = await signup('Refused', sent);
        expect(response.status).toBe(403);
        expect(await response.json()).toMatchObject({
          message: 'This invite is invalid, expired or already used.',
        });
        expect(await sql`SELECT id FROM "user" ORDER BY id`).toEqual(before);
      },
    );

    it('ends the unused invites of an admin who no longer is one, keeping the used', async () => {
      env.REGISTRATION = 'open';
      const inviter = await account('Inviter');
      env.REGISTRATION = 'closed';
      await act(`users/${inviter.id}/role`, 'PATCH', { role: 'admin' });
      const issueAs = async () =>
        createInviteResponseSchema.parse(
          await (await request('admin/invites', 'POST', { label: 'Theirs' }, inviter.token)).json(),
        );
      const [used, unused] = [await issueAs(), await issueAs()];
      const { token } = await issue();
      expect((await signup('Joined', used.token)).status).toBe(200);
      // Being made an admin again ends nothing.
      await act(`users/${inviter.id}/role`, 'PATCH', { role: 'admin' });
      expect(await sql`SELECT id FROM invites WHERE created_by=${inviter.id}`).toHaveLength(2);

      await act(`users/${inviter.id}/role`, 'PATCH', { role: 'user' });
      expect((await signup('Late', unused.token)).status).toBe(403);
      expect(await sql`SELECT id FROM invites WHERE created_by=${inviter.id}`).toEqual([
        expect.objectContaining({ id: used.invite.id }),
      ]);
      expect((await signup('Other admin’s guest', token)).status).toBe(200);
    });

    it('leaves the invite usable after a refused sign-up', async () => {
      const { invite, token } = await issue();
      const [taken] = await sql`SELECT email FROM "user" LIMIT 1`;
      for (const body of [
        { name: 'Taken', email: taken!.email, password: 'password123' },
        { name: 'Short', email: `${randomUUID()}@example.com`, password: 'short' },
      ]) {
        const response = await request('auth/sign-up/email', 'POST', body, undefined, token);
        expect(response.ok).toBe(false);
        expect(await usable(invite.id)).toHaveLength(1);
      }
      expect((await signup('Retry', token)).status).toBe(200);
    });

    it.each(['account', 'homes', 'home_members', 'session'])(
      'leaves the invite usable when the %s row cannot be saved',
      async (table) => {
        const { invite, token } = await issue();
        await sql`ALTER TABLE ${sql(table)} ADD CONSTRAINT refuse_new CHECK (false) NOT VALID`;
        const log = vi.spyOn(console, 'error').mockImplementation(() => {});
        try {
          expect((await signup('Unsaved', token)).ok).toBe(false);
        } finally {
          log.mockRestore();
          await sql`ALTER TABLE ${sql(table)} DROP CONSTRAINT refuse_new`;
        }
        expect(await usable(invite.id)).toHaveLength(1);
        expect(await sql`SELECT id FROM "user" WHERE name='Unsaved'`).toHaveLength(0);
        expect((await signup('Saved', token)).status).toBe(200);
      },
    );
  });

  it('counts unexpired invites after acquiring the admin lock', async () => {
    await sql`DELETE FROM invites`;
    await sql`INSERT INTO invites(token_hash,created_by,expires_at)
      SELECT gen_random_uuid()::text, ${admin.id}, now()+interval '1 day' FROM generate_series(1,100)`;
    let pending: Promise<Response> | undefined;
    await sql.begin(async (tx) => {
      const [lock] =
        await tx`SELECT pg_backend_pid() AS pid, pg_advisory_xact_lock(hashtext('bounce-admin-roles'))`;
      pending = Promise.resolve(act('invites', 'POST', {}));
      await waitForBlockedRequest(lock!.pid);
      await tx`UPDATE invites SET expires_at=statement_timestamp()`;
    });
    expect((await pending!).status).toBe(201);
  });

  it('enforces the usable limit across concurrent creators', async () => {
    await sql`DELETE FROM invites`;
    await sql`INSERT INTO invites(token_hash,created_by,expires_at)
      SELECT gen_random_uuid()::text, ${admin.id}, now()+interval '1 day' FROM generate_series(1,99)`;
    const results = await Promise.all([act('invites', 'POST', {}), act('invites', 'POST', {})]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  // Last, because each empties the server.
  it.each(['open', 'closed'] as const)(
    'makes the first account the admin while %s, and only the first of two at once',
    async (mode) => {
      await sql`TRUNCATE "user", homes CASCADE`;
      env.REGISTRATION = mode;
      const responses = await Promise.all([signup('One'), signup('Two')]);
      expect(responses.map((r) => r.status).sort()).toEqual(
        mode === 'open' ? [200, 200] : [200, 403],
      );
      const roles = await sql`SELECT role FROM "user" ORDER BY role`;
      expect(roles.map(({ role }) => role)).toEqual(
        mode === 'open' ? ['admin', 'user'] : ['admin'],
      );
    },
  );
});
