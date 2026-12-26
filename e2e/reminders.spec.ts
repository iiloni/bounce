import { type APIRequestContext, expect, test } from './fixtures';
import {
  createAccount,
  disconnect,
  expectAgreement,
  expectStored,
  SYNC_TIMEOUT,
  serverRows,
  shapeRows,
  signUp,
  syncStatus,
  type TestAccount,
} from './helpers';

async function addTracker(request: APIRequestContext, account: TestAccount, name: string) {
  const id = crypto.randomUUID();
  const response = await request.post('/api/trackers', {
    headers: account.headers,
    data: {
      id,
      name,
      notes: [],
      primaryTagId: null,
      scheduleType: 'relative',
      schedule: { every: 14, unit: 'day' },
      leadDays: null,
      escalation: 'standard',
      priority: 'normal',
      durationMinutes: null,
      energy: null,
    },
  });
  expect(response.status()).toBe(201);
  return id;
}

test('a reminder is made, edited, snoozed and deleted, and streams without when it rings @api', async ({
  request,
}) => {
  const ada = await createAccount(request, 'Europe/Berlin');
  const { headers } = ada;
  const trackerId = await addTracker(request, ada, 'Bed sheets');
  const due = { id: crypto.randomUUID(), trackerId, kind: 'due', daysBefore: 2, time: '09:00' };
  const send = (method: 'post' | 'patch' | 'delete', path: string, data?: object) =>
    request[method](`/api/reminders${path}`, { headers, ...(data ? { data } : {}) });

  expect((await send('post', '', { ...due, repeatDaily: false })).status()).toBe(201);
  // The same create, sent again, changes nothing.
  const again = await send('post', '', { ...due, daysBefore: 5, repeatDaily: true });
  expect(again.status()).toBe(200);
  expect(await again.json()).toEqual({ txid: null, appliedTxid: expect.any(Number) });
  const once = {
    id: crypto.randomUUID(),
    trackerId,
    kind: 'once',
    localAt: '2030-01-01T09:00',
    timeZone: 'Asia/Tokyo',
    setOn: '2026-12-01',
  };
  expect((await send('post', '', once)).status()).toBe(201);

  for (const [data, status] of [
    [{ ...due, id: crypto.randomUUID(), daysBefore: -1, repeatDaily: false }, 400],
    [{ ...due, id: crypto.randomUUID(), time: '9:00', repeatDaily: false }, 400],
    [{ ...once, id: crypto.randomUUID(), timeZone: 'Mars/Olympus' }, 400],
    [{ ...due, id: crypto.randomUUID(), trackerId: crypto.randomUUID(), repeatDaily: false }, 404],
  ] as const) {
    expect((await send('post', '', data)).status(), JSON.stringify(data)).toBe(status);
  }

  expect((await send('patch', `/${due.id}`, { time: '18:30', repeatDaily: true })).ok()).toBe(true);
  const snooze = { snoozedUntil: '2030-01-01T10:00:00.000Z', snoozedFor: '2030-01-02' };
  expect((await send('patch', `/${due.id}`, snooze)).ok()).toBe(true);
  // Fields of the other kind, and a due snooze without its due date, are turned away.
  for (const [id, data] of [
    [due.id, { localAt: '2030-01-01T09:00', timeZone: 'UTC', setOn: '2026-12-01' }],
    [due.id, { snoozedUntil: '2030-01-01T10:00:00.000Z', snoozedFor: null }],
    [once.id, { daysBefore: 1 }],
    [once.id, snooze],
  ] as const) {
    expect((await send('patch', `/${id}`, data)).status(), JSON.stringify(data)).toBe(400);
  }
  expect(
    (
      await send('patch', `/${once.id}`, { snoozedUntil: snooze.snoozedUntil, snoozedFor: null })
    ).ok(),
  ).toBe(true);

  await expect
    .poll(async () => serverRows(request, ada, 'reminders'), { timeout: SYNC_TIMEOUT })
    .toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: due.id,
          userId: ada.user.id,
          daysBefore: 2,
          time: '18:30',
          repeatDaily: true,
          snoozedUntil: snooze.snoozedUntil,
          snoozedFor: snooze.snoozedFor,
          localAt: null,
        }),
        expect.objectContaining({
          id: once.id,
          localAt: once.localAt,
          timeZone: once.timeZone,
          setOn: once.setOn,
          setAt: expect.any(String),
          snoozedUntil: snooze.snoozedUntil,
          snoozedFor: null,
          daysBefore: null,
        }),
      ]),
    );
  for (const row of await shapeRows(request, 'reminders', ada))
    expect(row).not.toHaveProperty('fire_at');

  for (const gone of [false, true]) {
    const deleted = await send('delete', `/${once.id}`);
    expect(deleted.status()).toBe(200);
    expect(await deleted.json()).toEqual({ txid: gone ? null : expect.any(Number) });
  }
  expect((await send('patch', `/${once.id}`, { time: '10:00' })).status()).toBe(404);
  await expect
    .poll(async () => (await serverRows(request, ada, 'reminders')).map(({ id }) => id))
    .toEqual([due.id]);
});

test('a reminder is its user’s alone @api', async ({ request }) => {
  const ada = await createAccount(request);
  const bob = await createAccount(request);
  const adas = await addTracker(request, ada, 'Ada’s tracker');
  const reminder = {
    id: crypto.randomUUID(),
    trackerId: adas,
    kind: 'due',
    daysBefore: 1,
    time: '08:00',
    repeatDaily: false,
  };
  expect(
    (await request.post('/api/reminders', { headers: ada.headers, data: reminder })).status(),
  ).toBe(201);

  // Another home's tracker is no tracker, and its reminder no reminder.
  const aim = { headers: bob.headers };
  expect(
    (
      await request.post('/api/reminders', {
        ...aim,
        data: { ...reminder, id: crypto.randomUUID() },
      })
    ).status(),
  ).toBe(404);
  const edited = await request.patch(`/api/reminders/${reminder.id}`, {
    ...aim,
    data: { time: '03:00' },
  });
  expect(edited.status()).toBe(404);
  expect(await edited.json()).toEqual({ error: 'Reminder not found' });
  const deleted = await request.delete(`/api/reminders/${reminder.id}`, aim);
  expect(await deleted.json()).toEqual({ txid: null });
  // The same id in Bob's home is his own reminder.
  const bobs = await addTracker(request, bob, 'Bob’s tracker');
  expect(
    (
      await request.post('/api/reminders', { ...aim, data: { ...reminder, trackerId: bobs } })
    ).status(),
  ).toBe(201);

  await expect
    .poll(async () =>
      (await serverRows(request, bob, 'reminders')).map(({ trackerId }) => trackerId),
    )
    .toEqual([bobs]);
  expect(await serverRows(request, ada, 'reminders')).toMatchObject([
    { id: reminder.id, trackerId: adas, time: '08:00', userId: ada.user.id },
  ]);
});

test('reminders set offline arrive as the device shows them', async ({ page, context }) => {
  const account = await signUp(page);
  await expectStored(page, 'homes', 1);
  const trackerId = await addTracker(page.request, account, 'Gutters');
  await expectStored(page, 'trackers', 1);
  const reconnect = await disconnect(context);

  await page.evaluate(async (trackerId) => {
    const reminders = await import(/* @vite-ignore */ '/src/lib/reminders.ts');
    const due = reminders.addDueReminder(trackerId, {
      daysBefore: 3,
      time: '07:15',
      repeatDaily: false,
    });
    reminders.editDueReminder(due, { repeatDaily: true });
    reminders.snoozeReminder(due, new Date('2030-03-01T08:00:00.000Z'), '2030-03-04');
    const once = reminders.addOnceReminder(trackerId, '2030-02-01T17:00', 'Asia/Tokyo');
    reminders.moveOnceReminder(once, '2030-02-02T18:00');
    const gone = reminders.addOnceReminder(trackerId, '2030-02-03T09:00');
    reminders.removeReminder(gone);
  }, trackerId);
  await reconnect();

  await expect(syncStatus(page)).toHaveCount(0, { timeout: SYNC_TIMEOUT });
  await expectAgreement(page, account, ['reminders']);
  const rows = await serverRows(page.request, account, 'reminders');
  expect(rows).toHaveLength(2);
  expect(rows).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: 'due',
        daysBefore: 3,
        time: '07:15',
        repeatDaily: true,
        snoozedUntil: '2030-03-01T08:00:00.000Z',
        snoozedFor: '2030-03-04',
      }),
      expect.objectContaining({
        kind: 'once',
        localAt: '2030-02-02T18:00',
        timeZone: 'UTC',
        snoozedUntil: null,
      }),
    ]),
  );
});
