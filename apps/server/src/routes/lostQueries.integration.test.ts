import { randomUUID } from 'node:crypto';
import { Socket } from 'node:net';
import type postgres from 'postgres';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  newCompletion,
  newTag,
  newTracker,
  startTestServer,
  type TestAccount,
  type TestServer,
  testPostgres,
} from '../testing/server';

type Request = [method: string, path: string, body?: object];

// A query that was lost must not look like one that found nothing. The server would answer that the
// home is not there, and a device drops the change it refuses with that (`classifyWriteError`), or that
// nobody is signed in, which ends the session.
describe.skipIf(!testPostgres)(
  'a request, when all connections are reset before one of its queries',
  () => {
    const open = new Set<Socket>();
    let server: TestServer;
    let sql: postgres.Sql;
    let ada: TestAccount;
    let email: string;
    /** How many more queries go out before the reset. There is none to come while it is null. */
    let left: number | null = null;

    /** Goes on where the `postgres` package still takes them for open, and gives them queries. */
    const reset = () =>
      new Promise<void>((resolve) => {
        const all = [...open].filter((socket) => !socket.destroyed);
        all.at(-1)!.once('error', () => resolve());
        const lost = Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
        for (const socket of all) socket.destroy(lost);
      });
    async function beforeQuery() {
      if (left === null || left-- > 0) return;
      left = null;
      // Others ask a moment later, on each connection. As one was opened again for them, the package
      // answered what it had been given before with nothing.
      setTimeout(() => {
        for (let each = 0; each < 10; each++) sql`SELECT 1`.catch(() => {});
      }, 50);
      await reset();
    }
    /** What Drizzle uses of a client or a transaction, with a stop before each query. */
    const stopping = <Client extends postgres.Sql | postgres.TransactionSql>(client: Client) => {
      const unsafe = (...args: Parameters<postgres.Sql['unsafe']>) => ({
        // biome-ignore lint/suspicious/noThenProperty: it stands in for the package's own query.
        then: (...on: Parameters<Promise<unknown>['then']>) =>
          beforeQuery()
            .then(() => client.unsafe(...args))
            .then(...on),
        values: () => beforeQuery().then(() => client.unsafe(...args).values()),
      });
      const begin = (run: (tx: unknown) => unknown) =>
        beforeQuery().then(() => (client as postgres.Sql).begin((tx) => run(stopping(tx))));
      return { unsafe, begin, options: (client as postgres.Sql).options } as unknown as Client;
    };

    /** As `ada`, but for a sign-in, which has no session yet. */
    const send = ([method, path, body]: Request) =>
      server.request(path, { method, body, as: path.startsWith('auth/sign-in') ? undefined : ada });
    async function taken(request: Request) {
      const response = await send(request);
      const text = await response.text();
      expect(response.ok, `${request[0]} ${request[1]}: ${response.status} ${text}`).toBe(true);
      return text;
    }

    beforeAll(async () => {
      const connectSocket = Socket.prototype.connect;
      vi.spyOn(Socket.prototype, 'connect').mockImplementation(function (this: Socket, ...args) {
        open.add(this);
        this.once('close', () => open.delete(this));
        return Reflect.apply(connectSocket, this, args) as Socket;
      });
      server = await startTestServer('lost_queries');
      sql = server.sql;
      const { session } = server.db as unknown as { session: { client: postgres.Sql } };
      session.client = stopping(session.client);
      ada = await server.account('UTC');
      [{ email }] = await sql<[{ email: string }]>`SELECT email FROM "user" WHERE id = ${ada.id}`;
      // Each 500 is logged with where it came from.
      vi.spyOn(console, 'error').mockImplementation(() => {});
    }, 60_000);

    afterAll(async () => {
      vi.restoreAllMocks();
      // The package waits up to 20 seconds before it connects again after so many resets.
      await sql?.end({ timeout: 1 });
      await server?.stop();
    });

    const addTracker = async () => {
      const tracker = newTracker();
      await taken(['POST', 'trackers', tracker]);
      return tracker.id;
    };
    const addTag = async () => {
      const tag = newTag();
      await taken(['POST', 'tags', tag]);
      return tag.id;
    };
    const completion = () => newCompletion('2026-10-01');
    const addCompletion = async () => {
      const [trackerId, added] = [await addTracker(), completion()];
      await taken(['POST', `trackers/${trackerId}/completions`, added]);
      return `trackers/${trackerId}/completions/${added.id}`;
    };
    /** Rings years from now, which the phone asks about by the millisecond. */
    const localAt = `${new Date().getUTCFullYear() + 5}-01-01T08:00`;
    const ringAt = `${localAt}:00.000Z`;
    const once = { kind: 'once', localAt, timeZone: 'UTC', setOn: '2026-10-01' };
    const addReminder = async () => {
      const reminder = { id: uuidv7(), trackerId: await addTracker(), ...once };
      await taken(['POST', 'reminders', reminder]);
      return reminder.id;
    };
    /** With its trackers and tags, a request has queries that depend on the ones before. */
    const addTagged = async () => {
      const [trackerId, tagId] = [await addTracker(), await addTag()];
      await taken(['POST', `trackers/${trackerId}/tags`, { tagId }]);
      return `trackers/${trackerId}/tags/${tagId}`;
    };
    const subscription = () => ({
      endpoint: `https://fcm.googleapis.com/fcm/send/${randomUUID()}`,
      keys: { p256dh: `B${'A'.repeat(86)}`, auth: 'A'.repeat(22) },
    });

    /**
     * Resets the connections before each query of a request in turn, each time of a new one. What is
     * asked in a transaction that had begun fails with it, as a 500, over which a device sends its
     * change again. Anything else is asked on another connection.
     */
    async function answersTo(prepare: () => Promise<Request>) {
      const answers: { status: number; text: string }[] = [];
      for (let query = 0; ; query++) {
        const request = await prepare();
        left = query;
        const response = await send(request);
        // It has fewer queries than that.
        if (left !== null) break;
        answers.push({ status: response.status, text: await response.text() });
        if (response.status >= 500) await taken(request);
      }
      left = null;
      return answers;
    }
    const refused = (answers: { status: number }[]) =>
      answers.filter(({ status }) => ![200, 201, 500].includes(status));

    // Every change the outbox sends (`writers` in the web app's collections.ts), and the browser's.
    it.each<[string, () => Promise<Request>]>([
      ['a new time zone', async () => ['PATCH', 'home', { timeZone: 'Europe/Rome' }]],
      ['settings', async () => ['PATCH', 'user-settings', { snoozeMinutes: 60 }]],
      ['a new tag', async () => ['POST', 'tags', newTag()]],
      ['an edit to a tag', async () => ['PATCH', `tags/${await addTag()}`, { name: 'Pantry' }]],
      ['the end of a tag', async () => ['DELETE', `tags/${await addTag()}`]],
      ['a new tracker', async () => ['POST', 'trackers', newTracker()]],
      [
        'an edit to a tracker',
        async () => ['PATCH', `trackers/${await addTracker()}`, { name: 'Towels' }],
      ],
      [
        'the end of a tracker',
        async () => {
          const id = await addTracker();
          await taken(['PATCH', `trackers/${id}`, { deleted: true }]);
          return ['DELETE', `trackers/${id}`];
        },
      ],
      [
        'a tag on a tracker',
        async () => ['POST', `trackers/${await addTracker()}/tags`, { tagId: await addTag() }],
      ],
      ['a tag off a tracker', async () => ['DELETE', await addTagged()]],
      [
        'a new completion',
        async () => ['POST', `trackers/${await addTracker()}/completions`, completion()],
      ],
      ['an edit to a completion', async () => ['PATCH', await addCompletion(), { note: 'Cold' }]],
      ['the end of a completion', async () => ['DELETE', await addCompletion()]],
      [
        'a new reminder',
        async () => ['POST', 'reminders', { id: uuidv7(), trackerId: await addTracker(), ...once }],
      ],
      [
        'an edit to a reminder',
        async () => {
          const snooze = { snoozedUntil: ringAt, snoozedFor: null };
          return ['PATCH', `reminders/${await addReminder()}`, snooze];
        },
      ],
      [
        'a snooze',
        async () => {
          const snooze = { until: ringAt, snoozedFor: null, ringAt };
          return ['POST', `reminders/${await addReminder()}/snooze`, snooze];
        },
      ],
      ['the end of a reminder', async () => ['DELETE', `reminders/${await addReminder()}`]],
      ['a new browser', async () => ['POST', 'push/subscriptions', subscription()]],
      [
        'the end of a browser',
        async () => ['DELETE', 'push/subscriptions', { endpoint: subscription().endpoint }],
      ],
    ])(
      'takes %s, or has the device send it again',
      async (_, prepare) => {
        const answers = await answersTo(prepare);
        // Whose session it is, and at least one query more.
        expect(answers.length).toBeGreaterThan(1);
        expect(refused(answers)).toEqual([]);
        expect(answers[0]!.status).not.toBe(500);
      },
      60_000,
    );

    // An empty answer to these is no refusal, and does harm all the same: it ends the session, turns
    // someone away who gave the right password, or has a phone drop its alarms.
    const password = 'password123';
    it.each<[string, () => Promise<Request>, holds: () => string]>([
      ['whose session it is', async () => ['GET', 'auth/get-session'], () => ada.id],
      ['the accounts', async () => ['GET', 'admin/users'], () => ada.id],
      [
        "a phone's alarms",
        async () => {
          await addReminder();
          return ['GET', 'reminders/alarms'];
        },
        () => '"alarms":[{',
      ],
      [
        'whether a ring stands',
        async () => {
          const at = new Date(ringAt).getTime();
          return ['GET', `reminders/${await addReminder()}/ring?at=${at}`];
        },
        () => '"stands":true',
      ],
      ['a sign-in', async () => ['POST', 'auth/sign-in/email', { email, password }], () => ada.id],
      [
        'a new password',
        async () => {
          const passwords = { currentPassword: password, newPassword: password };
          return ['POST', 'auth/change-password', passwords];
        },
        () => ada.id,
      ],
    ])(
      'answers %s in full, or not at all',
      async (_, prepare, holds) => {
        const answers = await answersTo(prepare);
        expect(answers.length).toBeGreaterThan(0);
        expect(refused(answers)).toEqual([]);
        for (const { status, text } of answers) if (status === 200) expect(text).toContain(holds());
      },
      60_000,
    );
  },
);
