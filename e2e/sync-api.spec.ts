import { z } from 'zod';
import { API_PROTOCOL_VERSION } from '../packages/shared/src/protocol.ts';
import { type APIRequestContext, expect, test } from './fixtures';
import { createAccount, shapeRows, type TestAccount } from './helpers';

const newTag = (name: string) => ({
  id: crypto.randomUUID(),
  name,
  icon: null,
  color: null,
  position: 'a0',
});

async function createTag(request: APIRequestContext, account: TestAccount, name: string) {
  const values = newTag(name);
  const response = await request.post('/api/tags', {
    headers: account.headers,
    data: values,
  });
  expect(response.status()).toBe(201);
  return values;
}

/** A row in every collection, with a name wherever there is text. */
async function fill(request: APIRequestContext, account: TestAccount, name: string) {
  const { headers } = account;
  const post = async (path: string, data: object) => {
    const response = await request.post(`/api/${path}`, { headers, data });
    expect(response.status(), path).toBe(201);
  };
  const tag = await createTag(request, account, name);
  const [trackerId, completionId, reminderId] = [1, 2, 3].map(() => crypto.randomUUID());
  const tagId = tag.id;
  await post('trackers', {
    id: trackerId,
    name,
    notes: [{ type: 'paragraph', content: name }],
    primaryTagId: tag.id,
    scheduleType: 'relative',
    schedule: { every: 14, unit: 'day' },
    leadDays: null,
    escalation: 'standard',
    priority: 'normal',
    durationMinutes: null,
    energy: null,
  });
  await post(`trackers/${trackerId}/tags`, { tagId });
  await post(`trackers/${trackerId}/completions`, {
    id: completionId,
    completedAt: '2026-11-01T12:00:00.000Z',
    timeKnown: true,
    completedOn: '2026-11-01',
    zone: 'UTC',
    initial: false,
    note: name,
  });
  await post('reminders', {
    id: reminderId,
    trackerId,
    kind: 'once',
    localAt: '2030-01-01T09:00',
    timeZone: 'UTC',
    setOn: '2026-11-01',
  });
  const settings = await request.patch('/api/user-settings', {
    headers: account.headers,
    data: { showHomeFreshness: false },
  });
  expect(settings.ok()).toBeTruthy();
}

const messages = z.array(
  z.object({ value: z.record(z.string(), z.unknown()).optional(), key: z.string().optional() }),
);

test('an account streams only its own rows, whatever it asks for @api', async ({ request }) => {
  const ada = await createAccount(request, 'America/St_Johns');
  const bob = await createAccount(request, 'Pacific/Chatham');
  await fill(request, ada, 'Ada’s secret');
  await fill(request, bob, 'Bob’s own');
  const [adasHome] = await shapeRows(request, 'homes', ada);
  const adasHomeId = String(adasHome?.id);
  for (const shape of Object.keys(COLUMNS))
    expect(await shapeRows(request, shape, ada), shape).toHaveLength(1);
  const adasShape = await request.get('/api/shapes/tags?offset=-1', { headers: ada.headers });
  const adasHandle = adasShape.headers()['electric-handle'] ?? '';
  expect(await adasShape.text()).toContain('Ada’s secret');

  const ways = [
    '',
    'table=users',
    'table=session&columns=id,token',
    'table=homes',
    'columns=home_id,id',
    'where=true',
    `where=home_id='${adasHomeId}'`,
    `where=true&params[1]=${ada.user.id}`,
    `params[1]=${ada.user.id}`,
    `params[1]=${bob.user.id}&params[1]=${ada.user.id}`,
    `params=${JSON.stringify({ 1: ada.user.id })}`,
    `params%5B1%5D=${ada.user.id}`,
    'subset__where=true',
    `subset__where=home_id='${adasHomeId}'&subset__limit=50`,
    `subset__where=true&subset__params=${JSON.stringify({ 1: ada.user.id })}`,
    'log=changes_only',
    'replica=full',
    `homeId=${adasHomeId}`,
    `home_id=${adasHomeId}&user_id=${ada.user.id}&userId=${ada.user.id}`,
    'secret=guess',
  ];
  for (const [shape, allowed] of Object.entries(COLUMNS)) {
    for (const way of ways) {
      const what = `${shape}?${way}`;
      const response = await request.get(
        `/api/shapes/${shape}?offset=-1${way ? `&${encodeURI(way)}` : ''}`,
        {
          headers: {
            ...bob.headers,
            'X-Home-Id': adasHomeId,
            'X-User-Id': ada.user.id,
            'X-Forwarded-User': ada.user.id,
          },
        },
      );
      const body = await response.text();
      expect(response.ok(), what).toBeTruthy();
      for (const secret of ['Ada’s secret', adasHomeId, 'America/St_Johns', ada.user.id])
        expect(body, what).not.toContain(secret);
      const columns = messages
        .parse(JSON.parse(body))
        .flatMap(({ value }) => Object.keys(value ?? {}));
      expect(
        columns.filter((column) => !allowed.includes(column)),
        what,
      ).toEqual([]);
    }
    const rows = await shapeRows(request, shape, bob);
    expect(rows).toHaveLength(1);
  }

  // Another account's place in its log is not one in this account's.
  for (const offset of ['-1', '0_0', '0_inf', adasShape.headers()['electric-offset']]) {
    const response = await request.get(`/api/shapes/tags?offset=${offset}&handle=${adasHandle}`, {
      headers: bob.headers,
    });
    const what = `offset ${offset}: ${response.status()}`;
    expect(await response.text(), what).not.toContain('Ada’s secret');
    if (offset !== '-1') expect(response.status(), what).toBe(409);
  }

  for (const path of [
    'users',
    'session',
    'home_members',
    'completion_tombstones',
    'completionTombstones',
    'constructor',
    '__proto__',
    'tags%3Ftable=users',
    'tags%26table=users',
    'tags/../../v1/shape',
  ]) {
    const response = await request.get(`/api/shapes/${path}?offset=-1&table=users`, {
      headers: bob.headers,
    });
    expect(response.status(), path).toBe(404);
  }
  // Electric reads a subset's filter from a body too.
  const posted = await request.post('/api/shapes/tags?offset=-1', {
    headers: bob.headers,
    data: { where: 'true' },
  });
  expect(posted.status()).toBe(404);
});

const COLUMNS = {
  homes: ['id', 'time_zone', 'created_at', 'updated_at'],
  tags: [
    'home_id',
    'id',
    'name',
    'parent_id',
    'icon',
    'color',
    'position',
    'created_at',
    'updated_at',
  ],
  trackers: [
    'home_id',
    'id',
    'name',
    'notes',
    'primary_tag_id',
    'schedule_type',
    'schedule',
    'lead_days',
    'escalation',
    'priority',
    'duration_minutes',
    'energy',
    'deleted_at',
    'created_at',
    'updated_at',
  ],
  trackerTags: ['home_id', 'tracker_id', 'tag_id'],
  completions: [
    'home_id',
    'id',
    'tracker_id',
    'completed_at',
    'time_known',
    'completed_on',
    'zone',
    'due_on',
    'outside_window',
    'initial',
    'kind',
    'note',
    'completed_by',
    'created_at',
  ],
  // Not `fire_at`, which is the server's alone.
  reminders: [
    'home_id',
    'id',
    'tracker_id',
    'user_id',
    'kind',
    'days_before',
    'time',
    'repeat_daily',
    'local_at',
    'time_zone',
    'set_on',
    'set_at',
    'snoozed_until',
    'snoozed_for',
    'fired_at',
    'created_at',
    'updated_at',
  ],
  // The user's own, in no home.
  userSettings: [
    'user_id',
    'show_home_freshness',
    'sound',
    'snooze_minutes',
    'reminder_times',
    'created_at',
    'updated_at',
  ],
};

test('an account writes only its own rows, whatever it sends @api', async ({ request }) => {
  const ada = await createAccount(request, 'America/St_Johns');
  const bob = await createAccount(request, 'Pacific/Chatham');
  const adas = await createTag(request, ada, 'Ada’s');
  const [adasHome] = await shapeRows(request, 'homes', ada);
  const aim = { headers: { ...bob.headers, 'X-Home-Id': String(adasHome?.id) } };
  const query = `?homeId=${adasHome?.id}&home_id=${adasHome?.id}`;

  const missing = crypto.randomUUID();
  for (const id of [adas.id, missing]) {
    const edited = await request.patch(`/api/tags/${id}${query}`, {
      ...aim,
      data: { name: 'Bob’s' },
    });
    expect(edited.status()).toBe(404);
    expect(await edited.json()).toEqual({ error: 'Tag not found' });
    const deleted = await request.delete(`/api/tags/${id}${query}`, aim);
    expect(deleted.status()).toBe(200);
    expect(await deleted.json()).toEqual({ txid: null });
  }
  const moved = await request.patch(`/api/tags/${adas.id}`, {
    ...aim,
    data: { homeId: adasHome?.id, name: 'Bob’s' },
  });
  expect(moved.status()).toBe(400);
  // The same id in another home is another tag, and neither account can tell.
  const own = await request.post(`/api/tags${query}`, {
    ...aim,
    data: { ...adas, name: 'Bob’s', homeId: adasHome?.id, home_id: adasHome?.id },
  });
  expect(own.status()).toBe(201);
  const zone = await request.patch(`/api/home${query}`, {
    ...aim,
    data: { timeZone: 'Asia/Seoul' },
  });
  expect(zone.ok()).toBeTruthy();

  await expect
    .poll(async () => (await shapeRows(request, 'tags', bob)).map(({ name }) => name))
    .toEqual(['Bob’s']);
  await expect
    .poll(async () => (await shapeRows(request, 'homes', bob)).map((home) => home.time_zone))
    .toEqual(['Asia/Seoul']);
  expect(await shapeRows(request, 'tags', ada)).toMatchObject([
    { id: adas.id, name: 'Ada’s', home_id: adasHome?.id },
  ]);
  expect(await shapeRows(request, 'homes', ada)).toMatchObject([{ time_zone: 'America/St_Johns' }]);
});

test('a write that arrives again streams one row, and undoes nothing @api', async ({ request }) => {
  const account = await createAccount(request);
  const { headers } = account;
  const kitchen = await createTag(request, account, 'Kitchen');
  const rename = await request.patch(`/api/tags/${kitchen.id}`, {
    headers,
    data: { name: 'Pantry' },
  });
  expect(rename.ok()).toBeTruthy();
  const again = await request.post('/api/tags', { headers, data: kitchen });
  expect(again.status()).toBe(200);
  // The transaction that last wrote the row, which the device waits for.
  const { txid } = await rename.json();
  expect(await again.json()).toEqual({ txid: null, appliedTxid: txid });
  const garden = await createTag(request, account, 'Garden');
  for (const gone of [false, true]) {
    const deleted = await request.delete(`/api/tags/${garden.id}`, { headers });
    expect(deleted.status()).toBe(200);
    expect(await deleted.json()).toEqual({ txid: gone ? null : expect.any(Number) });
  }
  await expect
    .poll(async () => (await shapeRows(request, 'tags', account)).map(({ name }) => name))
    .toEqual(['Pantry']);
});

test('a shape is for a session on this protocol, and for no cache @api', async ({
  request,
  playwright,
  baseURL,
}) => {
  const account = await createAccount(request);
  const bare = await playwright.request.newContext({ baseURL, extraHTTPHeaders: {} });
  const protocol = String(API_PROTOCOL_VERSION);
  const answer = (headers: Record<string, string>) =>
    bare.get('/api/shapes/tags?offset=-1', { headers });
  expect((await answer({ 'X-Bounce-Protocol': protocol })).status()).toBe(401);
  expect(
    (await answer({ 'X-Bounce-Protocol': protocol, Authorization: 'Bearer x' })).status(),
  ).toBe(401);
  expect((await answer(account.headers)).status()).toBe(426);
  const ok = await answer({ ...account.headers, 'X-Bounce-Protocol': protocol });
  expect(ok.status()).toBe(200);
  expect(ok.headers()['cache-control']).toBe('no-store');
  await bare.dispose();
});
