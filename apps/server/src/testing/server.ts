import { randomUUID } from 'node:crypto';
import {
  API_PROTOCOL_HEADER,
  API_PROTOCOL_VERSION,
  TIME_ZONE_HEADER,
  txidResponseSchema,
} from '@bounce/shared';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { uuidv7 } from 'uuidv7';
import { expect, vi } from 'vitest';
import { z } from 'zod';
import { migrationsFolder } from '../db/migrations';

/** Set inside a worktree stack (docker-compose.dev.yml), where there is a Postgres to use. */
export const testPostgres = process.env.BOUNCE_TEST_POSTGRES;

const signupResponse = z.object({ user: z.object({ id: z.string() }) });
const origin = 'http://localhost:3000';

export interface TestAccount {
  id: string;
  homeId: string;
  token: string;
  cookie: string;
}

export interface RequestOptions {
  method?: string;
  body?: unknown;
  as?: TestAccount;
  headers?: Record<string, string>;
}

export type TestServer = Awaited<ReturnType<typeof startTestServer>>;

/** The app on an empty database of its own, which `stop` drops. */
export async function startTestServer(name: string) {
  const database = `bounce_${name}_test_${randomUUID().replaceAll('-', '')}`;
  const control = postgres(testPostgres!);
  await control`CREATE DATABASE ${control(database)}`;
  const url = new URL(testPostgres!);
  url.pathname = database;
  vi.stubEnv('DATABASE_URL', url.href);
  const { env } = await import('../env');
  env.REGISTRATION = 'open';
  env.ELECTRIC_SECRET = 'electric-secret';
  const client = await import('../db/client');
  const { sql, db } = client;
  await migrate(db, { migrationsFolder });
  const { SHAPES: shapes } = await import('../routes/shapes');
  const app = (await import('../app')).createApp();

  function request(
    path: string,
    { body, as, headers, method = body === undefined ? 'GET' : 'POST' }: RequestOptions = {},
  ): Promise<Response> {
    return Promise.resolve(
      app.request(`${origin}/api/${path}`, {
        method,
        headers: {
          [API_PROTOCOL_HEADER]: String(API_PROTOCOL_VERSION),
          'Content-Type': 'application/json',
          Origin: origin,
          ...(as ? { Authorization: `Bearer ${as.token}` } : {}),
          ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );
  }

  async function account(zone: string): Promise<TestAccount> {
    const response = await request('auth/sign-up/email', {
      body: { name: '', email: `${randomUUID()}@example.com`, password: 'password123' },
      headers: { [TIME_ZONE_HEADER]: zone },
    });
    const { user } = signupResponse.parse(await response.json());
    const [home] = await sql`SELECT home_id FROM home_members WHERE user_id=${user.id}`;
    return {
      id: user.id,
      homeId: home!.home_id as string,
      token: response.headers.get('set-auth-token')!,
      cookie: response.headers.get('set-cookie')!.split(';')[0]!,
    };
  }

  async function stop() {
    await sql.end();
    // The `postgres` package can still open a connection after `end`: one that was cut off is opened
    // again up to 20 seconds later, and `end` with a timeout doesn't call that off.
    await control`DROP DATABASE IF EXISTS ${control(database)} WITH (FORCE)`;
    await control.end();
    vi.unstubAllEnvs();
  }

  return { sql, db, shapes, app, origin, request, account, stop };
}

/** The txid a write answered with. */
export async function expectTxid(answer: Response | Promise<Response>, status = 200) {
  const response = await answer;
  expect(response.status, await response.clone().text()).toBe(status);
  return txidResponseSchema.strict().parse(await response.json()).txid;
}

export const newTag = (changes: Record<string, unknown> = {}) => ({
  id: uuidv7(),
  name: 'Kitchen',
  icon: null,
  color: null,
  position: 'a0',
  parentId: null,
  ...changes,
});

/** A bounce timer of 14 days, unless told otherwise. */
export const newTracker = (changes: Record<string, unknown> = {}) => ({
  id: uuidv7(),
  name: 'Bed sheets',
  notes: null,
  primaryTagId: null,
  scheduleType: 'relative',
  schedule: { every: 14, unit: 'day' },
  leadDays: null,
  escalation: 'standard',
  priority: 'normal',
  durationMinutes: null,
  energy: null,
  ...changes,
});

/** A completion at noon UTC of a day. */
export const newCompletion = (day: string, changes: Record<string, unknown> = {}) => ({
  id: uuidv7(),
  completedAt: `${day}T12:00:00.000Z`,
  timeKnown: true,
  completedOn: day,
  zone: 'UTC',
  initial: false,
  note: null as string | null,
  ...changes,
});
