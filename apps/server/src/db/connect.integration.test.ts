import { type ChildProcess, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import {
  type AddressInfo,
  createConnection,
  createServer,
  type Server,
  type Socket,
} from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { API_PROTOCOL_HEADER, API_PROTOCOL_VERSION } from '@bounce/shared';
import { sql as raw } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { newTracker } from '../testing/server';
import { connect } from './connect';
import { migrationsFolder } from './migrations';

const base = process.env.BOUNCE_TEST_POSTGRES;

describe.skipIf(!base)('the server on Postgres', () => {
  const name = `bounce_connect_${randomUUID().replaceAll('-', '')}`;
  let control: postgres.Sql;
  let sql: postgres.Sql;
  let url: URL;

  beforeAll(async () => {
    control = connect(base!, { max: 1 });
    await control`CREATE DATABASE ${control(name)}`;
    url = new URL(base!);
    url.pathname = name;
    sql = connect(url.href, { max: 2, onnotice: () => {} });
    await migrate(drizzle(sql), { migrationsFolder });
    await sql`CREATE TABLE notes (id int PRIMARY KEY)`;
  }, 60_000);
  afterAll(async () => {
    await sql?.end();
    if (control) {
      await control`DROP DATABASE IF EXISTS ${control(name)} WITH (FORCE)`;
      await control.end();
    }
  });

  describe('runs a transaction as before', () => {
    const notes = async () => (await sql`SELECT id FROM notes ORDER BY id`).map(({ id }) => id);
    afterEach(async () => void (await sql`TRUNCATE notes`));

    it('that fails by a query, with the error of Postgres and nothing written', async () => {
      const failing = sql.begin(async (tx) => {
        await tx`INSERT INTO notes VALUES (1)`;
        await tx`INSERT INTO notes VALUES (1)`;
      });
      await expect(failing).rejects.toBeInstanceOf(postgres.PostgresError);
      await expect(failing).rejects.toMatchObject({ code: '23505', constraint_name: 'notes_pkey' });
      expect(await notes()).toEqual([]);
    });

    it('that swallowed the error of a query, which still fails it', async () => {
      const failing = sql.begin(async (tx) => {
        await tx`INSERT INTO notes VALUES (1)`;
        await tx`SELECT 1 / 0`.catch(() => {});
      });
      await expect(failing).rejects.toMatchObject({ code: '22012' });
      expect(await notes()).toEqual([]);
    });

    it('with a savepoint that fails, a list of queries, and several at a time', async () => {
      await sql.begin(async (tx) => {
        const failing = tx.savepoint(async (inner) => {
          await inner`INSERT INTO notes VALUES (1)`;
          await inner`INSERT INTO notes VALUES (1)`;
        });
        await expect(failing).rejects.toMatchObject({ code: '23505' });
        await tx.savepoint('named', (inner) => inner`INSERT INTO notes VALUES (2)`);
        await Promise.all([3, 4, 5].map((id) => tx`INSERT INTO notes VALUES (${id})`));
      });
      const lists = await sql.begin((tx) => [tx`SELECT 1 AS a`, tx`SELECT 2 AS a`]);
      expect(lists.map(([row]) => row!.a)).toEqual([1, 2]);
      expect(await notes()).toEqual([2, 3, 4, 5]);
    });

    it('of Drizzle, nested and with its settings', async () => {
      const db = drizzle(sql);
      const settings = await db.transaction(
        async (tx) => {
          const nested = tx.transaction(async (inner) => {
            await inner.execute(raw`SELECT 1 / 0`);
          });
          await expect(nested).rejects.toMatchObject({ cause: { code: '22012' } });
          return tx.execute(raw`
            SELECT current_setting('transaction_isolation') AS isolation,
              current_setting('transaction_read_only') AS read_only`);
        },
        { isolationLevel: 'serializable', accessMode: 'read only' },
      );
      expect([...settings]).toEqual([{ isolation: 'serializable', read_only: 'on' }]);
    });
  });

  it('has its whole pool again after transactions were cut, with nothing left open', async () => {
    const pool = connect(url.href, { max: 3, connection: { application_name: name } });
    // Each at the same time as the other two, so on a connection of its own.
    const whole = async () => {
      const rows = await Promise.all(
        Array.from({ length: 3 }, () =>
          pool.begin((tx) => tx`SELECT pg_backend_pid() AS pid, pg_sleep(0.2)`),
        ),
      );
      return new Set(rows.map(([row]) => row!.pid)).size;
    };
    try {
      for (let round = 0; round < 3; round += 1) {
        // Also right after the cut, when the package has kept why Postgres ended each connection.
        expect(await whole()).toBe(3);
        const cut = Array.from({ length: 3 }, () => pool.begin((tx) => tx`SELECT pg_sleep(30)`));
        const outcomes = Promise.allSettled(cut);
        const asleep = () => sql`
          SELECT pid FROM pg_stat_activity
          WHERE application_name = ${name} AND wait_event = 'PgSleep'`;
        await expect.poll(asleep, { timeout: 5000 }).toHaveLength(3);
        await sql`
          SELECT pg_terminate_backend(pid) FROM pg_stat_activity
          WHERE application_name = ${name}`;
        for (const outcome of await outcomes)
          expect(outcome).toMatchObject({
            status: 'rejected',
            reason: { code: 'CONNECTION_CLOSED' },
          });
      }
      expect(await whole()).toBe(3);
    } finally {
      await pool.end({ timeout: 5 });
    }
    const open = () => sql`SELECT 1 FROM pg_stat_activity WHERE application_name = ${name}`;
    await expect.poll(open).toHaveLength(0);
  }, 30_000);

  describe('when it is cut off', () => {
    let relay: Server | undefined;
    let child: ChildProcess | undefined;
    const pairs = new Set<Socket[]>();

    afterEach(async () => {
      if (child && child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL');
        await once(child, 'exit');
      }
      relay?.close();
      for (const pair of pairs) for (const socket of pair) socket.destroy();
    });

    /** A way to Postgres that is shut, with all its connections, before the first message `at` picks. */
    async function relayed(at: (message: string, from: 'server' | 'postgres') => boolean) {
      let shut = false;
      let onShut = () => {};
      const cut = new Promise<void>((resolve) => (onShut = resolve));
      const open = async (port: number) => {
        relay = createServer((server) => {
          const postgres = createConnection(Number(url.port || 5432), url.hostname);
          const pair = [server, postgres];
          pairs.add(pair);
          const pass = (from: Socket, to: Socket, side: 'server' | 'postgres') =>
            from
              .on('error', () => {})
              .on('close', () => to.destroy())
              .on('data', (data) => {
                if (shut || !at(data.toString('latin1'), side)) return void to.write(data);
                shut = true;
                relay!.close();
                for (const pair of pairs) for (const socket of pair) socket.destroySoon();
                pairs.clear();
                onShut();
              });
          pass(server, postgres, 'server');
          pass(postgres, server, 'postgres');
        }).listen(port, '127.0.0.1');
        await once(relay, 'listening');
        return (relay.address() as AddressInfo).port;
      };
      const port = await open(0);
      const through = new URL(url);
      through.hostname = '127.0.0.1';
      through.port = String(port);
      return { url: through.href, cut, reopen: () => open(port) };
    }

    async function freePort() {
      const server = createServer().listen(0, '127.0.0.1');
      await once(server, 'listening');
      const { port } = server.address() as AddressInfo;
      await new Promise((resolve) => server.close(resolve));
      return port;
    }

    it.each<[string, Parameters<typeof relayed>[0]]>([
      ['before a transaction', (message, from) => from === 'server' && /begin/.test(message)],
      ['as a transaction begins', (message, from) => from === 'postgres' && /BEGIN/.test(message)],
      [
        'in the middle of a transaction',
        (message, from) => from === 'server' && /insert into "trackers"/.test(message),
      ],
      // Written, and the server cannot know: the device sends it again.
      [
        'before it hears of a commit',
        (message, from) => from === 'postgres' && /COMMIT/.test(message),
      ],
    ])(
      '%s, it stays up and takes the change when it is sent again',
      async (_, at) => {
        let armed = false;
        const way = await relayed((message, from) => armed && at(message, from));
        const port = await freePort();
        const server = spawn('node', ['--import', 'tsx', 'src/index.ts'], {
          env: {
            ...process.env,
            DATABASE_URL: way.url,
            PORT: String(port),
            REGISTRATION: 'open',
            WEB_DIST_DIR: '',
            BOUNCE_BACKUPS_DIR: join(tmpdir(), name),
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        child = server;
        let log = '';
        for (const stream of [server.stdout, server.stderr])
          stream.on('data', (chunk) => (log += chunk));
        const ended = once(server, 'exit').then(() => 'ended');

        let token = '';
        const send = (path: string, body: unknown) =>
          fetch(`http://127.0.0.1:${port}/api/${path}`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              origin: process.env.BETTER_AUTH_URL!,
              [API_PROTOCOL_HEADER]: String(API_PROTOCOL_VERSION),
              ...(token ? { authorization: `Bearer ${token}` } : {}),
            },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(10_000),
          });
        await expect.poll(() => log, { timeout: 25_000, interval: 50 }).toMatch(/listening on/);
        const signedUp = await send('auth/sign-up/email', {
          name: '',
          email: `${randomUUID()}@example.com`,
          password: 'password123',
        });
        token = signedUp.headers.get('set-auth-token')!;
        // Not about Postgres, but this is the real server. If it kept an idle connection for less time than
        // a proxy does, it would close one just as the proxy sends a request. Caddy keeps one for 120 seconds.
        const kept = signedUp.headers.get('keep-alive');
        expect(Number(kept?.match(/^timeout=(\d+)/)?.[1])).toBeGreaterThan(120);

        const tracker = newTracker();
        armed = true;
        expect((await send('trackers', tracker)).status, log).toBe(500);
        const later = new Promise((resolve) => setTimeout(resolve, 500, 'still up'));
        expect(await Promise.race([later, ended]), log).toBe('still up');
        await way.reopen();
        const again = async () =>
          send('trackers', tracker).then(
            ({ status }) => status,
            () => null,
          );
        await expect.poll(again, { timeout: 25_000, interval: 200 }).toBeOneOf([200, 201]);
        expect(await sql`SELECT id FROM trackers WHERE id = ${tracker.id}`).toHaveLength(1);
        server.kill('SIGTERM');
        expect(await ended, log).toBe('ended');
        expect(server.exitCode, log).toBe(0);
      },
      60_000,
    );
  });
});
