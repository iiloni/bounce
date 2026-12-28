import { execFile, spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  statfs,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { type AddressInfo, createConnection, createServer, Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import { addDays, dateInZone } from '@bounce/shared';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { migrationsFolder } from '../db/migrations';
import { rescheduleEverything } from '../lib/reminders';
import { browser } from '../testing/push';
import {
  expectTxid,
  newCompletion,
  newTag,
  newTracker,
  startTestServer,
  type TestAccount,
  type TestServer,
  testPostgres,
} from '../testing/server';
import { DATABASE, extractFile, openArchive, writeArchive } from './archive';
import { backUpBeforeUpdate, finishUpdate } from './beforeUpdate';
import { createBackup, restoreBackup } from './operations';
import {
  answerWait,
  connect as connectAs,
  databaseInfo,
  dropLeftScratch,
  lockWait,
  restoreDatabase,
} from './postgres';
import { type BackupConfig, listBackups, readUpdateState } from './store';

vi.mock('../lib/reminders', async (actual) => {
  const reminders = await actual<typeof import('../lib/reminders')>();
  return { ...reminders, rescheduleEverything: vi.fn(reminders.rescheduleEverything) };
});

vi.mock('node:fs/promises', async (actual) => {
  const fs = await actual<typeof import('node:fs/promises')>();
  return { ...fs, statfs: vi.fn(fs.statfs) };
});

const available = Boolean(testPostgres) && spawnSync('pg_dump', ['--version']).status === 0;
const connect = (url: string) => postgres(url, { max: 1, fetch_types: false, onnotice: () => {} });

/**
 * Every table a Bounce server keeps, with the columns that order its rows. Sessions are left out
 * of backups (ADR 0009), and are checked on their own.
 */
const TABLES: Record<string, string> = {
  user: 'id',
  account: 'id',
  verification: 'id',
  invites: 'id',
  homes: 'id',
  home_members: 'home_id, user_id',
  tags: 'home_id, id',
  trackers: 'home_id, id',
  tracker_tags: 'home_id, tracker_id, tag_id',
  completions: 'home_id, id',
  completion_tombstones: 'home_id, id',
  reminders: 'home_id, id',
  user_settings: 'user_id',
  push_subscriptions: 'endpoint, user_id',
  push_keys: 'id',
};

/** Backs up and restores real databases with the real pg_dump, pg_restore and psql. */
describe.skipIf(!available)(
  'backing up and restoring a Bounce server',
  { timeout: 120_000 },
  () => {
    const suffix = randomBytes(6).toString('hex');
    const fresh = `bounce_backup_fresh_${suffix}`;
    let server: TestServer;
    let sql: TestServer['sql'];
    let admin: postgres.Sql;
    let ada: TestAccount;
    let bob: TestAccount;
    let dir: string;
    let config: BackupConfig;
    let sheets: string;
    let filter: string;

    const urlOf = (name: string) => {
      const url = new URL(testPostgres!);
      url.pathname = `/${name}`;
      return url.toString();
    };

    /** Every row of every table, as JSON text so dates and JSON columns compare exactly. */
    async function everything(db: postgres.Sql = sql) {
      const rows: Record<string, unknown> = {};
      for (const [table, order] of Object.entries(TABLES)) {
        rows[table] = await db.unsafe(
          `SELECT row_to_json(t)::text AS row FROM public."${table}" t ORDER BY ${order}`,
        );
      }
      return rows;
    }
    /** The scratch roles and databases of restores, which none should leave behind. */
    const scratch = async () =>
      (
        await admin`
          SELECT rolname AS name FROM pg_roles WHERE rolname LIKE 'bounce_restore_%'
          UNION ALL SELECT datname FROM pg_database WHERE datname LIKE 'bounce_restore_%'`
      ).map((row) => row.name as string);
    const count = async (table: string, db: postgres.Sql = sql) =>
      (await db.unsafe(`SELECT count(*)::int AS n FROM public."${table}"`))[0]!.n as number;

    async function tracker(as: TestAccount, changes: Record<string, unknown> = {}) {
      const body = newTracker(changes);
      await expectTxid(server.request('trackers', { body, as }), 201);
      return body.id;
    }

    beforeAll(async () => {
      server = await startTestServer('backups');
      ({ sql } = server);
      admin = connect(testPostgres!);
      await admin.unsafe(`CREATE DATABASE "${fresh}"`);
      dir = await mkdtemp(join(tmpdir(), 'bounce-restore-'));
      config = {
        databaseUrl: process.env.DATABASE_URL!,
        backupsDir: join(dir, 'backups'),
        migrationsFolder,
        secret: 'a-secret-a-secret-a-secret-a-secret',
        appVersion: '0.1.0',
      };
      await mkdir(config.backupsDir);

      // The first account is the admin.
      ada = await server.account('Europe/Berlin');
      bob = await server.account('UTC');
      const kitchen = newTag();
      await expectTxid(server.request('tags', { body: kitchen, as: ada }), 201);
      const upstairs = newTag();
      await expectTxid(server.request('tags', { body: upstairs, as: ada }), 201);
      sheets = await tracker(ada, { primaryTagId: kitchen.id });
      filter = await tracker(ada, { name: 'Water filter' });
      await tracker(bob, { name: 'Smoke alarm' });
      await expectTxid(
        server.request(`trackers/${sheets}/tags`, { body: { tagId: upstairs.id }, as: ada }),
        201,
      );
      const today = dateInZone(new Date(), 'UTC');
      const done = newCompletion(addDays(today, -3));
      await expectTxid(
        server.request(`trackers/${sheets}/completions`, { body: done, as: ada }),
        201,
      );
      const mistake = newCompletion(addDays(today, -1));
      await expectTxid(
        server.request(`trackers/${sheets}/completions`, { body: mistake, as: ada }),
        201,
      );
      // Removed, so it leaves a tombstone.
      await expectTxid(
        server.request(`trackers/${sheets}/completions/${mistake.id}`, {
          method: 'DELETE',
          as: ada,
        }),
      );
      await expectTxid(
        server.request('reminders', {
          body: {
            id: uuidv7(),
            trackerId: sheets,
            kind: 'due',
            daysBefore: 0,
            time: '09:00',
            repeatDaily: true,
          },
          as: ada,
        }),
        201,
      );
      await expectTxid(
        server.request('reminders', {
          body: {
            id: uuidv7(),
            trackerId: filter,
            kind: 'once',
            localAt: `${addDays(today, 2)}T10:00`,
            timeZone: 'UTC',
            setOn: today,
          },
          as: ada,
        }),
        201,
      );
      await expectTxid(
        server.request('user-settings', {
          method: 'PATCH',
          body: { showHomeFreshness: false, snoozeMinutes: 60 },
          as: bob,
        }),
      );
      const phone = browser();
      const subscribed = await server.request('push/subscriptions', {
        body: { endpoint: phone.endpoint, keys: phone.keys },
        as: ada,
      });
      expect(subscribed.status).toBe(200);
      expect((await server.request('push/key', { as: ada })).status).toBe(200);
      expect((await server.request('admin/invites', { body: {}, as: ada })).status).toBe(201);

      for (const table of Object.keys(TABLES)) {
        if (table !== 'verification') expect(await count(table), table).toBeGreaterThan(0);
      }
      expect(await count('session')).toBeGreaterThan(0);
    }, 120_000);

    afterAll(async () => {
      await admin?.unsafe(`DROP DATABASE IF EXISTS "${fresh}" WITH (FORCE)`);
      await admin?.end();
      await server?.stop();
      if (dir) await rm(dir, { recursive: true, force: true });
    });

    /** What changes after a backup: a tracker goes, an account arrives, the push key changes. */
    async function change() {
      await sql`DELETE FROM trackers WHERE id=${sheets}`;
      await sql`UPDATE user_settings SET snooze_minutes=15`;
      await sql`UPDATE push_keys SET public_key='another', private_key='another'`;
      await sql`DELETE FROM push_subscriptions`;
      await sql`INSERT INTO "user" (id, name, email) VALUES ('eve', 'Eve', 'eve@example.com')`;
    }

    it('puts back every table but sessions, and keeps the database it replaced', async () => {
      const before = await everything();
      const name = await createBackup(config, { kind: 'manual' });
      expect(name).toMatch(/^bounce-backup-.*-manual\.zip$/);
      const [backup] = await listBackups(config);
      expect(backup).toMatchObject({
        name,
        kind: 'manual',
        appVersion: '0.1.0',
        users: 2,
        trackers: 3,
        secretMatches: true,
        problem: null,
      });

      await change();
      const outcome = await restoreBackup(config, join(config.backupsDir, name));
      expect(await everything()).toEqual(before);
      // Sessions are not in the backup, so the ones from before the restore are gone too.
      expect(await count('session')).toBe(0);
      // The role that loaded the dump goes with its scratch database. Another suite's restore
      // may hold its own for a moment.
      await expect.poll(scratch, { timeout: 30_000 }).toEqual([]);

      // The state the restore replaced can itself be restored.
      expect(outcome.safetyBackup).toMatch(/-pre-restore(-\d+)?\.zip$/);
      await restoreBackup(config, join(config.backupsDir, outcome.safetyBackup!));
      expect(await count('user')).toBe(3);
      expect(await sql`SELECT id FROM trackers WHERE id=${sheets}`).toHaveLength(0);
      await restoreBackup(config, join(config.backupsDir, name));
      expect(await everything()).toEqual(before);
    });

    it('restores onto a new server, whose database is empty', async () => {
      const before = await everything();
      const name = await createBackup(config, { kind: 'manual' });
      const outcome = await restoreBackup(
        { ...config, databaseUrl: urlOf(fresh) },
        join(config.backupsDir, name),
      );
      expect(outcome.safetyBackup).toBeNull();
      const restored = connect(urlOf(fresh));
      try {
        expect(await everything(restored)).toEqual(before);
        expect(await count('session', restored)).toBe(0);
      } finally {
        await restored.end();
      }
    });

    it('works out the restored reminders again, without ringing one that has passed', async () => {
      // The scheduler waits for a ring that has just come: the backup has it waiting still,
      // although the live server may have rung it since.
      const passed = new Date(Date.now() - 10 * 60 * 1000);
      const [once] = await sql`
      UPDATE reminders SET local_at=${passed.toISOString().slice(0, 16)}, fire_at=${passed.toISOString()}
      WHERE tracker_id=${filter} RETURNING id`;
      const waiting = await sql`
      SELECT id, fire_at FROM reminders WHERE tracker_id=${sheets}`;
      const name = await createBackup(config, { kind: 'manual' });
      await restoreBackup(config, join(config.backupsDir, name));

      const [restored] = await sql`SELECT fire_at FROM reminders WHERE id=${once!.id}`;
      expect(restored!.fire_at).toBeNull();
      // One that still waits for a ring ahead keeps it.
      expect(await sql`SELECT id, fire_at FROM reminders WHERE tracker_id=${sheets}`).toEqual(
        waiting,
      );
    });

    it('keeps the restore, and rings nothing, when the reminders cannot be worked out', async () => {
      const before = await everything();
      const name = await createBackup(config, { kind: 'manual' });
      await change();
      vi.mocked(rescheduleEverything).mockRejectedValueOnce(new Error('Connection lost'));
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const outcome = await restoreBackup(config, join(config.backupsDir, name));
        expect(outcome.warning).toMatch(/Reminders could not be scheduled/);
        expect(outcome.safetyBackup).toMatch(/-pre-restore(-\d+)?\.zip$/);
      } finally {
        logged.mockRestore();
      }
      expect(await sql`SELECT id FROM reminders WHERE fire_at IS NOT NULL`).toEqual([]);
      expect(await count('reminders')).toBeGreaterThan(0);

      const again = await restoreBackup(config, join(config.backupsDir, name));
      expect(again.warning).toBeNull();
      expect(await everything()).toEqual(before);
    });

    it('leaves the database alone when the backup is damaged or from a newer Bounce', async () => {
      const name = await createBackup(config, { kind: 'manual' });
      const path = join(config.backupsDir, name);
      await change();
      const changed = await everything();
      const safetyBackups = (await listBackups(config)).filter(
        (backup) => backup.kind === 'pre-restore',
      );

      const older = join(dir, 'older-migrations');
      await mkdir(join(older, 'meta'), { recursive: true });
      await writeFile(
        join(older, 'meta', '_journal.json'),
        JSON.stringify({ entries: [{ when: 1 }] }),
      );
      await expect(restoreBackup({ ...config, migrationsFolder: older }, path)).rejects.toThrow(
        /newer version of Bounce/,
      );

      const bytes = await readFile(path);
      bytes.write('XXXX', bytes.indexOf('PGDMP') + 100);
      const damaged = join(dir, 'damaged.zip');
      await writeFile(damaged, bytes);
      await expect(restoreBackup(config, damaged)).rejects.toThrow(/does not match its checksum/);

      // An older Bounce started on a database a newer one has migrated: its rows would land in
      // a schema it does not know.
      await sql`INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ('later', 9999999999999)`;
      await expect(restoreBackup(config, path)).rejects.toThrow(/migrated by a newer version/);
      await sql`DELETE FROM drizzle.__drizzle_migrations WHERE hash = 'later'`;

      expect(await everything()).toEqual(changed);
      expect((await listBackups(config)).filter((backup) => backup.kind === 'pre-restore')).toEqual(
        safetyBackups,
      );
      await restoreBackup(config, path);
    });

    it('does not load a dump as a role that reaches the host without being a superuser', async () => {
      const role = `bounce_test_${suffix}_role`;
      const database = `bounce_test_${suffix}_owned`;
      await admin.unsafe(`CREATE ROLE "${role}" LOGIN PASSWORD 'secret' CREATEDB`);
      await admin.unsafe(`GRANT pg_read_server_files TO "${role}"`);
      await admin.unsafe(`CREATE DATABASE "${database}" OWNER "${role}"`);
      try {
        const url = new URL(urlOf(database));
        url.username = role;
        url.password = 'secret';
        await expect(
          restoreDatabase(url.toString(), join(dir, 'unused.dump'), {
            workDir: dir,
            migrationsFolder,
          }),
        ).rejects.toThrow(/Restore with a superuser/);
        await expect.poll(scratch, { timeout: 30_000 }).toEqual([]);
      } finally {
        await admin.unsafe(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
        await admin.unsafe(`DROP ROLE IF EXISTS "${role}"`);
      }
    });

    it('keeps the copies from before earlier restores when a backup turns out to be no good', async () => {
      const name = await createBackup(config, { kind: 'manual' });
      await restoreBackup(config, join(config.backupsDir, name));
      const copies = async () =>
        (await listBackups(config))
          .filter((backup) => backup.kind === 'pre-restore')
          .map((backup) => backup.name);
      const kept = await copies();
      expect(kept.length).toBeGreaterThan(0);

      // The right checksums around a dump that is no dump.
      const dumpFile = join(dir, 'nonsense.dump');
      await writeFile(dumpFile, 'nonsense');
      const path = join(dir, 'nonsense.zip');
      const { manifest } = await openArchive(join(config.backupsDir, name));
      await writeArchive(path, { ...manifest, createdAt: new Date(), secret: 'any', dumpFile });
      for (let attempt = 0; attempt < 3; attempt += 1) {
        await expect(restoreBackup(config, path)).rejects.toThrow(/pg_restore failed/);
      }
      expect(await copies()).toEqual(kept);

      // Nor one for a restore onto tables that are not this version's.
      await sql`CREATE TABLE operators_own (a int)`;
      try {
        await expect(restoreBackup(config, join(config.backupsDir, name))).rejects.toThrow(
          /tables do not match/,
        );
      } finally {
        await sql`DROP TABLE operators_own`;
      }
      expect(await copies()).toEqual(kept);
    });

    it('counts no deleted trackers, which nobody sees', async () => {
      const { trackers } = await databaseInfo(config.databaseUrl);
      await sql`UPDATE trackers SET deleted_at=now() WHERE id=${filter}`;
      try {
        expect((await databaseInfo(config.databaseUrl)).trackers).toBe(trackers - 1);
      } finally {
        await sql`UPDATE trackers SET deleted_at=NULL WHERE id=${filter}`;
      }
    });

    it('refuses a backup that would leave nobody in charge', async () => {
      const copies = async () =>
        (await listBackups(config)).filter((backup) => backup.kind === 'pre-restore').length;
      const [before, kept] = [await everything(), await copies()];
      await sql`UPDATE "user" SET role='user'`;
      const name = await createBackup(config, { kind: 'manual' });
      await sql`UPDATE "user" SET role='admin' WHERE id=${ada.id}`;
      await expect(restoreBackup(config, join(config.backupsDir, name))).rejects.toThrow(
        /no admin account/,
      );
      expect(await everything()).toEqual(before);
      expect(await copies()).toBe(kept);
    });

    it('keeps no copy of a server without accounts, which could not be restored', async () => {
      const name = await createBackup(config, { kind: 'manual' });
      const empty = `bounce_backup_empty_${suffix}`;
      await admin.unsafe(`CREATE DATABASE "${empty}"`);
      const db = connect(urlOf(empty));
      try {
        await migrate(drizzle(db), { migrationsFolder });
        const outcome = await restoreBackup(
          { ...config, databaseUrl: urlOf(empty) },
          join(config.backupsDir, name),
        );
        expect(outcome.safetyBackup).toBeNull();
        expect(await count('user', db)).toBe(2);
      } finally {
        await db.end();
        await admin.unsafe(`DROP DATABASE IF EXISTS "${empty}" WITH (FORCE)`);
      }
    });

    it('leaves the data alone when it is killed, and the next one clears up after it', async () => {
      const name = await createBackup(config, { kind: 'manual' });
      await change();
      const changed = await everything();
      const others = await scratch();
      const holder = connect(config.databaseUrl);
      let killed: string[] = [];
      try {
        // Held here, the restore gets as far as emptying the tables and waits.
        await holder.begin(async (tx) => {
          await tx`LOCK TABLE trackers IN ACCESS SHARE MODE`;
          const restore = spawn(
            join(import.meta.dirname, '../../node_modules/.bin/tsx'),
            [
              join(import.meta.dirname, 'cli.ts'),
              'restore',
              join(config.backupsDir, name),
              '--yes',
            ],
            {
              detached: true,
              stdio: 'ignore',
              env: {
                ...process.env,
                DATABASE_URL: config.databaseUrl,
                BOUNCE_BACKUPS_DIR: config.backupsDir,
              },
            },
          );
          const exited = once(restore, 'exit');
          await expect
            .poll(
              async () =>
                (
                  await admin`SELECT 1 FROM pg_stat_activity
                  WHERE query LIKE 'TRUNCATE TABLE%' AND wait_event_type = 'Lock'
                    AND datname = ${new URL(config.databaseUrl).pathname.slice(1)}`
                ).length,
              { timeout: 60_000 },
            )
            .toBeGreaterThan(0);
          killed = (await scratch()).filter((left) => !others.includes(left));
          // It and the psql it started, as when a container is stopped for good.
          process.kill(-restore.pid!, 'SIGKILL');
          await exited;
        });
      } finally {
        await holder.end();
      }
      // The database and the role that loaded it.
      expect(killed.length).toBeGreaterThanOrEqual(2);
      expect(await everything()).toEqual(changed);

      await restoreBackup(config, join(config.backupsDir, name));
      const left = await scratch();
      expect(killed.filter((name) => left.includes(name))).toEqual([]);
    });

    /** Another way to the database, which can be cut without touching Postgres itself. */
    async function proxied(onSent = (_data: Buffer, _cut: () => void) => {}) {
      const real = new URL(config.databaseUrl);
      const sockets: Socket[] = [];
      let away = false;
      const proxy = createServer((client) => {
        if (away) return void client.on('error', () => {}).end();
        const upstream = createConnection(Number(real.port || 5432), real.hostname);
        for (const socket of [client, upstream]) sockets.push(socket.on('error', () => {}));
        client.on('data', (data) =>
          onSent(data, () => {
            for (const socket of [client, upstream]) socket.destroy();
          }),
        );
        client.pipe(upstream).pipe(client);
      }).listen(0, '127.0.0.1');
      await once(proxy, 'listening');
      const url = new URL(real);
      url.hostname = '127.0.0.1';
      url.port = String((proxy.address() as AddressInfo).port);
      /** One that `listens` on takes connections all the same, and closes them. */
      const cut = ({ listens = false } = {}) => {
        away = true;
        if (!listens) proxy.close();
        for (const socket of sockets) socket.destroy();
      };
      return { url: url.href, cut };
    }

    describe('when Postgres goes away while a connection waits for its answer', () => {
      const soon = (work: Promise<unknown>) =>
        Promise.race([
          work.then(
            () => 'done',
            () => 'failed',
          ),
          sleep(30_000, 'still running'),
        ]);

      it.each([
        ['restore', 'Postgres', false],
        ['query', 'Postgres', false],
        ['restore', 'only what is behind a proxy', true],
        ['query', 'only what is behind a proxy', true],
      ])('ends a %s when %s goes away', async (kind, _, listens) => {
        const name = await createBackup(config, { kind: 'manual' });
        const workDir = await mkdtemp(join(dir, 'work-'));
        const dumpFile = join(workDir, DATABASE);
        await extractFile(await openArchive(join(config.backupsDir, name)), DATABASE, dumpFile);
        const before = await everything();
        const others = await scratch();
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
        const { url, cut } = await proxied();
        const holder = connect(config.databaseUrl);
        const usual = answerWait.ms;
        answerWait.ms = 3000;
        try {
          await holder.begin(async (tx) => {
            await tx`LOCK TABLE drizzle.__drizzle_migrations`;
            const outcome = soon(
              kind === 'restore'
                ? restoreDatabase(url, dumpFile, { workDir, migrationsFolder, migrated: true })
                : databaseInfo(url),
            );
            await expect
              .poll(
                () => admin`
                  SELECT 1 FROM pg_locks JOIN pg_database ON pg_database.oid = database
                  WHERE datname = ${new URL(config.databaseUrl).pathname.slice(1)} AND NOT granted`,
                { timeout: 30_000 },
              )
              .toHaveLength(1);
            cut({ listens });
            expect(await outcome).toBe('failed');
          });
        } finally {
          answerWait.ms = usual;
          cut();
          await holder.end();
          logged.mockRestore();
        }
        expect(await everything()).toEqual(before);
        // The restore could not clear up after itself. The next look does.
        const left = (await scratch()).filter((name) => !others.includes(name));
        if (kind === 'restore') expect(left.length).toBeGreaterThanOrEqual(2);
        await expect
          .poll(
            async () => {
              await dropLeftScratch(config.databaseUrl);
              return (await scratch()).filter((name) => left.includes(name));
            },
            { timeout: 30_000 },
          )
          .toEqual([]);
      });

      it('ends a restore that is working out the reminders, which stands', async () => {
        const name = await createBackup(config, { kind: 'manual' });
        const { url, cut } = await proxied();
        vi.mocked(rescheduleEverything).mockImplementationOnce(async (database) => {
          setTimeout(() => cut(), 200);
          // Postgres sleeps on after the cut. Longer would keep later tests from freeing their rows.
          await database.transaction((tx) => tx.execute('SELECT pg_sleep(2)'));
        });
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
        try {
          const path = join(config.backupsDir, name);
          const restoring = restoreBackup({ ...config, databaseUrl: url }, path);
          expect(await soon(restoring)).toBe('done');
          expect((await restoring).warning).toMatch(/Reminders could not be scheduled/);
        } finally {
          cut();
          logged.mockRestore();
        }
        await restoreBackup(config, join(config.backupsDir, name));
      });
    });

    it('ends a restore that is cut off as it clears up, by a proxy that then has no Postgres', async () => {
      const name = await createBackup(config, { kind: 'manual' });
      const workDir = await mkdtemp(join(dir, 'work-'));
      const dumpFile = join(workDir, DATABASE);
      await extractFile(await openArchive(join(config.backupsDir, name)), DATABASE, dumpFile);
      const others = await scratch();
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      const usual = answerWait.ms;
      answerWait.ms = 3000;
      const { url, cut } = await proxied((data) => {
        if (/DROP DATABASE/.test(data.toString('latin1'))) cut({ listens: true });
      });
      try {
        const restoring = restoreDatabase(url, dumpFile, {
          workDir,
          migrationsFolder,
          migrated: true,
        }).then(() => 'done', String);
        expect(await Promise.race([restoring, sleep(30_000, 'still running')])).toBe('done');
        // Neither the database nor its role could be dropped.
        expect(logged).toHaveBeenCalledTimes(2);
      } finally {
        answerWait.ms = usual;
        cut();
        logged.mockRestore();
      }
      await expect
        .poll(
          async () => {
            await dropLeftScratch(config.databaseUrl);
            return (await scratch()).filter((name) => !others.includes(name));
          },
          { timeout: 30_000 },
        )
        .toEqual([]);
    });

    it('leaves no error uncaught when it is cut off just as it connects again', async () => {
      // While a transaction's connection asks for the types of arrays, the error of that query
      // reaches nobody. It stops a server, and fails this run as an unhandled one.
      const opened = vi.spyOn(Socket.prototype, 'connect');
      let again = false;
      let drops: (() => void)[] = [];
      const { url, cut } = await proxied((data, drop) => {
        drops.push(drop);
        if (again && data.includes('pg_catalog.pg_type')) drop();
      });
      const db = await connectAs(url);
      const uncaught = vi.fn();
      process.on('unhandledRejection', uncaught);
      try {
        await db`SELECT 1`;
        again = true;
        // The proxy's own go to Postgres. A transaction that starts before the client has heard that
        // its connection is gone fails with it, however long ago that was on a busy machine.
        const { port } = new URL(url);
        const own = (opened.mock.contexts as Socket[]).find(
          (_, at) => String(opened.mock.calls[at]![0]) === port,
        )!;
        const closed = new Promise((resolve) => own.once('close', resolve));
        for (const drop of drops) drop();
        drops = [];
        await closed;
        const answer = db.begin((tx) => tx`SELECT 1 AS one`).then(([row]) => row, String);
        expect(await Promise.race([answer, sleep(5000, 'still waiting')])).toEqual({ one: 1 });
        expect(uncaught).not.toHaveBeenCalled();
      } finally {
        opened.mockRestore();
        process.off('unhandledRejection', uncaught);
        await db.end({ timeout: 1 });
        cut();
      }
    });

    it('marks a restore as under way whatever the database URL calls the server', async () => {
      const url = new URL(config.databaseUrl);
      url.searchParams.set('application_name', 'bounce-at-home');
      const restoring = await connectAs(url.href, 'bounce_restore_0123456789ab');
      try {
        expect(await restoring`SELECT current_setting('application_name') AS name`).toEqual([
          { name: 'bounce_restore_0123456789ab' },
        ]);
      } finally {
        await restoring.end();
      }
    });

    it('clears away no copy that a restore elsewhere is using', async () => {
      const [left, used] = ['a', 'b'].map((id) => `bounce_restore_${id}${suffix.slice(1)}`) as [
        string,
        string,
      ];
      const ours = async () => (await scratch()).filter((name) => [left, used].includes(name));
      for (const name of [left, used]) {
        await admin.unsafe(`CREATE ROLE "${name}"`);
        await admin.unsafe(`CREATE DATABASE "${name}" OWNER "${name}"`);
      }
      const restoring = postgres(testPostgres!, { max: 1, connection: { application_name: used } });
      try {
        await restoring`SELECT 1`;
        await dropLeftScratch(config.databaseUrl);
        expect(await ours()).toEqual([used, used]);
      } finally {
        await restoring.end();
      }
      await expect
        .poll(async () => {
          await dropLeftScratch(config.databaseUrl);
          return ours();
        })
        .toEqual([]);
    });

    it('does not start without the room it needs: a Postgres on the same disk would stop', async () => {
      const name = await createBackup(config, { kind: 'manual' });
      const path = join(config.backupsDir, name);
      const before = await everything();
      const backups = await listBackups(config);
      const space = (megabytes: number) =>
        vi.mocked(statfs).mockResolvedValueOnce({ bavail: megabytes, bsize: 1024 * 1024 } as never);
      space(80);
      const refusal = await restoreBackup(config, path).catch(String);
      expect(refusal).toMatch(/MB of free space/);
      // Nor with room for the copies of the data alone, and none for what Postgres logs meanwhile.
      const { size } = await databaseInfo(config.databaseUrl);
      const free = 64 * 1024 * 1024 + 7.5 * size!;
      vi.mocked(statfs).mockResolvedValueOnce({ bavail: free, bsize: 1 } as never);
      await expect(restoreBackup(config, path)).rejects.toThrow(/MB of free space/);
      // The space it names is all that has to be free.
      space(Number(/about (\d+) MB/.exec(String(refusal))![1]));
      await restoreBackup(config, path);
      // Whoever knows that the database is on another disk may go ahead.
      vi.mocked(statfs).mockResolvedValue({ bavail: 80, bsize: 1024 * 1024 } as never);
      await restoreBackup(config, path, { checkSpace: false });
      vi.mocked(statfs).mockReset();
      backups.splice(0, backups.length, ...(await listBackups(config)));
      space(60);
      await expect(createBackup(config, { kind: 'manual' })).rejects.toThrow(/not enough free/);
      // The disk fills up while the dump is made.
      vi.mocked(statfs).mockResolvedValue({ bavail: 60, bsize: 1024 * 1024 } as never);
      space(70);
      await expect(createBackup(config, { kind: 'manual' })).rejects.toThrow(/not enough free/);
      vi.mocked(statfs).mockReset();
      expect(await everything()).toEqual(before);
      expect(await listBackups(config)).toEqual(backups);

      // Less than the database takes, but a dump is far smaller: this one must not be refused, or
      // a server would not start after an update.
      vi.mocked(statfs).mockResolvedValue({ bavail: 66, bsize: 1024 * 1024 } as never);
      try {
        expect(await createBackup(config, { kind: 'manual' })).toMatch(/-manual(-\d+)?\.zip$/);
      } finally {
        vi.mocked(statfs).mockReset();
      }
    });

    /** The same backup as a release made it that did not note the size of the database. */
    async function unsized(name: string) {
      const archive = await openArchive(join(config.backupsDir, name));
      const dumpFile = join(dir, 'earlier.dump');
      await extractFile(archive, DATABASE, dumpFile);
      const { kind, appVersion, database } = archive.manifest;
      const { size: _, ...earlier } = database;
      const path = join(dir, `earlier-${uuidv7()}.zip`);
      await writeArchive(path, {
        kind,
        appVersion,
        database: earlier,
        createdAt: new Date(),
        secret: config.secret,
        dumpFile,
      });
      return path;
    }
    const MB = 1024 * 1024;
    /** What a restore that has 80 MB says it needs. */
    async function askedFor(path: string) {
      vi.mocked(statfs).mockResolvedValueOnce({ bavail: 80, bsize: MB } as never);
      const refusal = await restoreBackup(config, path).catch(String);
      return Number(/about (\d+) MB of free space/.exec(String(refusal))?.[1]);
    }

    it('restores a backup from before they noted the size of the database', async () => {
      const path = await unsized(await createBackup(config, { kind: 'manual' }));
      const before = await everything();
      await change();
      // Its size is worked out from its rows.
      expect(await askedFor(path)).toBeGreaterThan(80);
      await restoreBackup(config, path);
      expect(await everything()).toEqual(before);
    });

    it('asks for enough also when small rows take far more room than their dump', async () => {
      const before = await everything();
      // Every tracker with every tag, one tracker after another: ids that repeat, and two indexes.
      const [{ home }] = (await sql`SELECT home_id AS home FROM trackers WHERE id=${sheets}`) as [
        { home: string },
      ];
      await sql`INSERT INTO tags (home_id, id, name)
        SELECT ${home}, md5('tag' || i)::uuid, 'Tag ' || i FROM generate_series(1, 200) i`;
      await sql`INSERT INTO trackers (home_id, id, name, schedule_type, schedule, escalation, priority)
        SELECT ${home}, md5('tracker' || i)::uuid, 'Chore ' || i, schedule_type, schedule, escalation, priority
        FROM trackers, generate_series(1, 400) i WHERE id=${sheets}`;
      await sql`INSERT INTO tracker_tags (home_id, tracker_id, tag_id)
        SELECT ${home}, md5('tracker' || i)::uuid, md5('tag' || j)::uuid
        FROM generate_series(1, 400) i, generate_series(1, 200) j ORDER BY i, j`;
      let path: string;
      let loaded: number;
      try {
        await sql`VACUUM FULL`;
        loaded = (await databaseInfo(config.databaseUrl)).size!;
        path = await unsized(await createBackup(config, { kind: 'manual' }));
      } finally {
        await sql`DELETE FROM tracker_tags WHERE tag_id IN (SELECT id FROM tags WHERE name LIKE 'Tag %')`;
        await sql`DELETE FROM trackers WHERE name LIKE 'Chore %'`;
        await sql`DELETE FROM tags WHERE name LIKE 'Tag %'`;
        await sql`VACUUM FULL`;
      }
      expect(await everything()).toEqual(before);
      // As for a backup that says its size, beside what always stays free.
      expect(await askedFor(path)).toBeGreaterThan(64 + (7 * loaded) / MB);
    });

    it('asks for the room that text which repeats itself takes once it is written out', async () => {
      const before = await everything();
      const text = 'lorem ipsum '.repeat(80_000);
      const blocks = JSON.stringify([{ type: 'paragraph', content: [{ type: 'text', text }] }]);
      const [{ home }] = (await sql`SELECT home_id AS home FROM trackers WHERE id=${sheets}`) as [
        { home: string },
      ];
      await sql`VACUUM FULL`;
      // As large as the server takes a note, a hundred times.
      await sql`INSERT INTO trackers (home_id, id, name, notes, schedule_type, schedule, escalation, priority)
        SELECT ${home}, md5('note' || i)::uuid, 'Note ' || i, ${blocks}::text::jsonb, schedule_type, schedule, escalation, priority
        FROM trackers, generate_series(1, 100) i WHERE id=${sheets}`;
      const written = (100 * blocks.length) / MB;
      let name: string;
      let size: number;
      try {
        size = (await databaseInfo(config.databaseUrl)).size! / MB;
        name = await createBackup(config, { kind: 'manual' });
      } finally {
        await sql`DELETE FROM trackers WHERE name LIKE 'Note %'`;
        await sql`VACUUM FULL`;
      }
      expect(await everything()).toEqual(before);
      expect(written).toBeGreaterThan(5 * size);
      for (const path of [join(config.backupsDir, name), await unsized(name)]) {
        const needed = await askedFor(path);
        // The text, what Postgres takes besides, and what always stays free.
        expect(needed).toBeGreaterThan(64 + written + 6 * size);
        // The space it names is all that has to be free.
        vi.mocked(statfs).mockResolvedValueOnce({ bavail: needed, bsize: MB } as never);
        await restoreBackup(config, path);
        expect(await count('trackers')).toBeGreaterThan(100);
        await sql`DELETE FROM trackers WHERE name LIKE 'Note %'`;
        await sql`VACUUM FULL`;
      }
      expect(await everything()).toEqual(before);
    });

    it('says that a file it is given is not there', async () => {
      // The restore that was killed above left its own.
      const work = () => readdir(join(config.backupsDir, '.tmp'));
      const before = await work();
      const missing = join(dir, 'missing.zip');
      for (const command of ['import', 'inspect', 'restore']) {
        const { status, stderr } = spawnSync(
          join(import.meta.dirname, '../../node_modules/.bin/tsx'),
          [join(import.meta.dirname, 'cli.ts'), command, missing, '--yes'],
          { encoding: 'utf8', env: { ...process.env, BOUNCE_BACKUPS_DIR: config.backupsDir } },
        );
        expect(stderr, command).toBe(`There is no file at ${missing}.\n`);
        expect(status, command).toBe(1);
      }
      expect(await work()).toEqual(before);
    });

    it('gives up on a table that another session holds, rather than waiting for good', async () => {
      const name = await createBackup(config, { kind: 'manual' });
      const before = await everything();
      const usual = lockWait.ms;
      lockWait.ms = 500;
      const holder = connect(config.databaseUrl);
      const outcomeWhile = async (table: string, mode: string, work: () => Promise<unknown>) => {
        let settled: Promise<string>;
        const outcome = await holder.begin(async (tx) => {
          await tx.unsafe(`LOCK TABLE ${table} IN ${mode} MODE`);
          settled = work().then(
            () => 'done',
            () => 'failed',
          );
          return Promise.race([settled, sleep(20_000, 'still waiting')]);
        });
        await settled!;
        return outcome;
      };
      try {
        const backUp = () => createBackup(config, { kind: 'manual' });
        // One that is counted for the manifest, and one that only pg_dump reads.
        expect(await outcomeWhile('trackers', 'ACCESS EXCLUSIVE', backUp)).toBe('failed');
        expect(await outcomeWhile('completions', 'ACCESS EXCLUSIVE', backUp)).toBe('failed');
        const restore = () => restoreBackup(config, join(config.backupsDir, name));
        expect(await outcomeWhile('trackers', 'ACCESS SHARE', restore)).toBe('failed');
        expect(await everything()).toEqual(before);
      } finally {
        lockWait.ms = usual;
        await holder.end();
      }
    });

    it('has Postgres let go of the tables soon after a restore whose container is gone', async () => {
      // Only a lost network shows it, so this reads what the session that holds the locks has set.
      const name = await createBackup(config, { kind: 'manual' });
      await sql.unsafe(`
        CREATE FUNCTION say_timeouts() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'quiet for %, unanswered for %',
          current_setting('tcp_keepalives_idle'), current_setting('tcp_user_timeout'); END $$;
        CREATE TRIGGER say BEFORE INSERT ON trackers FOR EACH ROW EXECUTE FUNCTION say_timeouts()`);
      try {
        await expect(restoreBackup(config, join(config.backupsDir, name))).rejects.toThrow(
          /quiet for 20s?, unanswered for 50(s|000)/,
        );
      } finally {
        await sql`DROP FUNCTION say_timeouts() CASCADE`;
      }
    });

    it('gives up on a held table also when its connection was cut off on the way', async () => {
      const name = await createBackup(config, { kind: 'manual' });
      const before = await everything();
      const workDir = await mkdtemp(join(dir, 'work-'));
      const dumpFile = join(workDir, DATABASE);
      await extractFile(await openArchive(join(config.backupsDir, name)), DATABASE, dumpFile);
      const database = new URL(config.databaseUrl).pathname.slice(1);
      const usual = lockWait.ms;
      lockWait.ms = 500;
      const holder = connect(config.databaseUrl);
      let release = () => {};
      let holding: Promise<unknown> = Promise.resolve();
      try {
        const restoring = restoreDatabase(config.databaseUrl, dumpFile, {
          workDir,
          migrationsFolder,
          migrated: true,
          // The restore's own connection has had nothing to do since before the dump was loaded.
          beforeReplace: async () => {
            const ended = await admin`
              SELECT pg_terminate_backend(pid) FROM pg_stat_activity
              WHERE application_name LIKE 'bounce_restore_%' AND datname = ${database}`;
            expect(ended).toHaveLength(1);
            await new Promise<void>((held) => {
              holding = holder.begin(async (tx) => {
                await tx`LOCK TABLE drizzle.__drizzle_migrations`;
                held();
                await new Promise<void>((done) => {
                  release = done;
                });
              });
            });
          },
        }).then(
          () => 'done',
          (error: unknown) => `${error} ${error instanceof Error ? error.cause : ''}`,
        );
        expect(await Promise.race([restoring, sleep(20_000, 'still waiting')])).toMatch(
          /lock timeout/,
        );
      } finally {
        lockWait.ms = usual;
        release();
        await holding;
        await holder.end();
      }
      expect(await everything()).toEqual(before);
    });

    it('keeps its scratch copy while the backup loads, also without its own connection', async () => {
      const before = await everything();
      const database = new URL(config.databaseUrl).pathname.slice(1);
      // Takes its time again as the backup loads. Views are not among the tables that must match.
      await sql`CREATE MATERIALIZED VIEW slow AS SELECT pg_sleep(2)::text AS slept`;
      try {
        const name = await createBackup(config, { kind: 'manual' });
        const restoring = restoreBackup(config, join(config.backupsDir, name)).then(
          () => 'restored',
          String,
        );
        let loading = '';
        await expect
          .poll(
            async () => {
              const [found] = await admin`
                SELECT datname AS name FROM pg_stat_activity
                WHERE datname LIKE 'bounce_restore_%' AND query LIKE '%REFRESH MATERIALIZED VIEW%'
                  AND datname IN (SELECT application_name FROM pg_stat_activity WHERE datname = ${database})`;
              loading = found?.name ?? '';
              return loading;
            },
            { timeout: 30_000 },
          )
          .not.toBe('');
        // Postgres lets go of whatever loads it as soon as of the rest.
        expect(
          await admin`
            SELECT array_to_string(setconfig, ' ') AS set FROM pg_db_role_setting
            JOIN pg_database ON pg_database.oid = setdatabase WHERE datname = ${loading}`,
        ).toEqual([
          { set: expect.stringMatching(/tcp_keepalives_idle=20.*tcp_user_timeout=50000/) },
        ]);
        const ended = await admin`
          SELECT pg_terminate_backend(pid) FROM pg_stat_activity
          WHERE application_name = ${loading} AND datname = ${database}`;
        expect(ended).toHaveLength(1);
        await expect
          .poll(
            () => admin`
            SELECT 1 FROM pg_stat_activity
            WHERE application_name = ${loading} AND datname = ${database}`,
          )
          .toHaveLength(0);
        // As another server on the same Postgres would.
        await dropLeftScratch(config.databaseUrl);
        expect(await restoring).toBe('restored');
        expect(await scratch()).not.toContain(loading);
      } finally {
        await sql`DROP MATERIALIZED VIEW slow`;
      }
      expect(await everything()).toEqual(before);
    });

    describe('before an update', () => {
      const DAY = 24 * 60 * 60 * 1000;
      let updating: BackupConfig;
      let folder = 0;
      beforeEach(async () => {
        const backupsDir = join(dir, `update-${folder++}`);
        await mkdir(backupsDir);
        updating = { ...config, backupsDir };
      });
      const updateBackups = async () => (await listBackups(updating)).map(({ name }) => name);

      it('backs up once for a new release, however often the server restarts', async () => {
        // The first start of this release: nothing has run here before.
        expect(await backUpBeforeUpdate(updating, 2)).toBeNull();
        await finishUpdate(updating);
        expect(await backUpBeforeUpdate(updating, 2)).toBeNull();

        const next = { ...updating, appVersion: '0.2.0' };
        const name = await backUpBeforeUpdate(next, 2);
        expect(name).toMatch(/-update\.zip$/);
        expect((await stat(join(updating.backupsDir, name!))).size).toBeGreaterThan(0);
        // It never got to start, all day long: the data is the same and has its backup.
        const tomorrow = Date.now() + DAY;
        expect(await backUpBeforeUpdate(next, 2, tomorrow)).toBeNull();
        expect(await updateBackups()).toEqual([name]);

        // Started in the end, and later updated again.
        await finishUpdate(next);
        expect(await backUpBeforeUpdate(next, 2, tomorrow)).toBeNull();
        const later = { ...next, appVersion: '0.3.0' };
        expect(await backUpBeforeUpdate(later, 2, tomorrow)).not.toBeNull();
        await finishUpdate(later);
        const last = await backUpBeforeUpdate({ ...later, appVersion: '0.4.0' }, 2, tomorrow);
        // Only so many are kept.
        expect(await updateBackups()).toHaveLength(2);
        expect(await updateBackups()).toContain(last);
        expect(await updateBackups()).not.toContain(name);
      });

      it('takes a backup made just before the update, but not one from before the last', async () => {
        await finishUpdate(updating);
        const next = { ...updating, appVersion: '0.2.0' };
        expect(await backUpBeforeUpdate(next, 9)).not.toBeNull();
        await finishUpdate(next, new Date(Date.now() + 1000));
        // Minutes later a fix for it comes, and the data has changed.
        const fix = { ...updating, appVersion: '0.2.1' };
        expect(await backUpBeforeUpdate(fix, 9, Date.now() + 60_000)).not.toBeNull();
        await finishUpdate(fix, new Date(Date.now() - 60_000));
        // One that `backup.sh create --kind update` made on the way to the next.
        await createBackup(updating, { kind: 'update' });
        const last = { ...updating, appVersion: '0.3.0' };
        expect(await backUpBeforeUpdate(last, 9)).toBeNull();
        // It was that update's, also where the image does not say its release.
        await finishUpdate({ ...last, appVersion: null }, new Date(Date.now() + 1000));
        expect((await readUpdateState(updating.backupsDir)).finishedAt).not.toBeNull();
        expect(
          await backUpBeforeUpdate({ ...last, appVersion: '0.4.0' }, 9, Date.now() + 60_000),
        ).not.toBeNull();
      });

      it('counts a waiting migration as an update, whatever the release says', async () => {
        const [latest] = await sql`
          DELETE FROM drizzle.__drizzle_migrations
          WHERE created_at = (SELECT max(created_at) FROM drizzle.__drizzle_migrations)
          RETURNING hash, created_at`;
        try {
          expect(await backUpBeforeUpdate({ ...updating, appVersion: null }, 2)).toMatch(
            /-update\.zip$/,
          );
        } finally {
          await sql`INSERT INTO drizzle.__drizzle_migrations (hash, created_at)
            VALUES (${latest!.hash}, ${latest!.created_at})`;
        }
      });

      it('knows of an update without a release or a backup of its own', async () => {
        const unreleased = { ...updating, appVersion: null };
        await finishUpdate(unreleased, new Date(Date.now() - DAY));
        await createBackup(unreleased, { kind: 'update' });
        // Update backups are off for this one, so nothing looks for its backup.
        await finishUpdate(unreleased, new Date(Date.now() + 1000));
        const [latest] = await sql`
          DELETE FROM drizzle.__drizzle_migrations
          WHERE created_at = (SELECT max(created_at) FROM drizzle.__drizzle_migrations)
          RETURNING hash, created_at`;
        try {
          expect(await backUpBeforeUpdate(unreleased, 9)).toMatch(/-update/);
        } finally {
          await sql`INSERT INTO drizzle.__drizzle_migrations (hash, created_at)
            VALUES (${latest!.hash}, ${latest!.created_at})`;
        }
      });

      it('knows that a server which makes no such backups has started since', async () => {
        await finishUpdate(updating);
        const next = { ...updating, appVersion: '0.2.0' };
        const first = await backUpBeforeUpdate(next, 9);
        expect(first).not.toBeNull();
        // It does not start, and the old version runs on without them for a while.
        await promisify(execFile)(
          join(import.meta.dirname, '../../node_modules/.bin/tsx'),
          [join(import.meta.dirname, '../db/migrate.ts')],
          {
            env: {
              ...process.env,
              DATABASE_URL: updating.databaseUrl,
              BOUNCE_BACKUPS_DIR: updating.backupsDir,
              BOUNCE_VERSION: updating.appVersion!,
              BOUNCE_UPDATE_BACKUPS: 'false',
            },
          },
        );
        expect(await backUpBeforeUpdate(next, 9)).not.toBeNull();
        expect(await updateBackups()).toHaveLength(2);
      });

      it('knows the release that ran before it kept more than that', async () => {
        await writeFile(join(updating.backupsDir, '.last-version'), '0.1.0\n');
        expect(await backUpBeforeUpdate(updating, 2)).toBeNull();
        const next = { ...updating, appVersion: '0.2.0' };
        expect(await backUpBeforeUpdate(next, 2)).toMatch(/-update\.zip$/);
        // It fails, and that release, which would not note it, may have run since.
        const later = Date.now() + 5 * 60 * 60 * 1000;
        expect(await backUpBeforeUpdate(next, 2, later)).toMatch(/-update(-1)?\.zip$/);
      });

      describe('after going back to a release that notes its version alone', () => {
        // As `v0.2.1-preview` does it, once it has made its own backup.
        const runEarlier = (at = new Date()) => {
          const note = join(updating.backupsDir, '.last-version');
          return writeFile(note, '0.0.9\n').then(() => utimes(note, at, at));
        };

        it('backs up for the same update again, whose first backup is out of date', async () => {
          await finishUpdate(updating, new Date(Date.now() - DAY));
          const next = { ...updating, appVersion: '0.2.0' };
          const first = await backUpBeforeUpdate(next, 9);
          expect(first).not.toBeNull();
          // It fails, and the data changes under the earlier release, if only for minutes.
          await runEarlier(new Date(Date.now() + 1000));
          const second = await backUpBeforeUpdate(next, 9, Date.now() + 60_000);
          expect(second).not.toBeNull();
          // It fails again. The earlier release has no new version to note this time.
          expect(await backUpBeforeUpdate(next, 9, Date.now() + 5 * 60 * 60 * 1000)).not.toBeNull();
          expect(await updateBackups()).toHaveLength(3);
        });

        it('backs up before the release that ran before it runs again', async () => {
          await finishUpdate(updating, new Date(Date.now() - DAY));
          expect(await backUpBeforeUpdate(updating, 9)).toBeNull();
          await runEarlier();
          expect(await backUpBeforeUpdate(updating, 9)).toMatch(/-update\.zip$/);
          await finishUpdate(updating);
          expect(await backUpBeforeUpdate(updating, 9)).toBeNull();
        });

        it('tells that release which one ran last', async () => {
          await finishUpdate(updating);
          const note = join(updating.backupsDir, '.last-version');
          expect(await readFile(note, 'utf8')).toBe('0.1.0\n');
        });

        it('backs up when that release had no room to write down its version', async () => {
          // What it leaves on a full disk. Nothing else says that it ran, or that this one did not.
          const note = join(updating.backupsDir, '.last-version');
          await writeFile(note, '');
          expect(await backUpBeforeUpdate(updating, 9)).toMatch(/-update\.zip$/);
          await finishUpdate(updating, new Date(Date.now() + 1000));
          expect(await readFile(note, 'utf8')).toBe('0.1.0\n');
          expect(await backUpBeforeUpdate(updating, 9)).toBeNull();
          // Nor does it hide that it ran in between.
          await writeFile(note, '');
          expect(await backUpBeforeUpdate(updating, 9, Date.now() + DAY)).toMatch(/-update/);
        });

        it('backs up again for an image without a release, whose first backup is out of date', async () => {
          await runEarlier(new Date(Date.now() - DAY));
          const unreleased = { ...updating, appVersion: null };
          await finishUpdate(unreleased, new Date(Date.now() - DAY));
          const [latest] = await sql`
            DELETE FROM drizzle.__drizzle_migrations
            WHERE created_at = (SELECT max(created_at) FROM drizzle.__drizzle_migrations)
            RETURNING hash, created_at`;
          try {
            expect(await backUpBeforeUpdate(unreleased, 9)).toMatch(/-update/);
            const later = Date.now() + 5 * 60 * 60 * 1000;
            expect(await backUpBeforeUpdate(unreleased, 9, later)).toBeNull();
            // It does not start, and the earlier release runs again, which notes only a version
            // that is not there already.
            const note = join(updating.backupsDir, '.last-version');
            if ((await readFile(note, 'utf8')) !== '0.0.9\n') await runEarlier();
            expect(await backUpBeforeUpdate(unreleased, 9, later)).toMatch(/-update/);
          } finally {
            await sql`INSERT INTO drizzle.__drizzle_migrations (hash, created_at)
              VALUES (${latest!.hash}, ${latest!.created_at})`;
          }
          // A release that comes after it is another version.
          await finishUpdate(unreleased, new Date(Date.now() + 1000));
          expect(await backUpBeforeUpdate(updating, 9)).toMatch(/-update/);
        });
      });

      it('stops the update when its backup cannot be made, each time', async () => {
        await finishUpdate(updating);
        const next = { ...updating, appVersion: '0.2.0' };
        const path = process.env.PATH;
        try {
          process.env.PATH = '/nowhere';
          for (let start = 0; start < 2; start += 1) {
            await expect(backUpBeforeUpdate(next, 2)).rejects.toThrow(/pg_dump is not installed/);
          }
        } finally {
          process.env.PATH = path;
        }
        expect(await backUpBeforeUpdate(next, 2)).toMatch(/-update\.zip$/);
      });
    });
  },
);
