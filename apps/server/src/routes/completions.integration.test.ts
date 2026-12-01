import { randomUUID } from 'node:crypto';
import {
  addDays,
  type CalendarDate,
  dateInZone,
  type EngineCompletion,
  recomputeCompletions,
  type TrackerSchedule,
} from '@bounce/shared';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  apply,
  remove as removeFrom,
} from '../../../../packages/shared/src/engine/testing/builders';
import {
  expectTxid,
  newCompletion,
  newTracker,
  startTestServer,
  type TestAccount,
  type TestServer,
  testPostgres,
} from '../testing/server';

const weeklyOnSundays = {
  scheduleType: 'fixed_calendar',
  schedule: {
    frequency: 'weekly',
    interval: 1,
    anchor: '2026-01-01',
    startsOn: '2026-09-01',
    earlyDays: null,
    lateDays: null,
    weekdays: [0],
  },
} as const satisfies TrackerSchedule;
const every = (count: number) =>
  ({
    scheduleType: 'relative',
    schedule: { every: count, unit: 'day' },
  }) as const satisfies TrackerSchedule;

type Body = ReturnType<typeof newCompletion>;

// Run inside the worktree stack. Each suite migrates and drops its own empty database.
describe.skipIf(!testPostgres)('completions against Postgres', { timeout: 60_000 }, () => {
  let server: TestServer;
  let sql: TestServer['sql'];
  let ada: TestAccount;
  let bob: TestAccount;
  /** A bounce timer of 14 days of Ada's, with nothing logged. */
  let sheets: string;

  async function tracker(as: TestAccount, changes: Record<string, unknown> = {}) {
    const body = newTracker(changes);
    await expectTxid(server.request('trackers', { body, as }), 201);
    return body.id;
  }
  const at = (trackerId: string, id?: string) =>
    `trackers/${trackerId}/completions${id ? `/${id}` : ''}`;
  const log = (body: Body & { restores?: string }, trackerId = sheets, as = ada) =>
    server.request(at(trackerId), { body, as });
  const edit = (id: string, body: unknown, trackerId = sheets, as = ada) =>
    server.request(at(trackerId, id), { method: 'PATCH', body, as });
  const remove = (id: string, trackerId = sheets, as = ada) =>
    server.request(at(trackerId, id), { method: 'DELETE', as });
  const reschedule = (schedule: TrackerSchedule, trackerId = sheets) =>
    server.request(`trackers/${trackerId}`, { method: 'PATCH', body: schedule, as: ada });
  /** The undo of a removal, as a device sends it: the entry again, under a new id. */
  const undoOf = (body: Body, changes: Partial<Body> = {}) => ({
    ...body,
    ...changes,
    id: uuidv7(),
    restores: body.id,
  });
  const dates = (body: Body) => ({
    completedAt: body.completedAt,
    timeKnown: body.timeKnown,
    completedOn: body.completedOn,
    zone: body.zone,
  });

  const row = async (id: string, as = ada) =>
    (await sql`SELECT *, xmin::text FROM completions WHERE home_id=${as.homeId} AND id=${id}`)[0];
  const tombstone = async (id: string, as = ada) =>
    (await sql`SELECT * FROM completion_tombstones WHERE home_id=${as.homeId} AND id=${id}`)[0];
  const everything = async () => [
    await sql`SELECT *, xmin::text FROM trackers ORDER BY home_id, id`,
    await sql`SELECT *, xmin::text FROM completions ORDER BY home_id, id`,
    await sql`SELECT *, xmin::text FROM completion_tombstones ORDER BY home_id, id`,
  ];
  /** What a tracker's completions are for, by their date, in order. */
  const targets = async (trackerId = sheets) =>
    (
      await sql`SELECT completed_on, due_on, outside_window FROM completions
        WHERE home_id=${ada.homeId} AND tracker_id=${trackerId}
        ORDER BY completed_on, completed_at, id`
    ).map(
      ({ completed_on, due_on, outside_window }) =>
        `${completed_on} for ${due_on}${outside_window ? '!' : ''}`,
    );

  beforeAll(async () => {
    server = await startTestServer('completions');
    ({ sql } = server);
    ada = await server.account('Asia/Kathmandu');
    bob = await server.account('Pacific/Chatham');
  }, 60_000);
  afterAll(() => server?.stop());
  beforeEach(async () => {
    sheets = await tracker(ada);
  });

  describe('a create', () => {
    it('stores one row in one transaction, judged and stamped by the server', async () => {
      await expectTxid(log(newCompletion('2026-10-01')), 201);
      const body = newCompletion('2026-10-20', { note: '  New filter ', zone: 'Asia/Kathmandu' });
      const txid = await expectTxid(
        log({
          ...body,
          trackerId: randomUUID(),
          homeId: bob.homeId,
          dueOn: '1999-01-01',
          outsideWindow: true,
          completedBy: bob.id,
          createdAt: '2001-01-01T00:00:00.000Z',
        } as Body),
        201,
      );
      const stored = (await row(body.id))!;
      expect(stored).toMatchObject({
        home_id: ada.homeId,
        tracker_id: sheets,
        completed_on: '2026-10-20',
        time_known: true,
        zone: 'Asia/Kathmandu',
        due_on: '2026-10-15',
        outside_window: false,
        initial: false,
        note: 'New filter',
        completed_by: ada.id,
        xmin: String(txid),
      });
      expect(new Date(stored.completed_at as string).toISOString()).toBe(body.completedAt);
      expect(Math.abs(Date.now() - +new Date(stored.created_at as string))).toBeLessThan(60_000);
    });

    it('is applied once, however often it is sent', async () => {
      const body = newCompletion('2026-10-01');
      await expectTxid(log(body), 201);
      const before = await everything();
      expect(await expectTxid(log(body))).toBeNull();
      expect(await expectTxid(log({ ...body, completedOn: '2026-01-01', note: 'No' }))).toBeNull();
      // Nor under another tracker: an id is one completion of the home.
      const other = await tracker(ada);
      expect(await expectTxid(log(body, other))).toBeNull();
      expect((await everything())[1]).toEqual(before[1]);

      const twice = newCompletion('2026-10-02');
      const both = await Promise.all([log(twice), log(twice), log(twice)]);
      expect(both.map(({ status }) => status).sort()).toEqual([200, 200, 201]);
      expect(await targets()).toHaveLength(2);
    });

    it('judges the next one again in the same transaction, and no other', async () => {
      const [first, next, last] = ['2026-09-01', '2026-10-20', '2026-11-10'].map((day) =>
        newCompletion(day),
      );
      for (const body of [first!, next!, last!]) await expectTxid(log(body), 201);
      const before = (await row(last!.id))!;
      const txid = await expectTxid(log(newCompletion('2026-10-01')), 201);
      expect(await targets()).toEqual([
        '2026-09-01 for null',
        '2026-10-01 for 2026-09-15',
        '2026-10-20 for 2026-10-15',
        '2026-11-10 for 2026-11-03',
      ]);
      expect(await row(next!.id)).toMatchObject({ xmin: String(txid) });
      expect(await row(last!.id)).toEqual(before);
    });

    it('goes by the schedule of the tracker as it is now', async () => {
      const bins = await tracker(ada, weeklyOnSundays);
      for (const day of ['2026-09-04', '2026-09-13', '2026-09-27']) {
        await expectTxid(log(newCompletion(day), bins), 201);
      }
      expect(await targets(bins)).toEqual([
        '2026-09-04 for 2026-09-06',
        '2026-09-13 for 2026-09-13',
        '2026-09-27 for 2026-09-27',
      ]);
      await expectTxid(reschedule(every(3), bins));
      await expectTxid(log(newCompletion('2026-10-01'), bins), 201);
      expect((await targets(bins)).at(-1)).toBe('2026-10-01 for 2026-09-30');
    });

    it('marks the Last Done entry, which is never for anything', async () => {
      const initial = newCompletion('2026-10-01', { initial: true });
      await expectTxid(log(newCompletion('2026-09-01')), 201);
      await expectTxid(log(initial), 201);
      await expectTxid(log(newCompletion('2026-10-01')), 201);
      expect(await targets()).toEqual([
        '2026-09-01 for null',
        '2026-10-01 for null',
        '2026-10-01 for null',
      ]);
      expect(await row(initial.id)).toMatchObject({ initial: true });
    });

    it.each([
      [{ id: 'tap' }],
      [{ completedAt: 'now' }],
      [{ completedAt: undefined }],
      [{ completedAt: '1800-01-01T00:00:00.000Z' }],
      [{ completedAt: '+010000-01-01T00:00:00.000Z' }],
      [{ timeKnown: null }],
      [{ completedOn: '2026-02-30' }],
      [{ completedOn: '1899-12-31' }],
      [{ zone: 'Mars/Olympus' }],
      [{ initial: undefined }],
      [{ note: 'x'.repeat(501) }],
      [{ restores: 'it' }],
    ])('refuses %j', async (changes) => {
      const before = await everything();
      expect((await log(newCompletion('2026-10-01', changes))).status).toBe(400);
      expect(await everything()).toEqual(before);
    });
  });

  describe('an undo', () => {
    it('removes the completion for good, whichever of them arrives first', async () => {
      const body = newCompletion('2026-10-01');
      await expectTxid(log(body), 201);
      const txid = await expectTxid(remove(body.id));
      expect(txid).not.toBeNull();
      expect(await row(body.id)).toBeUndefined();
      expect(await tombstone(body.id)).toBeDefined();
      for (let replay = 0; replay < 2; replay += 1) {
        expect(await expectTxid(log(body))).toBeNull();
        expect(await expectTxid(remove(body.id))).toBeNull();
      }
      expect(await row(body.id)).toBeUndefined();

      const late = newCompletion('2026-10-02');
      expect(await expectTxid(remove(late.id))).toBeNull();
      expect(await tombstone(late.id)).toMatchObject({ removed: null });
      expect(await expectTxid(log(late))).toBeNull();
      expect(await row(late.id)).toBeUndefined();
      expect((await edit(body.id, { note: 'Late' })).status).toBe(404);
    });

    it('wins a race with the create it undoes, and with another undo', async () => {
      for (let round = 0; round < 15; round += 1) {
        const body = newCompletion('2026-10-01');
        const answers = await Promise.all([log(body), remove(body.id), log(body)]);
        for (const { status } of answers) expect([200, 201]).toContain(status);
        expect(await row(body.id)).toBeUndefined();
        expect(await expectTxid(log(body))).toBeNull();

        const twice = newCompletion('2026-10-02');
        await expectTxid(log(twice), 201);
        const both = await Promise.all([remove(twice.id), remove(twice.id)]);
        const txids = await Promise.all(both.map((answer) => expectTxid(answer)));
        expect(txids.filter((txid) => txid !== null)).toHaveLength(1);
        // Also the one that lost keeps what the other took away.
        expect(await tombstone(twice.id)).toMatchObject({ removed: { trackerId: sheets } });
      }
      expect(await targets()).toEqual([]);
    });

    it('judges the next one again in the same transaction, and no other', async () => {
      const bodies = ['2026-09-01', '2026-10-01', '2026-10-20', '2026-11-10'].map((day) =>
        newCompletion(day),
      );
      for (const body of bodies) await expectTxid(log(body), 201);
      const txid = await expectTxid(remove(bodies[1]!.id));
      expect(await targets()).toEqual([
        '2026-09-01 for null',
        '2026-10-20 for 2026-09-15',
        '2026-11-10 for 2026-11-03',
      ]);
      expect(await row(bodies[2]!.id)).toMatchObject({ xmin: String(txid) });
    });
  });

  describe('undoing a removal', () => {
    /** Four completions, after which the schedule was edited. */
    async function history() {
      const bodies = ['2026-09-01', '2026-10-01', '2026-10-20', '2026-11-10'].map((day, index) =>
        newCompletion(day, { note: `Number ${index}`, completedAt: `${day}T07:30:00.000Z` }),
      );
      for (const body of bodies) await expectTxid(log(body), 201);
      await expectTxid(reschedule(every(60)));
      return bodies as [Body, Body, Body, Body];
    }
    const before = [
      '2026-09-01 for null',
      '2026-10-01 for 2026-09-15',
      '2026-10-20 for 2026-10-15',
      '2026-11-10 for 2026-11-03',
    ];

    it('puts history back as it read, the neighbor included, after a schedule edit', async () => {
      const bodies = await history();
      for (const body of bodies) {
        const old = (await row(body.id))!;
        await expectTxid(remove(body.id));
        expect(await targets()).not.toEqual(before);
        const undo = undoOf(body);
        const txid = await expectTxid(log(undo), 201);
        expect(await targets()).toEqual(before);
        expect(await row(body.id)).toBeUndefined();
        expect(await row(undo.id)).toEqual({
          ...old,
          id: undo.id,
          xmin: String(txid),
          created_at: expect.anything(),
        });
        body.id = undo.id;
      }
    });

    it('puts a calendar’s history back, window and all', async () => {
      const bins = await tracker(ada, weeklyOnSundays);
      const bodies = ['2026-09-04', '2026-09-13', '2026-09-27', '2026-10-01'].map((day) =>
        newCompletion(day),
      );
      for (const body of bodies) await expectTxid(log(body, bins), 201);
      const read = await targets(bins);
      const { schedule } = weeklyOnSundays;
      const edited = { ...schedule, weekdays: [3], startsOn: '2026-09-20', lateDays: 0 };
      await expectTxid(reschedule({ ...weeklyOnSundays, schedule: edited }, bins));
      for (const body of bodies) {
        await expectTxid(remove(body.id, bins));
        await expectTxid(log(undoOf(body), bins), 201);
        expect(await targets(bins)).toEqual(read);
      }
    });

    it('takes the values from the tombstone, not from the request', async () => {
      const [, second] = await history();
      const old = (await row(second.id))!;
      await expectTxid(remove(second.id));
      const undo = undoOf(second, {
        completedAt: '2026-11-29T00:00:00.000Z',
        completedOn: '2026-11-29',
        timeKnown: false,
        zone: 'Pacific/Chatham',
      });
      Object.assign(undo, { dueOn: '1999-01-01', outsideWindow: true, removed: { dueOn: null } });
      await expectTxid(log(undo), 201);
      const { id: _, xmin: __, created_at: ___, ...values } = old;
      expect(await row(undo.id)).toMatchObject(values);
    });

    it('has the note and the mark of the request, which is the same entry', async () => {
      const initial = newCompletion('2026-10-01', { initial: true });
      await expectTxid(log(initial), 201);
      await expectTxid(remove(initial.id));
      const undo = undoOf(initial, { note: 'Edited since' });
      await expectTxid(log(undo), 201);
      expect(await row(undo.id)).toMatchObject({ initial: true, note: 'Edited since' });
    });

    it('is applied once, and stays undone in turn', async () => {
      const [, second] = await history();
      await expectTxid(remove(second.id));
      const undo = undoOf(second);
      await expectTxid(log(undo), 201);
      for (let replay = 0; replay < 2; replay += 1) {
        // All that the device ever sent, again and in this order.
        expect(await expectTxid(log(second))).toBeNull();
        expect(await expectTxid(remove(second.id))).toBeNull();
        expect(await expectTxid(log(undo))).toBeNull();
      }
      expect(await targets()).toEqual(before);

      await expectTxid(remove(undo.id));
      expect(await expectTxid(log(undo))).toBeNull();
      const again = undoOf(undo);
      await expectTxid(log(again), 201);
      expect(await targets()).toEqual(before);
    });

    it('is sent by two devices at once, which keeps both rows on one target', async () => {
      const [, second] = await history();
      await expectTxid(remove(second.id));
      const undos = [undoOf(second), undoOf(second)];
      const answers = await Promise.all(undos.map((undo) => log(undo)));
      expect(answers.map(({ status }) => status)).toEqual([201, 201]);
      expect(await targets()).toEqual([before[0], before[1], before[1], before[2], before[3]]);
      // And one of them is undone by a device, at the same time as the other is sent again.
      await Promise.all([remove(undos[0]!.id), log(undos[1]!)]);
      expect(await targets()).toEqual(before);
    });

    it('leaves what has changed since as it is', async () => {
      const [, second, third] = await history();
      await expectTxid(remove(second.id));
      // The next one was moved, so it is no longer what the removal left.
      const moved = newCompletion('2026-10-22');
      await expectTxid(edit(third.id, dates(moved)));
      await expectTxid(log(undoOf(second)), 201);
      expect(await targets()).toEqual([
        '2026-09-01 for null',
        '2026-10-01 for 2026-09-15',
        '2026-10-22 for 2026-11-30',
        '2026-11-10 for 2026-12-21',
      ]);
    });

    it('shares the date with what was logged on it since', async () => {
      const [, second] = await history();
      await expectTxid(remove(second.id));
      await expectTxid(log(newCompletion('2026-10-01')), 201);
      await expectTxid(log(undoOf(second)), 201);
      const [, one, two] = await targets();
      expect([one, two]).toEqual(['2026-10-01 for 2026-10-31', '2026-10-01 for 2026-10-31']);
    });

    it('is a new completion when the home removed nothing of the kind', async () => {
      const [, second] = await history();
      await expectTxid(remove(second.id));
      const other = await tracker(ada);
      const theirs = await tracker(bob, { id: sheets });
      const unremoved = newCompletion('2026-10-02');
      const unknown = { id: randomUUID() };
      const body = newCompletion('2026-10-05');
      // Another tracker’s removal, another home’s, one that never was, and one undone unseen.
      await expectTxid(log({ ...body, restores: second.id }, other), 201);
      expect(await targets(other)).toEqual(['2026-10-05 for null']);
      await expectTxid(log({ ...body, restores: second.id }, theirs, bob), 201);
      expect(await row(body.id, bob)).toMatchObject({ completed_on: '2026-10-05', due_on: null });
      expect(await expectTxid(remove(unremoved.id, other))).toBeNull();
      for (const { id } of [unknown, unremoved]) {
        await expectTxid(log({ ...newCompletion('2026-10-06'), restores: id }, other), 201);
      }
      expect(await targets(other)).toEqual([
        '2026-10-05 for null',
        '2026-10-06 for 2026-10-19',
        '2026-10-06 for 2026-10-19',
      ]);
    });

    it('that arrives before its removal is judged now, and the removal still applies', async () => {
      const [, second] = await history();
      await expectTxid(log(undoOf(second)), 201);
      await expectTxid(remove(second.id));
      expect(await targets()).toEqual(before);
    });

    it('of a completion that another tracker was asked to remove first restores it all the same', async () => {
      const [, second] = await history();
      const other = await tracker(ada);
      expect(await expectTxid(remove(second.id, other))).toBeNull();
      expect(await tombstone(second.id)).toMatchObject({ removed: null });
      expect(await targets()).toEqual(before);
      await expectTxid(remove(second.id));
      await expectTxid(log(undoOf(second)), 201);
      expect(await targets()).toEqual(before);
    });

    it('works on a deleted tracker, and not on one removed for good', async () => {
      const [, second] = await history();
      await expectTxid(remove(second.id));
      const deleted = (value: boolean) =>
        server.request(`trackers/${sheets}`, {
          method: 'PATCH',
          body: { deleted: value },
          as: ada,
        });
      await expectTxid(deleted(true));
      const undo = undoOf(second);
      await expectTxid(log(undo), 201);
      expect(await targets()).toEqual(before);
      await expectTxid(remove(undo.id));
      await expectTxid(server.request(`trackers/${sheets}`, { method: 'DELETE', as: ada }));
      expect((await log(undoOf(undo))).status).toBe(404);
    });
  });

  describe('an edit', () => {
    it('changes the dates as one, and the note as another', async () => {
      const body = newCompletion('2026-10-01');
      await expectTxid(log(body), 201);
      const moved = newCompletion('2026-10-05', { zone: 'Asia/Kathmandu' });
      // Two devices: one moves it, one writes a note it still has the old dates with.
      await expectTxid(edit(body.id, dates(moved)));
      const txid = await expectTxid(edit(body.id, { note: 'Both sides' }));
      const stored = await row(body.id);
      expect(stored).toMatchObject({
        completed_on: '2026-10-05',
        zone: 'Asia/Kathmandu',
        note: 'Both sides',
        initial: false,
        completed_by: ada.id,
        xmin: String(txid),
      });
      expect(new Date(stored!.completed_at as string).toISOString()).toBe(moved.completedAt);
    });

    it('judges itself and the next one in order again', async () => {
      const bodies = ['2026-09-01', '2026-10-01', '2026-10-20', '2026-11-10'].map((day) =>
        newCompletion(day),
      );
      for (const body of bodies) await expectTxid(log(body), 201);
      const txid = await expectTxid(edit(bodies[1]!.id, dates(newCompletion('2026-10-25'))));
      expect(await targets()).toEqual([
        '2026-09-01 for null',
        '2026-10-20 for 2026-10-15',
        '2026-10-25 for 2026-11-03',
        '2026-11-10 for 2026-11-08',
      ]);
      expect(await row(bodies[3]!.id)).toMatchObject({ xmin: String(txid) });
    });

    it('that changes nothing answers that there is nothing to wait for', async () => {
      const body = newCompletion('2026-10-01', { note: 'Both sides' });
      await expectTxid(log(body), 201);
      const before = await everything();
      expect(await expectTxid(edit(body.id, { note: 'Both sides' }))).toBeNull();
      expect(await expectTxid(edit(body.id, dates(body)))).toBeNull();
      expect(await expectTxid(edit(body.id, { ...dates(body), note: ' Both sides ' }))).toBeNull();
      expect(await everything()).toEqual(before);
      // Any one of them is a change.
      for (const changes of [
        { ...dates(body), zone: 'Asia/Kathmandu' },
        { ...dates(body), timeKnown: false },
        { ...dates(body), completedAt: '2026-10-01T08:00:00.000Z' },
        { note: null },
      ]) {
        expect(await expectTxid(edit(body.id, changes))).not.toBeNull();
      }
    });

    it('of a zone or a time of day moves no target', async () => {
      const bodies = ['2026-09-01', '2026-10-01', '2026-10-20'].map((day) => newCompletion(day));
      for (const body of bodies) await expectTxid(log(body), 201);
      await expectTxid(reschedule(every(60)));
      const before = await targets();
      const { id } = bodies[1]!;
      const noon = dates(bodies[1]!);
      await expectTxid(edit(id, { ...noon, zone: 'Asia/Kathmandu' }));
      await expectTxid(edit(id, { ...noon, completedAt: '2026-10-01T06:00:00.000Z' }));
      await expectTxid(edit(id, { ...noon, timeKnown: false }));
      await expectTxid(edit(id, { note: 'Quick' }));
      expect(await targets()).toEqual(before);
    });

    it('is refused when it is of anything else, or of a part of the dates', async () => {
      const body = newCompletion('2026-10-01');
      await expectTxid(log(body), 201);
      const before = await everything();
      for (const changes of [
        {},
        { completedOn: '2026-10-02' },
        { completedAt: '2026-10-02T12:00:00.000Z', timeKnown: true },
        { ...dates(body), zone: undefined },
        { ...dates(body), completedOn: '2026-13-01' },
        { initial: true },
        { dueOn: '2026-10-02' },
        { outsideWindow: true },
        { trackerId: randomUUID() },
        { completedBy: bob.id },
        { note: 'Fine', id: randomUUID() },
      ]) {
        expect((await edit(body.id, changes)).status, JSON.stringify(changes)).toBe(400);
      }
      expect(await everything()).toEqual(before);
    });
  });

  describe('the clock', () => {
    const future = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

    it('caps what is ahead of it, and dates it in its zone', async () => {
      for (const zone of ['Pacific/Kiritimati', 'Asia/Kathmandu', 'Pacific/Pago_Pago', 'UTC']) {
        const body = newCompletion('2999-01-01', { completedAt: future(400), zone });
        const day = newCompletion('2999-01-01', { timeKnown: false, zone });
        for (const { id } of [body, day]) {
          const sent = id === body.id ? body : day;
          await expectTxid(log(sent), 201);
          const stored = (await row(id))!;
          const received = new Date(stored.created_at as string);
          expect(stored.completed_on).toBe(dateInZone(received, zone));
          expect(+new Date(stored.completed_at as string)).toBeLessThanOrEqual(+received);
          if (sent.timeKnown) expect(stored.completed_at).toBe(stored.created_at);
        }
      }
    });

    it('caps an edit too', async () => {
      const body = newCompletion('2026-10-01');
      await expectTxid(log(body), 201);
      await expectTxid(edit(body.id, { ...dates(body), completedAt: future(30) }));
      const completed = new Date((await row(body.id))!.completed_at as string);
      expect(Math.abs(Date.now() - +completed)).toBeLessThan(60_000);
      expect((await row(body.id))!.completed_on).toBe(dateInZone(completed, 'UTC'));
    });

    it('trusts a past instant, and not the day sent with it', async () => {
      const cases = [
        // 20:00 UTC is the next morning in Kathmandu, and the same day in New York.
        ['2026-10-01T20:00:00.000Z', 'Asia/Kathmandu', '2026-10-02'],
        ['2026-10-01T20:00:00.000Z', 'America/New_York', '2026-10-01'],
        // Either side of midnight, on the day New York's clocks go back.
        ['2026-11-01T03:59:59.999Z', 'America/New_York', '2026-10-31'],
        ['2026-11-01T04:00:00.000Z', 'America/New_York', '2026-11-01'],
        ['2026-11-02T04:59:59.999Z', 'America/New_York', '2026-11-01'],
        ['2026-11-02T05:00:00.000Z', 'America/New_York', '2026-11-02'],
      ] as const;
      for (const [completedAt, zone, completedOn] of cases) {
        const body = newCompletion('2026-01-01', { completedAt, zone });
        await expectTxid(log(body), 201);
        expect(await row(body.id)).toMatchObject({ completed_on: completedOn, zone });
      }
    });

    it('puts a completion with only a day at noon there, whatever instant was sent', async () => {
      const cases = [
        ['2026-03-08', 'America/New_York', '2026-03-08T16:00:00.000Z'],
        ['2026-03-07', 'America/New_York', '2026-03-07T17:00:00.000Z'],
        ['2026-11-01', 'America/New_York', '2026-11-01T17:00:00.000Z'],
        ['2026-10-01', 'Asia/Kathmandu', '2026-10-01T06:15:00.000Z'],
        ['2026-10-01', 'Pacific/Kiritimati', '2026-09-30T22:00:00.000Z'],
      ] as const;
      for (const [day, zone, noon] of cases) {
        const body = newCompletion(day, { timeKnown: false, zone, completedAt: future(-1) });
        await expectTxid(log(body), 201);
        const stored = (await row(body.id))!;
        expect(stored).toMatchObject({ completed_on: day, time_known: false, zone });
        expect(new Date(stored.completed_at as string).toISOString()).toBe(noon);
      }
    });

    it('keeps the zone each was read in when the home moves', async () => {
      const home = (timeZone: string) =>
        server.request('home', { method: 'PATCH', body: { timeZone }, as: ada });
      const instant = '2026-10-01T20:00:00.000Z';
      const before = newCompletion('2026-10-02', { completedAt: instant, zone: 'Asia/Kathmandu' });
      await expectTxid(log(before), 201);
      await expectTxid(home('America/New_York'));
      // Made offline before the move reached its device, and after it.
      const late = newCompletion('2026-10-02', { completedAt: instant, zone: 'Asia/Kathmandu' });
      const after = newCompletion('2026-10-01', { completedAt: instant, zone: 'America/New_York' });
      for (const body of [late, after]) await expectTxid(log(body), 201);
      expect(await row(before.id)).toMatchObject({ completed_on: '2026-10-02' });
      expect(await row(late.id)).toMatchObject({ completed_on: '2026-10-02' });
      expect(await row(after.id)).toMatchObject({ completed_on: '2026-10-01' });
      await expectTxid(home('Asia/Kathmandu'));
    });
  });

  describe('two devices', () => {
    it('that complete one tracker keep both, and share the due date on one day', async () => {
      await expectTxid(log(newCompletion('2026-10-01')), 201);
      const taps = [0, 1, 2, 3].map((hour) =>
        newCompletion('2026-10-14', { completedAt: `2026-10-14T0${hour}:00:00.000Z` }),
      );
      const answers = await Promise.all(taps.map((body) => log(body)));
      expect(answers.map(({ status }) => status)).toEqual([201, 201, 201, 201]);
      expect(await targets()).toEqual([
        '2026-10-01 for null',
        ...taps.map(() => '2026-10-14 for 2026-10-15'),
      ]);
    });

    it('that write at once leave the history one order of them would', async () => {
      for (let round = 0; round < 10; round += 1) {
        const id = await tracker(ada);
        const days = ['2026-09-01', '2026-09-20', '2026-10-02', '2026-10-20', '2026-11-11'];
        await Promise.all(days.map((day) => log(newCompletion(day), id)));
        // Each is judged by the one before it, or by what was there when it arrived and then
        // judged again when that one did.
        expect(await targets(id)).toEqual([
          '2026-09-01 for null',
          '2026-09-20 for 2026-09-15',
          '2026-10-02 for 2026-10-04',
          '2026-10-20 for 2026-10-16',
          '2026-11-11 for 2026-11-03',
        ]);
      }
    });
  });

  describe('a tracker', () => {
    const patch = (body: unknown, id = sheets) =>
      server.request(`trackers/${id}`, { method: 'PATCH', body, as: ada });
    const removeForGood = (id = sheets) =>
      server.request(`trackers/${id}`, { method: 'DELETE', as: ada });

    it('that is deleted keeps the completions that still arrive, and their edits', async () => {
      await expectTxid(log(newCompletion('2026-10-01')), 201);
      await expectTxid(patch({ deleted: true }));
      const body = newCompletion('2026-10-20');
      await expectTxid(log(body), 201);
      await expectTxid(edit(body.id, { note: 'From the attic' }));
      expect(await targets()).toEqual(['2026-10-01 for null', '2026-10-20 for 2026-10-15']);
      await expectTxid(patch({ deleted: false }));
      expect(await row(body.id)).toMatchObject({ note: 'From the attic' });
    });

    it('that is removed for good as a completion arrives takes it along or refuses it', async () => {
      for (let round = 0; round < 15; round += 1) {
        const id = await tracker(ada);
        const body = newCompletion('2026-10-01');
        await expectTxid(patch({ deleted: true }, id));
        const [logged, removed] = await Promise.all([log(body, id), removeForGood(id)]);
        expect([201, 404]).toContain(logged.status);
        expect(await expectTxid(removed)).not.toBeNull();
        expect(await row(body.id)).toBeUndefined();
      }
    });

    it('whose schedule changes as a completion arrives judges it by one of the two', async () => {
      for (let round = 0; round < 10; round += 1) {
        const id = await tracker(ada);
        await expectTxid(log(newCompletion('2026-10-01'), id), 201);
        const [logged, changed] = await Promise.all([
          log(newCompletion('2026-10-25'), id),
          reschedule(every(7), id),
        ]);
        expect([logged.status, changed.status]).toEqual([201, 200]);
        expect(['2026-10-25 for 2026-10-15', '2026-10-25 for 2026-10-08']).toContain(
          (await targets(id))[1],
        );
      }
    });
  });

  describe('isolation', () => {
    it('answers for another home’s tracker or completion as for one that never was', async () => {
      const body = newCompletion('2026-10-01');
      await expectTxid(log(body), 201);
      const before = await everything();
      const own = await tracker(bob);
      const start = await everything();
      const missing = randomUUID();
      for (const [trackerId, id] of [
        [sheets, body.id],
        [own, body.id],
        [missing, body.id],
        [missing, missing],
      ] as const) {
        const answer = await edit(id, { note: 'Bob’s' }, trackerId, bob);
        expect(answer.status).toBe(404);
        expect(await answer.json()).toEqual({ error: 'Completion not found' });
      }
      for (const trackerId of [sheets, missing]) {
        const answer = await log(newCompletion('2026-10-02'), trackerId, bob);
        expect(answer.status).toBe(404);
        expect(await answer.json()).toEqual({ error: 'Tracker not found' });
      }
      expect(await everything()).toEqual(start);
      // A removal leaves a tombstone of the home's own, whatever the id.
      for (const trackerId of [sheets, own, missing]) {
        expect(await expectTxid(remove(body.id, trackerId, bob))).toBeNull();
      }
      expect(await row(body.id)).toEqual(before[1]!.find(({ id }) => id === body.id));
      expect(await tombstone(body.id)).toBeUndefined();
      expect(await tombstone(body.id, bob)).toMatchObject({ removed: null });
      await expectTxid(edit(body.id, { note: 'Ada’s' }));
      expect(await expectTxid(remove(body.id))).not.toBeNull();
    });

    it('keeps two homes’ completions of one id apart', async () => {
      const theirs = await tracker(bob, { id: sheets });
      const body = newCompletion('2026-10-01');
      await expectTxid(log(body), 201);
      await expectTxid(log({ ...body, note: 'Bob’s' }, theirs, bob), 201);
      await expectTxid(edit(body.id, dates(newCompletion('2026-10-09')), theirs, bob));
      expect(await row(body.id)).toMatchObject({ completed_on: '2026-10-01', note: null });
      await expectTxid(remove(body.id, theirs, bob));
      expect(await row(body.id)).toBeDefined();
      expect(await expectTxid(log(body))).toBeNull();
      // Bob's removal restores nothing of Ada's.
      const undo = undoOf(body);
      await expectTxid(log(undo), 201);
      expect(await row(undo.id)).toMatchObject({ completed_on: '2026-10-01' });
    });

    it('edits and removes a completion only under its own tracker', async () => {
      const other = await tracker(ada);
      const body = newCompletion('2026-10-01');
      await expectTxid(log(body), 201);
      expect((await edit(body.id, { note: 'No' }, other)).status).toBe(404);
      expect(await expectTxid(remove(body.id, other))).toBeNull();
      expect(await row(body.id)).toMatchObject({ note: null });
    });
  });

  it('is the same one however its id is written', async () => {
    const body = newCompletion('2026-10-01');
    const upper = body.id.toUpperCase();
    const tracker = sheets.toUpperCase();
    expect(upper).not.toBe(body.id);
    await expectTxid(log({ ...body, id: upper }, tracker), 201);
    expect(await row(body.id)).toMatchObject({ id: body.id, tracker_id: sheets });
    expect(await expectTxid(log(body))).toBeNull();
    expect(await expectTxid(log({ ...body, id: upper }))).toBeNull();
    expect(await expectTxid(edit(upper, { note: 'Both' }, tracker))).not.toBeNull();
    expect(await expectTxid(remove(upper, tracker))).not.toBeNull();
    expect(await row(body.id)).toBeUndefined();
    const undo = undoOf({ ...body, id: upper, ...dates(newCompletion('2026-10-09')) });
    await expectTxid(log(undo, tracker), 201);
    expect(await targets()).toEqual(['2026-10-01 for null']);
  });

  /**
   * The same changes, one after another, to the server over HTTP and to the engine in memory.
   * The server's rows must be the engine's, whatever the order of the changes.
   */
  it.each([1, 2, 3, 4, 5, 6, 7, 8])('agrees with the engine on history %i', async (seed) => {
    let state = seed * 0x9e3779b9;
    const random = (below: number) => {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) % below;
    };
    const pick = <T>(list: readonly T[]) => list[random(list.length)]!;
    const { schedule } = weeklyOnSundays;
    const schedules: TrackerSchedule[] = [
      every(1),
      every(6),
      every(20),
      weeklyOnSundays,
      { ...weeklyOnSundays, schedule: { ...schedule, weekdays: [1, 4], earlyDays: 0 } },
      { ...weeklyOnSundays, schedule: { ...schedule, startsOn: '2026-09-20', lateDays: 1 } },
      { ...weeklyOnSundays, schedule: { ...schedule, interval: 2, earlyDays: 3 } },
    ];
    const someDay = (): CalendarDate => addDays('2026-08-25', random(40));
    const someTime = () => `0${random(3)}:00:00.000Z`;
    const dated = (changes: Record<string, unknown> = {}) => {
      const day = someDay();
      return newCompletion(day, { completedAt: `${day}T${someTime()}`, ...changes });
    };
    const entry = ({ id, completedOn, completedAt, initial }: Body) => ({
      id,
      completedOn,
      completedAt: new Date(completedAt),
      initial,
    });

    let plan: TrackerSchedule = pick(schedules);
    const id = await tracker(ada, plan);
    const full = () => ({ ...plan, leadDays: null, escalation: 'standard' as const });
    let rows: EngineCompletion[] = [];
    const sent = new Map<string, Body>();
    const undoable: { body: Body; restore: ReturnType<typeof removeFrom>['restore'] }[] = [];

    for (let step = 0; step < 60; step += 1) {
      const choice = random(10);
      const row = rows.length > 0 ? pick(rows) : null;
      if (choice < 4 || !row) {
        const body = dated({ initial: rows.length === 0 && random(2) === 0 });
        sent.set(body.id, body);
        await expectTxid(log(body, id), 201);
        rows = apply(full(), rows, { type: 'add', completion: entry(body) });
      } else if (choice < 6) {
        const moved = dated();
        await edit(row.id, dates(moved), id);
        const { completedOn, completedAt } = entry(moved);
        sent.set(row.id, { ...sent.get(row.id)!, ...dates(moved) });
        // The server does not judge again for an edit that moves nothing.
        if (completedOn !== row.completedOn || +completedAt !== +row.completedAt) {
          rows = apply(full(), rows, { type: 'edit', id: row.id, completedOn, completedAt });
        }
      } else if (choice < 8) {
        const { rows: left, restore } = removeFrom(full(), rows, row.id);
        await expectTxid(remove(row.id, id));
        undoable.push({ body: sent.get(row.id)!, restore });
        rows = left;
      } else if (choice < 9 && undoable.length > 0) {
        const [{ body, restore }] = undoable.splice(random(undoable.length), 1) as [
          (typeof undoable)[number],
        ];
        const undo = undoOf(body);
        sent.set(undo.id, undo);
        await expectTxid(log(undo, id), 201);
        rows = restore(full(), rows, undo.id);
      } else {
        plan = pick(schedules);
        await expectTxid(reschedule(plan, id));
      }

      const stored = await sql`SELECT * FROM completions
        WHERE home_id=${ada.homeId} AND tracker_id=${id}`;
      const byId = (list: EngineCompletion[]) =>
        [...list].sort((a, b) => (a.id < b.id ? -1 : 1)).map((each) => ({ ...each }));
      expect(
        byId(
          stored.map((each) => ({
            id: each.id as string,
            completedOn: each.completed_on as string,
            completedAt: new Date(each.completed_at as string),
            initial: each.initial as boolean,
            dueOn: each.due_on as string | null,
            outsideWindow: each.outside_window as boolean,
          })),
        ),
      ).toEqual(byId(rows));
    }
    // It went through all of it.
    expect(rows.length).toBeGreaterThan(0);
    expect(recomputeCompletions(full(), rows, { type: 'remove', id: rows[0]!.id })).toBeDefined();
  });
});
