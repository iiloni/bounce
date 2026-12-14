import {
  addDays,
  type CalendarDate,
  dateInZone,
  instantInZone,
  reminderAlarmsSchema,
  reminderRingCheckSchema,
  type TrackerSchedule,
  weekdayOf,
} from '@bounce/shared';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  expectTxid,
  newCompletion,
  newTracker,
  startTestServer,
  type TestAccount,
  type TestServer,
  testPostgres,
} from '../testing/server';

const BERLIN = 'Europe/Berlin';
const HOUR = 3_600_000;

/** A `due` reminder as a device sends it. */
const dueReminder = (trackerId: string, changes: Record<string, unknown> = {}) => ({
  id: uuidv7(),
  trackerId,
  kind: 'due',
  daysBefore: 1,
  time: '09:00',
  repeatDaily: false,
  ...changes,
});

/** A one-off as a device sends it, set today. */
const onceReminder = (
  trackerId: string,
  localAt: string,
  changes: Record<string, unknown> = {},
) => ({
  id: uuidv7(),
  trackerId,
  kind: 'once',
  localAt,
  timeZone: BERLIN,
  setOn: today(),
  ...changes,
});

/** The home's date now. The suite's home is in Berlin. */
const today = () => dateInZone(new Date(), BERLIN);
const ringAt = (date: CalendarDate, time: string, zone = BERLIN) =>
  instantInZone(date, time, zone).toISOString();

// Run inside the worktree stack. Each suite migrates and drops its own empty database.
describe.skipIf(!testPostgres)('reminders against Postgres', { timeout: 60_000 }, () => {
  let server: TestServer;
  let sql: TestServer['sql'];
  let ada: TestAccount;
  let bob: TestAccount;

  const request: TestServer['request'] = (path, options) => server.request(path, options);
  async function tracker(as: TestAccount, changes: Record<string, unknown> = {}) {
    const body = newTracker(changes);
    await expectTxid(request('trackers', { body, as }), 201);
    return body.id;
  }
  const create = (body: object, as = ada) => request('reminders', { body, as });
  const edit = (id: string, body: object, as = ada) =>
    request(`reminders/${id}`, { method: 'PATCH', body, as });
  const remove = (id: string, as = ada) => request(`reminders/${id}`, { method: 'DELETE', as });
  /** Logs a day, with no time of day, as of the home's zone. */
  async function log(trackerId: string, day: CalendarDate, as = ada) {
    const body = newCompletion(day, { timeKnown: false, zone: BERLIN });
    await expectTxid(request(`trackers/${trackerId}/completions`, { body, as }), 201);
    return body;
  }
  const undo = (trackerId: string, id: string, as = ada) =>
    expectTxid(request(`trackers/${trackerId}/completions/${id}`, { method: 'DELETE', as }));
  const patchTracker = (trackerId: string, body: object, as = ada) =>
    expectTxid(request(`trackers/${trackerId}`, { method: 'PATCH', body, as }));
  const row = async (id: string, as = ada) =>
    (await sql`SELECT *, xmin::text FROM reminders WHERE home_id=${as.homeId} AND id=${id}`)[0];
  /** When the server will ring a reminder, as an ISO instant. */
  const fireAt = async (id: string, as = ada) => {
    const found = await row(id, as);
    expect(found, `reminder ${id}`).toBeDefined();
    const value = found!.fire_at as string | null;
    return value === null ? null : new Date(value).toISOString();
  };
  const everything = async () => [
    await sql`SELECT *, xmin::text FROM reminders ORDER BY home_id, id`,
  ];
  /** A due reminder on a tracker done three days ago, every 14 days: due in 11 days. */
  async function sheets(changes: Record<string, unknown> = {}, as = ada) {
    const trackerId = await tracker(as);
    const done = await log(trackerId, addDays(today(), -3), as);
    const reminder = dueReminder(trackerId, changes);
    await expectTxid(create(reminder, as), 201);
    return { trackerId, id: reminder.id, done, dueOn: addDays(today(), 11) };
  }

  beforeAll(async () => {
    server = await startTestServer('reminders');
    ({ sql } = server);
    ada = await server.account(BERLIN);
    bob = await server.account('Pacific/Chatham');
  }, 60_000);
  afterAll(() => server?.stop());

  describe('a create', () => {
    it('stores the user’s reminder in their home, ringing days before the due date', async () => {
      const trackerId = await tracker(ada);
      await log(trackerId, addDays(today(), -3));
      const body = dueReminder(trackerId, { daysBefore: 2, time: '07:30' });
      const txid = await expectTxid(
        create({
          ...body,
          homeId: bob.homeId,
          userId: bob.id,
          fireAt: '2001-01-01T00:00:00.000Z',
          firedAt: '2001-01-01T00:00:00.000Z',
          setAt: '2001-01-01T00:00:00.000Z',
          snoozedUntil: '2001-01-01T00:00:00.000Z',
        }),
        201,
      );
      const stored = (await row(body.id))!;
      expect(stored).toMatchObject({
        home_id: ada.homeId,
        tracker_id: trackerId,
        user_id: ada.id,
        kind: 'due',
        days_before: 2,
        time: '07:30',
        repeat_daily: false,
        local_at: null,
        set_at: null,
        snoozed_until: null,
        fired_at: null,
      });
      expect(String(txid)).toBe(stored.xmin);
      expect(await fireAt(body.id)).toBe(ringAt(addDays(today(), 9), '07:30'));
    });

    it('rings nothing for a due reminder until there is a due date', async () => {
      const trackerId = await tracker(ada);
      const body = dueReminder(trackerId);
      await expectTxid(create(body), 201);
      expect(await fireAt(body.id)).toBeNull();
      await log(trackerId, today());
      expect(await fireAt(body.id)).toBe(ringAt(addDays(today(), 13), '09:00'));
    });

    it('rings a one-off at its time in its own zone, and notes when the server had it', async () => {
      const trackerId = await tracker(ada);
      const localAt = `${addDays(today(), 2)}T17:00`;
      const body = onceReminder(trackerId, localAt, { timeZone: 'Asia/Tokyo' });
      const before = Date.now();
      await expectTxid(create(body), 201);
      const stored = (await row(body.id))!;
      expect(stored).toMatchObject({ local_at: localAt, time_zone: 'Asia/Tokyo', set_on: today() });
      expect(Date.parse(stored.set_at as string)).toBeGreaterThanOrEqual(before - 1000);
      expect(await fireAt(body.id)).toBe(ringAt(addDays(today(), 2), '17:00', 'Asia/Tokyo'));
      const passed = onceReminder(trackerId, `${addDays(today(), -1)}T17:00`);
      await expectTxid(create(passed), 201);
      expect(await fireAt(passed.id)).toBeNull();
    });

    it('makes one row of a create that arrives again, and none under a tracker gone for good', async () => {
      const { trackerId, id } = await sheets();
      const again = { ...dueReminder(trackerId), id };
      expect(await expectTxid(create(again))).toBeNull();
      const twice = dueReminder(trackerId);
      const both = await Promise.all([create(twice), create(twice)]);
      expect(both.map(({ status }) => status).sort()).toEqual([200, 201]);
      expect((await create(dueReminder(uuidv7()))).status).toBe(404);
    });

    it('waits under a deleted tracker until it is restored', async () => {
      const { trackerId } = await sheets();
      await patchTracker(trackerId, { deleted: true });
      const body = dueReminder(trackerId);
      await expectTxid(create(body), 201);
      expect(await fireAt(body.id)).toBeNull();
      await patchTracker(trackerId, { deleted: false });
      expect(await fireAt(body.id)).toBe(ringAt(addDays(today(), 10), '09:00'));
    });

    it.each([
      [{ kind: 'later' }],
      [{ daysBefore: -1 }],
      [{ daysBefore: 366 }],
      [{ daysBefore: 1.5 }],
      [{ time: '24:00' }],
      [{ time: '9:00' }],
      [{ repeatDaily: 'yes' }],
      [{ kind: 'once', localAt: '2026-02-30T10:00', timeZone: BERLIN, setOn: '2026-01-01' }],
      [
        {
          kind: 'once',
          localAt: '2026-12-01T10:00',
          timeZone: 'Mars/Olympus',
          setOn: '2026-01-01',
        },
      ],
      [{ kind: 'once', localAt: '2026-12-01T10:00', timeZone: BERLIN }],
      [{ id: 'not-an-id' }],
    ])('refuses %j, changing nothing', async (changes) => {
      const { trackerId } = await sheets();
      const before = await everything();
      expect((await create({ ...dueReminder(trackerId), ...changes })).status).toBe(400);
      expect(await everything()).toEqual(before);
    });
  });

  describe('a due reminder', () => {
    it('follows each completion, completion edit, undo and schedule edit', async () => {
      const { trackerId, id, done } = await sheets();
      const later = await log(trackerId, today());
      expect(await fireAt(id)).toBe(ringAt(addDays(today(), 13), '09:00'));
      // Moved back two days, it is due two days sooner.
      const moved = { ...later, completedOn: addDays(today(), -2) };
      await expectTxid(
        request(`trackers/${trackerId}/completions/${later.id}`, {
          method: 'PATCH',
          body: {
            completedAt: moved.completedAt,
            timeKnown: false,
            completedOn: moved.completedOn,
            zone: BERLIN,
          },
          as: ada,
        }),
      );
      expect(await fireAt(id)).toBe(ringAt(addDays(today(), 11), '09:00'));
      await undo(trackerId, later.id);
      expect(await fireAt(id)).toBe(ringAt(addDays(today(), 10), '09:00'));
      await patchTracker(trackerId, {
        scheduleType: 'relative',
        schedule: { every: 7, unit: 'day' },
      });
      expect(await fireAt(id)).toBe(ringAt(addDays(today(), 3), '09:00'));
      await undo(trackerId, done.id);
      expect(await fireAt(id)).toBeNull();
    });

    it('takes edits of its fields, one at a time, and works out its time again', async () => {
      const { id } = await sheets();
      await expectTxid(edit(id, { time: '18:15' }));
      await expectTxid(edit(id, { daysBefore: 0 }));
      expect(await row(id)).toMatchObject({ days_before: 0, time: '18:15', repeat_daily: false });
      expect(await fireAt(id)).toBe(ringAt(addDays(today(), 11), '18:15'));
      await expectTxid(edit(id, { daysBefore: 20, repeatDaily: true }));
      // Its first ring has passed, so it rings the next time it repeats.
      const now = new Date();
      const tomorrowOrToday =
        ringAt(today(), '18:15') > now.toISOString() ? today() : addDays(today(), 1);
      expect(await fireAt(id)).toBe(ringAt(tomorrowOrToday, '18:15'));
    });

    it('moves to the home’s new zone in the transaction that changes it', async () => {
      const zoned = await server.account(BERLIN);
      const { id } = await sheets({}, zoned);
      const trackerId = await tracker(zoned);
      const once = onceReminder(trackerId, `${addDays(today(), 3)}T08:00`);
      await expectTxid(create(once, zoned), 201);
      const txid = await expectTxid(
        request('home', { method: 'PATCH', body: { timeZone: 'Asia/Tokyo' }, as: zoned }),
      );
      expect(await fireAt(id, zoned)).toBe(ringAt(addDays(today(), 10), '09:00', 'Asia/Tokyo'));
      // A one-off keeps the zone it was set in.
      expect(await fireAt(once.id, zoned)).toBe(ringAt(addDays(today(), 3), '08:00'));
      const [moved] = await sql`SELECT xmin::text FROM homes WHERE id=${zoned.homeId}`;
      expect(moved!.xmin).toBe(String(txid));
    });

    it('rings nothing while its tracker is deleted, and only what is ahead once restored', async () => {
      const { trackerId, id } = await sheets({ repeatDaily: true, daysBefore: 20 });
      const ringing = await fireAt(id);
      await patchTracker(trackerId, { deleted: true });
      expect(await fireAt(id)).toBeNull();
      await patchTracker(trackerId, { deleted: false });
      expect(await fireAt(id)).toBe(ringing);
      expect(Date.parse(ringing!)).toBeGreaterThan(Date.now() - 60_000);
    });

    it('is not moved by a tap before a calendar tracker’s window', async () => {
      // The weekday three days from now, every week, from today, opening a day early.
      const day = addDays(today(), 3);
      const schedule = {
        scheduleType: 'fixed_calendar',
        schedule: {
          frequency: 'weekly',
          interval: 1,
          anchor: '2026-01-01',
          startsOn: today(),
          earlyDays: 1,
          lateDays: null,
          weekdays: [weekdayOf(day)],
        },
      } satisfies TrackerSchedule;
      const trackerId = await tracker(ada, schedule);
      const reminder = dueReminder(trackerId, { daysBefore: 0, repeatDaily: true });
      await expectTxid(create(reminder), 201);
      const once = onceReminder(trackerId, `${addDays(today(), 1)}T09:00`);
      await expectTxid(create(once), 201);
      const ringing = await fireAt(reminder.id);
      expect(ringing).toBe(ringAt(day, '09:00'));
      const tap = await log(trackerId, today());
      const [stored] =
        await sql`SELECT due_on, outside_window FROM completions WHERE id=${tap.id} AND home_id=${ada.homeId}`;
      expect(stored).toEqual({ due_on: null, outside_window: true });
      expect(await fireAt(reminder.id)).toBe(ringing);
      expect(await fireAt(once.id)).toBeNull();
    });

    it('is removed with its tracker for good', async () => {
      const { trackerId, id } = await sheets();
      await patchTracker(trackerId, { deleted: true });
      await expectTxid(request(`trackers/${trackerId}`, { method: 'DELETE', as: ada }));
      expect(await row(id)).toBeUndefined();
      expect((await edit(id, { time: '10:00' })).status).toBe(404);
      expect(await expectTxid(remove(id))).toBeNull();
    });
  });

  describe('a one-off', () => {
    const at = (days: number) => `${addDays(today(), days)}T17:00`;

    it('is cancelled by a completion dated on or after the day it was set', async () => {
      const trackerId = await tracker(ada);
      const body = onceReminder(trackerId, at(2));
      await expectTxid(create(body), 201);
      const done = await log(trackerId, today());
      expect(await fireAt(body.id)).toBeNull();
      // Undone while its time is ahead, it rings again.
      await undo(trackerId, done.id);
      expect(await fireAt(body.id)).toBe(ringAt(addDays(today(), 2), '17:00'));
    });

    it('is not cancelled by a backdate to before the day it was set', async () => {
      const trackerId = await tracker(ada);
      const body = onceReminder(trackerId, at(2));
      await expectTxid(create(body), 201);
      await log(trackerId, addDays(today(), -1));
      expect(await fireAt(body.id)).toBe(ringAt(addDays(today(), 2), '17:00'));
    });

    it('is not cancelled by a completion the server had when it was set', async () => {
      const trackerId = await tracker(ada);
      await log(trackerId, today());
      const body = onceReminder(trackerId, at(2));
      await expectTxid(create(body), 201);
      expect(await fireAt(body.id)).toBe(ringAt(addDays(today(), 2), '17:00'));
      await log(trackerId, today());
      expect(await fireAt(body.id)).toBeNull();
      // Set anew, the completions it had are behind it.
      const before = Date.parse((await row(body.id))!.set_at as string);
      await expectTxid(edit(body.id, { localAt: at(3), timeZone: BERLIN, setOn: today() }));
      expect(Date.parse((await row(body.id))!.set_at as string)).toBeGreaterThan(before);
      expect(await fireAt(body.id)).toBe(ringAt(addDays(today(), 3), '17:00'));
    });

    it('is not cancelled by a completion it had, removed and restored', async () => {
      const trackerId = await tracker(ada);
      const done = await log(trackerId, today());
      const [had] = await sql`SELECT created_at FROM completions
        WHERE home_id=${ada.homeId} AND id=${done.id}`;
      const body = onceReminder(trackerId, at(2));
      await expectTxid(create(body), 201);
      await undo(trackerId, done.id);
      const restored = newCompletion(today(), {
        timeKnown: false,
        zone: BERLIN,
        restores: done.id,
      });
      await expectTxid(
        request(`trackers/${trackerId}/completions`, { body: restored, as: ada }),
        201,
      );
      // The same entry, as the server first had it.
      const [again] = await sql`SELECT created_at FROM completions
        WHERE home_id=${ada.homeId} AND id=${restored.id}`;
      expect(Date.parse(again!.created_at as string)).toBe(Date.parse(had!.created_at as string));
      expect(await fireAt(body.id)).toBe(ringAt(addDays(today(), 2), '17:00'));
    });

    it('rings nothing while its tracker is deleted', async () => {
      const trackerId = await tracker(ada);
      const body = onceReminder(trackerId, at(2));
      await expectTxid(create(body), 201);
      await patchTracker(trackerId, { deleted: true });
      expect(await fireAt(body.id)).toBeNull();
      // Its time passes while deleted.
      await sql`UPDATE reminders SET local_at=${at(-1)} WHERE home_id=${ada.homeId} AND id=${body.id}`;
      await patchTracker(trackerId, { deleted: false });
      expect(await fireAt(body.id)).toBeNull();
    });
  });

  describe('a snooze', () => {
    const soon = () => new Date(Date.now() + HOUR).toISOString();

    it('of a due reminder rings while its due date stands', async () => {
      const { trackerId, id, dueOn } = await sheets();
      const until = soon();
      await expectTxid(edit(id, { snoozedUntil: until, snoozedFor: dueOn }));
      expect(await row(id)).toMatchObject({ snoozed_for: dueOn });
      expect(await fireAt(id)).toBe(until);
      await log(trackerId, today());
      expect(await fireAt(id)).toBe(ringAt(addDays(today(), 13), '09:00'));
      await expectTxid(edit(id, { snoozedUntil: null, snoozedFor: null }));
      expect(await row(id)).toMatchObject({ snoozed_until: null, snoozed_for: null });
    });

    it('of a due reminder for a date it is not open for does not ring', async () => {
      const { id, dueOn } = await sheets();
      await expectTxid(edit(id, { snoozedUntil: soon(), snoozedFor: addDays(dueOn, -1) }));
      expect(await fireAt(id)).toBe(ringAt(addDays(today(), 10), '09:00'));
    });

    it('of a one-off rings while it is not cancelled', async () => {
      const trackerId = await tracker(ada);
      const body = onceReminder(trackerId, `${addDays(today(), 2)}T17:00`);
      await expectTxid(create(body), 201);
      const until = soon();
      await expectTxid(edit(body.id, { snoozedUntil: until, snoozedFor: null }));
      expect(await fireAt(body.id)).toBe(until);
      await log(trackerId, today());
      expect(await fireAt(body.id)).toBeNull();
    });

    it.each([
      ['due', { snoozedUntil: '2030-01-01T00:00:00.000Z' }],
      ['due', { snoozedUntil: '2030-01-01T00:00:00.000Z', snoozedFor: null }],
      ['due', { snoozedUntil: null, snoozedFor: '2030-01-01' }],
      ['due', { localAt: '2030-01-01T10:00', timeZone: BERLIN, setOn: '2030-01-01' }],
      ['due', { localAt: '2030-01-01T10:00' }],
      ['due', { snoozedUntil: '3001-01-01T00:00:00.000Z', snoozedFor: '2030-01-01' }],
      ['once', { snoozedUntil: '2030-01-01T00:00:00.000Z', snoozedFor: '2030-01-01' }],
      ['once', { time: '10:00' }],
      [
        'once',
        { daysBefore: 1, localAt: '2030-01-01T10:00', timeZone: BERLIN, setOn: '2030-01-01' },
      ],
      ['due', {}],
      ['due', { kind: 'once' }],
      ['due', { trackerId: uuidv7() }],
      ['due', { userId: 'someone' }],
      ['due', { fireAt: '2030-01-01T00:00:00.000Z' }],
      ['due', { firedAt: '2030-01-01T00:00:00.000Z' }],
    ])('or edit of a %s reminder is refused if it is %j, changing nothing', async (kind, body) => {
      const trackerId = await tracker(ada);
      const reminder =
        kind === 'due' ? dueReminder(trackerId) : onceReminder(trackerId, '2030-01-01T10:00');
      await expectTxid(create(reminder), 201);
      const before = await everything();
      expect((await edit(reminder.id, body)).status).toBe(400);
      expect(await everything()).toEqual(before);
    });
  });

  describe('a Snooze from an Android notification', () => {
    const snooze = (id: string, body: object, as = ada) =>
      request(`reminders/${id}/snooze`, { body, as });
    const later = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString();

    it('snoozes a due reminder for the due date of the ring it put off', async () => {
      const { id, dueOn } = await sheets();
      const until = later(1);
      const body = { until, snoozedFor: dueOn, ringAt: later(-1) };
      await expectTxid(snooze(id, body));
      expect(await row(id)).toMatchObject({ snoozed_for: dueOn });
      expect(await fireAt(id)).toBe(until);
      // Sent again, as a phone that heard no answer does: nothing more to write.
      expect(await expectTxid(snooze(id, body))).toBeNull();
    });

    it('only ever moves a snooze later', async () => {
      const { id, dueOn } = await sheets();
      const newer = later(2);
      await expectTxid(edit(id, { snoozedUntil: newer, snoozedFor: dueOn }));
      const before = await everything();
      expect(
        await expectTxid(snooze(id, { until: later(1), snoozedFor: dueOn, ringAt: later(-1) })),
      ).toBeNull();
      expect(
        await expectTxid(snooze(id, { until: later(-0.5), snoozedFor: dueOn, ringAt: later(-1) })),
      ).toBeNull();
      expect(await everything()).toEqual(before);
      const latest = later(3);
      await expectTxid(snooze(id, { until: latest, snoozedFor: dueOn, ringAt: later(-1) }));
      expect(await fireAt(id)).toBe(latest);
    });

    it('does not bring back a snooze the scheduler spent', async () => {
      const { id, dueOn } = await sheets();
      const until = later(1);
      await sql`UPDATE reminders SET fired_at=${later(1.5)} WHERE home_id=${ada.homeId} AND id=${id}`;
      expect(
        await expectTxid(snooze(id, { until, snoozedFor: dueOn, ringAt: later(-1) })),
      ).toBeNull();
      expect(await row(id)).toMatchObject({ snoozed_until: null });
    });

    it('snoozes a one-off, unless it was set again since the ring', async () => {
      const trackerId = await tracker(ada);
      const body = onceReminder(trackerId, `${addDays(today(), 2)}T17:00`);
      await expectTxid(create(body), 201);
      const set = new Date((await row(body.id))!.set_at as string).getTime();
      const ring = (offset: number) => new Date(set + offset).toISOString();
      const until = later(1);
      // A ring from before it was set: it was moved since.
      expect(
        await expectTxid(snooze(body.id, { until, snoozedFor: null, ringAt: ring(-60_000) })),
      ).toBeNull();
      expect(await row(body.id)).toMatchObject({ snoozed_until: null });
      await expectTxid(snooze(body.id, { until, snoozedFor: null, ringAt: ring(60_000) }));
      expect(await fireAt(body.id)).toBe(until);
    });

    it('snoozes a one-off set for the minute it was set in, which rang within the grace', async () => {
      const trackerId = await tracker(ada);
      const localAt = `${addDays(today(), 2)}T17:00`;
      const body = onceReminder(trackerId, localAt, { timeZone: 'UTC' });
      await expectTxid(create(body), 201);
      const rang = new Date(`${localAt}:00Z`);
      const setAt = async (after: number) =>
        sql`UPDATE reminders SET set_at=${new Date(rang.getTime() + after).toISOString()} WHERE home_id=${ada.homeId} AND id=${body.id}`;
      const ringAt = rang.toISOString();
      await setAt(90_000);
      expect(
        await expectTxid(snooze(body.id, { until: later(1), snoozedFor: null, ringAt })),
      ).toBeNull();
      await setAt(30_000);
      const until = later(1);
      await expectTxid(snooze(body.id, { until, snoozedFor: null, ringAt }));
      expect(await fireAt(body.id)).toBe(until);
    });

    it('refuses a snooze that does not fit the kind of reminder, changing nothing', async () => {
      const { trackerId, id } = await sheets();
      const once = onceReminder(trackerId, `${addDays(today(), 2)}T17:00`);
      await expectTxid(create(once), 201);
      const before = await everything();
      const ringAt = later(-1);
      expect((await snooze(id, { until: later(1), snoozedFor: null, ringAt })).status).toBe(400);
      expect((await snooze(once.id, { until: later(1), snoozedFor: today(), ringAt })).status).toBe(
        400,
      );
      expect((await snooze(id, { until: 'soon', snoozedFor: today(), ringAt })).status).toBe(400);
      expect(await everything()).toEqual(before);
    });

    it('answers 404 for a reminder that is gone or another user’s', async () => {
      const { id, dueOn } = await sheets();
      const body = { until: later(1), snoozedFor: dueOn, ringAt: later(-1) };
      expect((await snooze(id, body, bob)).status).toBe(404);
      await expectTxid(remove(id));
      expect((await snooze(id, body)).status).toBe(404);
    });
  });

  describe('an edit or delete', () => {
    it('names the transaction of an edit that changes nothing, which still syncs', async () => {
      const { id } = await sheets();
      const before = (await row(id))!;
      const txid = await expectTxid(edit(id, { time: '09:00' }));
      const after = (await row(id))!;
      expect(after.xmin).toBe(String(txid));
      expect(after.updated_at).not.toEqual(before.updated_at);
    });

    it('deletes once, and answers a delete that arrives again', async () => {
      const { id } = await sheets();
      expect(await expectTxid(remove(id))).not.toBeNull();
      expect(await row(id)).toBeUndefined();
      expect(await expectTxid(remove(id))).toBeNull();
      expect((await edit(id, { time: '10:00' })).status).toBe(404);
    });
  });

  describe('the Android app’s alarms', () => {
    const alarms = async (as = ada) => {
      const response = await request('reminders/alarms', { as });
      expect(response.status).toBe(200);
      return reminderAlarmsSchema.strict().parse(await response.json()).alarms;
    };
    const check = async (id: string, at: string | number, as = ada) => {
      const response = await request(`reminders/${id}/ring?at=${new Date(at).getTime()}`, { as });
      expect(response.status, await response.clone().text()).toBe(200);
      return reminderRingCheckSchema.strict().parse(await response.json());
    };

    it('lists the user’s own reminders with their coming rings and words', async () => {
      const { trackerId, id, dueOn } = await sheets({ repeatDaily: true });
      const listed = (await alarms()).find((alarm) => alarm.reminderId === id);
      expect(listed).toMatchObject({ trackerId, title: 'Bed sheets' });
      const satisfies = true;
      expect(listed!.rings.slice(0, 2)).toEqual([
        {
          at: Date.parse(ringAt(addDays(today(), 10), '09:00')),
          body: 'Due tomorrow',
          dueOn,
          satisfies,
        },
        {
          at: Date.parse(ringAt(addDays(today(), 11), '09:00')),
          body: 'Due today',
          dueOn,
          satisfies,
        },
      ]);
      expect((await alarms(bob)).some((alarm) => alarm.reminderId === id)).toBe(false);
    });

    it('say the home’s zone as it is now, which a phone dates its Bounce in', async () => {
      const zone = async () => {
        const response = await request('reminders/alarms', { as: ada });
        return reminderAlarmsSchema.strict().parse(await response.json()).timeZone;
      };
      const before = await zone();
      await sql`UPDATE homes SET time_zone='Pacific/Honolulu' WHERE id=${ada.homeId}`;
      try {
        expect(await zone()).toBe('Pacific/Honolulu');
      } finally {
        await sql`UPDATE homes SET time_zone=${before} WHERE id=${ada.homeId}`;
      }
    });

    it('keeps a reminder with nothing left to ring, and leaves out a deleted tracker’s', async () => {
      const trackerId = await tracker(ada);
      const body = onceReminder(trackerId, `${addDays(today(), 2)}T17:00`);
      await expectTxid(create(body), 201);
      await log(trackerId, today());
      expect((await alarms()).find((alarm) => alarm.reminderId === body.id)?.rings).toEqual([]);
      await patchTracker(trackerId, { deleted: true });
      expect((await alarms()).some((alarm) => alarm.reminderId === body.id)).toBe(false);
    });

    it('says whether a ring still stands, with the reminder as it is now', async () => {
      const { trackerId, id, dueOn } = await sheets();
      const ring = ringAt(addDays(today(), 10), '09:00');
      expect(await check(id, ring)).toMatchObject({
        stands: true,
        alarm: { reminderId: id, rings: [{ at: Date.parse(ring), body: 'Due tomorrow', dueOn }] },
      });
      expect((await check(id, Date.parse(ring) + 60_000)).stands).toBe(false);
      await log(trackerId, today());
      const moved = await check(id, ring);
      expect(moved.stands).toBe(false);
      expect(moved.alarm?.rings[0]?.at).toBe(Date.parse(ringAt(addDays(today(), 13), '09:00')));
    });

    it('stands for a snooze the server rang first, spending it', async () => {
      const { id, dueOn } = await sheets();
      const until = new Date(Date.now() + HOUR);
      await expectTxid(edit(id, { snoozedUntil: until.toISOString(), snoozedFor: dueOn }));
      expect((await check(id, until.toISOString())).stands).toBe(true);
      // As the scheduler leaves it, having rung a second after the snooze came.
      const firedAt = new Date(until.getTime() + 1000).toISOString();
      await sql`UPDATE reminders SET snoozed_until=NULL, snoozed_for=NULL, fired_at=${firedAt}
        WHERE home_id=${ada.homeId} AND id=${id}`;
      expect((await check(id, until.toISOString())).stands).toBe(true);
    });

    it('answers that a reminder gone, another user’s or on a deleted tracker rings nothing', async () => {
      const { trackerId, id } = await sheets();
      const ring = ringAt(addDays(today(), 10), '09:00');
      expect(await check(id, ring, bob)).toEqual({ stands: false, alarm: null });
      await patchTracker(trackerId, { deleted: true });
      expect(await check(id, ring)).toEqual({ stands: false, alarm: null });
      await patchTracker(trackerId, { deleted: false });
      expect((await check(id, ring)).stands).toBe(true);
      await expectTxid(remove(id));
      expect(await check(id, ring)).toEqual({ stands: false, alarm: null });
    });

    it.each(['', 'soon', '-1', '1e12', '9999999999999999'])('refuses a ring at %j', async (at) => {
      const { id } = await sheets();
      expect((await request(`reminders/${id}/ring?at=${at}`, { as: ada })).status).toBe(400);
    });
  });

  describe('isolation', () => {
    it('answers another home’s tracker or reminder as if it did not exist', async () => {
      const { trackerId, id } = await sheets();
      const before = await everything();
      expect((await create(dueReminder(trackerId), bob)).status).toBe(404);
      expect((await edit(id, { time: '10:00' }, bob)).status).toBe(404);
      expect(await expectTxid(remove(id, bob))).toBeNull();
      // Whatever the request says about whose it is.
      const claims = { Cookie: ada.cookie, 'X-Home-Id': ada.homeId, 'X-User-Id': ada.id };
      const options = { as: bob, headers: claims, method: 'PATCH', body: { time: '10:00' } };
      expect((await request(`reminders/${id}?homeId=${ada.homeId}`, options)).status).toBe(404);
      expect(await everything()).toEqual(before);
    });

    it('keeps reminders to their user within one home, and cancels them all alike', async () => {
      // Carol lives in Ada's home: she sees its trackers and only her own reminders.
      const carol = await server.account(BERLIN);
      await sql`DELETE FROM homes WHERE id=${carol.homeId}`;
      await sql`INSERT INTO home_members (home_id, user_id) VALUES (${ada.homeId}, ${carol.id})`;
      const trackerId = await tracker(ada);
      const adas = onceReminder(trackerId, `${addDays(today(), 2)}T17:00`);
      const carols = onceReminder(trackerId, `${addDays(today(), 2)}T18:00`);
      await expectTxid(create(adas, ada), 201);
      await expectTxid(create(carols, carol), 201);
      expect(await row(carols.id)).toMatchObject({ user_id: carol.id, home_id: ada.homeId });

      const before = await everything();
      expect((await edit(adas.id, { snoozedUntil: null, snoozedFor: null }, carol)).status).toBe(
        404,
      );
      expect(await expectTxid(remove(adas.id, carol))).toBeNull();
      expect(await everything()).toEqual(before);

      const shape = server.shapes.reminders!;
      for (const [user, own] of [
        [ada, adas.id],
        [carol, carols.id],
      ] as const) {
        const read = await sql.unsafe(
          `SELECT ${shape.columns.join(', ')} FROM reminders WHERE ${shape.where}`,
          [user.id],
        );
        expect(read.map((each) => each.id)).toContain(own);
        expect(new Set(read.map((each) => each.user_id))).toEqual(new Set([user.id]));
        expect(read[0]).not.toHaveProperty('fire_at');
      }

      // Ada's completion is the home's: it cancels Carol's one-off as well as her own.
      await log(trackerId, today());
      expect(await fireAt(adas.id)).toBeNull();
      expect(await fireAt(carols.id)).toBeNull();
      // Carol's account goes with her reminders, and leaves Ada's.
      await sql`DELETE FROM "user" WHERE id=${carol.id}`;
      expect(await row(carols.id)).toBeUndefined();
      expect(await row(adas.id)).toBeDefined();
    });
  });

  describe('two devices at once', () => {
    /** What the reminder's ring is, worked out afresh from what is committed. */
    async function recomputed(id: string, as = ada) {
      const { reminderContext, reminderIn, ringOf } = await import('../lib/reminders');
      const { reminders } = await import('../db/schema');
      return server.db.transaction(async (tx) => {
        const [fresh] = await tx.select().from(reminders).where(reminderIn(as.homeId, id));
        const context = await reminderContext(tx, as.homeId, fresh!.trackerId);
        return ringOf({ ...fresh!, fireAt: null }, context, new Date())?.at.toISOString() ?? null;
      });
    }

    it('leave every reminder ringing for what they committed, in either order', async () => {
      const trackerId = await tracker(ada);
      const first = await log(trackerId, addDays(today(), -5));
      const due = dueReminder(trackerId, { daysBefore: 2 });
      await expectTxid(create(due), 201);
      for (let round = 0; round < 6; round += 1) {
        const once = onceReminder(trackerId, `${addDays(today(), 4)}T08:00`);
        const tap = newCompletion(today(), { timeKnown: false, zone: BERLIN });
        const writes = [
          () => create(once),
          () => request(`trackers/${trackerId}/completions`, { body: tap, as: ada }),
          () => edit(due.id, { time: round % 2 ? '07:00' : '21:00' }),
          () =>
            edit(due.id, {
              snoozedUntil: new Date(Date.now() + HOUR).toISOString(),
              snoozedFor: addDays(today(), round % 2 ? 9 : 13),
            }),
          () =>
            request(`trackers/${trackerId}/completions/${tap.id}`, { method: 'DELETE', as: ada }),
        ];
        const order = round % 2 ? writes : [...writes].reverse();
        const answers = await Promise.all(order.map((write) => write()));
        for (const answer of answers) expect(answer.status, await answer.text()).toBeLessThan(300);
        for (const id of [due.id, once.id]) expect(await fireAt(id)).toBe(await recomputed(id));
      }
      await undo(trackerId, first.id);
      expect(await fireAt(due.id)).toBe(await recomputed(due.id));
    });

    it('give a tracker made during a zone change the new zone', async () => {
      const home = await server.account(BERLIN);
      const trackerId = await tracker(home);
      await log(trackerId, addDays(today(), -3), home);
      const body = dueReminder(trackerId, { daysBefore: 0 });
      let settled = false;
      let answer!: Promise<Response>;
      await sql.begin(async (tx) => {
        // The zone change holds only the trackers there were before this one.
        await tx`UPDATE homes SET time_zone='Asia/Tokyo' WHERE id=${home.homeId}`;
        answer = create(body, home).then((response) => {
          settled = true;
          return response;
        });
        await new Promise((resolve) => setTimeout(resolve, 300));
        expect(settled).toBe(false);
      });
      await expectTxid(answer, 201);
      expect(await fireAt(body.id, home)).toBe(ringAt(addDays(today(), 11), '09:00', 'Asia/Tokyo'));
    });

    it('let an account go while a write holds one of its trackers', async () => {
      const dana = await server.account(BERLIN);
      const trackerId = await tracker(dana);
      let answer!: Promise<Response>;
      await sql.begin(async (tx) => {
        // A reminder's create holds the tracker, then its row refers to the user.
        await tx`SELECT id FROM trackers WHERE home_id=${dana.homeId} AND id=${trackerId}
          FOR NO KEY UPDATE`;
        answer = request(`admin/users/${dana.id}`, { method: 'DELETE', as: ada });
        await new Promise((resolve) => setTimeout(resolve, 300));
        await tx`SELECT id FROM "user" WHERE id=${dana.id} FOR KEY SHARE`;
      });
      const deleted = await answer;
      expect(deleted.status, await deleted.text()).toBe(200);
      expect(await sql`SELECT id FROM homes WHERE id=${dana.homeId}`).toEqual([]);
    });

    it('do not deadlock a zone change against writes to its trackers', async () => {
      const home = await server.account(BERLIN);
      const trackers = await Promise.all([1, 2, 3, 4, 5].map(() => tracker(home)));
      const reminders = trackers.map((trackerId) => dueReminder(trackerId, { daysBefore: 0 }));
      for (const body of reminders) await expectTxid(create(body, home), 201);
      for (const zone of ['Asia/Tokyo', 'America/St_Johns', BERLIN]) {
        const writes = [
          ...[...trackers].reverse().map(
            (trackerId) => () =>
              request(`trackers/${trackerId}/completions`, {
                body: newCompletion(today(), { timeKnown: false, zone: BERLIN }),
                as: home,
              }),
          ),
          () => request('home', { method: 'PATCH', body: { timeZone: zone }, as: home }),
          ...reminders.map((body) => () => edit(body.id, { repeatDaily: true }, home)),
        ];
        const answers = await Promise.all(writes.map((write) => write()));
        for (const answer of answers) expect(answer.status, await answer.text()).toBeLessThan(300);
        for (const { id } of reminders) {
          expect(await fireAt(id, home)).toBe(await recomputed(id, home));
        }
      }
    });
  });
});
