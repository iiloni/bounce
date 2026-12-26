import { API_PROTOCOL_HEADER, SUPPORTED_API_PROTOCOLS } from '@bounce/shared';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  newCompletion,
  newTag,
  newTracker,
  startTestServer,
  type TestAccount,
  type TestServer,
  testPostgres,
} from '../testing/server';

/** What a device goes by to drop a queued change: the mark and an `error` (`isRefusal` in its api.ts). */
async function expectRefusal(response: Response, status: number) {
  const body = await response.text();
  expect(response.status, body).toBe(status);
  expect(response.headers.get(API_PROTOCOL_HEADER)).toBe(String(SUPPORTED_API_PROTOCOLS.max));
  z.object({ error: z.union([z.string().min(1), z.looseObject({})]) }).parse(JSON.parse(body));
}

type Write = [method: string, path: string, body?: object];
const id = uuidv7();
const other = uuidv7();
const tracker = newTracker();
const due = { id, kind: 'due', daysBefore: 0, time: '08:00', repeatDaily: false };
const at = '2027-01-01T08:00:00.000Z';

/** Every change the outbox sends (`writers` in the web app's collections.ts), to what nobody has. */
const missing: Write[] = [
  ['PATCH', `tags/${id}`, { name: 'Nobody’s' }],
  ['PATCH', `trackers/${id}`, { name: 'Nobody’s' }],
  ['POST', `trackers/${id}/tags`, { tagId: other }],
  ['POST', `trackers/${id}/completions`, newCompletion('2026-10-01')],
  ['PATCH', `trackers/${id}/completions/${other}`, { note: 'Nobody’s' }],
  ['POST', 'reminders', { ...due, trackerId: other }],
  ['PATCH', `reminders/${id}`, { snoozedUntil: at, snoozedFor: '2027-01-01' }],
  ['POST', `reminders/${id}/snooze`, { until: at, snoozedFor: null, ringAt: at }],
];
const withBody: Write[] = [
  ...missing,
  ['PATCH', 'home'],
  ['POST', 'tags'],
  ['POST', 'trackers'],
  ['PATCH', 'user-settings'],
];
const without = 'nonsense';
const badIds: Write[] = [
  ['PATCH', `tags/${without}`, { name: 'Pantry' }],
  ['DELETE', `tags/${without}`],
  ['PATCH', `trackers/${without}`, { name: 'Pantry' }],
  ['DELETE', `trackers/${without}`],
  ['POST', `trackers/${without}/tags`, { tagId: other }],
  ['DELETE', `trackers/${id}/tags/${without}`],
  ['POST', `trackers/${without}/completions`, newCompletion('2026-10-01')],
  ['PATCH', `trackers/${id}/completions/${without}`, { note: 'Cold' }],
  ['DELETE', `trackers/${id}/completions/${without}`],
  ['PATCH', `reminders/${without}`, { snoozedUntil: null, snoozedFor: null }],
  ['POST', `reminders/${without}/snooze`, { until: at, snoozedFor: null, ringAt: at }],
  ['DELETE', `reminders/${without}`],
];

describe.skipIf(!testPostgres)(
  'refusals of queued changes against Postgres',
  { timeout: 30_000 },
  () => {
    let server: TestServer;
    let ada: TestAccount;
    const send = (method: string, path: string, body?: object) =>
      server.request(path, { method, body, as: ada });
    const sendText = (method: string, path: string, body: string) =>
      Promise.resolve(
        server.app.request(`${server.origin}/api/${path}`, {
          method,
          headers: {
            [API_PROTOCOL_HEADER]: String(SUPPORTED_API_PROTOCOLS.max),
            'Content-Type': 'application/json',
            Authorization: `Bearer ${ada.token}`,
          },
          body,
        }),
      );

    beforeAll(async () => {
      server = await startTestServer('write_refusals');
      ada = await server.account('UTC');
    }, 60_000);
    afterAll(async () => server?.stop());

    it.each(missing)('says why to %s %s, which nobody has', async (method, path, body) => {
      await expectRefusal(await send(method, path, body), 404);
    });

    it.each(withBody)('says why to a malformed %s %s', async (method, path) => {
      await expectRefusal(await send(method, path, { nonsense: 1 }), 400);
    });

    it.each(badIds)('says why to %s %s, which is no id', async (method, path, body) => {
      await expectRefusal(await send(method, path, body), 400);
    });

    it('says why to a tag that does not fit the tree', async () => {
      const tag = newTag({ parentId: other });
      await expectRefusal(await send('POST', 'tags', tag), 409);
    });

    it('says why to one that does not fit its kind of reminder', async () => {
      expect((await send('POST', 'trackers', tracker)).status).toBe(201);
      const made = await send('POST', 'reminders', { ...due, trackerId: tracker.id });
      expect(made.status, await made.clone().text()).toBe(201);
      const once = { localAt: '2027-01-01T08:00', timeZone: 'UTC', setOn: '2026-10-01' };
      await expectRefusal(await send('PATCH', `reminders/${id}`, once), 400);
      const snooze = { until: at, snoozedFor: null, ringAt: at };
      await expectRefusal(await send('POST', `reminders/${id}/snooze`, snooze), 400);
    });

    it('says why to one that is too large', async () => {
      const { MAX_JSON_BODY_BYTES } = await import('../app');
      const body = { name: 'x'.repeat(MAX_JSON_BODY_BYTES) };
      await expectRefusal(await send('PATCH', `trackers/${id}`, body), 413);
    });

    it('gives no reason for a route it does not have, so a change waits for the update', async () => {
      const response = await send('POST', 'not-yet', {});
      expect(response.status).toBe(404);
      expect(await response.text()).toBe('404 Not Found');
    });

    it.each(withBody)(
      'gives no reason for a %s %s cut off on the way, which says nothing of the change',
      async (method, path) => {
        const response = await sendText(method, path, '{"name":"Nob');
        expect(response.status).toBe(400);
        expect(await response.text()).toBe('Malformed JSON in request body');
      },
    );
  },
);
