import { addDays, type CalendarDate, dateInZone, instantInZone } from '@bounce/shared';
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
const USAGE = { scheduleType: 'usage', schedule: { every: 5 } } as const;
const RELATIVE = { scheduleType: 'relative', schedule: { every: 7, unit: 'day' } } as const;
const today = () => dateInZone(new Date(), BERLIN);
const ringAt = (date: CalendarDate, time: string) =>
  instantInZone(date, time, BERLIN).toISOString();

// Usage counters, whose uses count toward a Bounce (docs/spec.md, Schedules). Run inside the
// worktree stack. Each suite migrates and drops its own empty database.
describe.skipIf(!testPostgres)('usage counters against Postgres', { timeout: 60_000 }, () => {
  let server: TestServer;
  let sql: TestServer['sql'];
  let ada: TestAccount;

  const request: TestServer['request'] = (path, options) => server.request(path, options);
  async function tracker(changes: Record<string, unknown> = {}) {
    const body = newTracker(changes);
    await expectTxid(request('trackers', { body, as: ada }), 201);
    return body.id;
  }
  const patchTracker = (id: string, body: object) =>
    request(`trackers/${id}`, { method: 'PATCH', body, as: ada });
  const completionsOf = (trackerId: string) => `trackers/${trackerId}/completions`;
  const send = (trackerId: string, body: object) =>
    request(completionsOf(trackerId), { body, as: ada });
  async function log(trackerId: string, day: CalendarDate, changes: Record<string, unknown> = {}) {
    const body = newCompletion(day, { zone: BERLIN, ...changes });
    await expectTxid(send(trackerId, body), 201);
    return body;
  }
  const use = (trackerId: string, day: CalendarDate, changes: Record<string, unknown> = {}) =>
    log(trackerId, day, { kind: 'use', ...changes });
  const remove = (trackerId: string, id: string) =>
    request(`${completionsOf(trackerId)}/${id}`, { method: 'DELETE', as: ada });
  /** What a tracker's entries are and are for, by their date, in order. */
  const targets = async (trackerId: string) =>
    (
      await sql`SELECT completed_on, kind, due_on, outside_window FROM completions
        WHERE home_id=${ada.homeId} AND tracker_id=${trackerId}
        ORDER BY completed_on, completed_at, id`
    ).map(
      ({ completed_on, kind, due_on, outside_window }) =>
        `${completed_on} ${kind} for ${due_on}${outside_window ? '!' : ''}`,
    );
  const row = async (id: string) =>
    (await sql`SELECT * FROM completions WHERE home_id=${ada.homeId} AND id=${id}`)[0];
  const tombstone = async (id: string) =>
    (await sql`SELECT * FROM completion_tombstones WHERE home_id=${ada.homeId} AND id=${id}`)[0];
  const trackerRow = async (id: string) =>
    (await sql`SELECT * FROM trackers WHERE home_id=${ada.homeId} AND id=${id}`)[0];
  async function reminder(trackerId: string, changes: Record<string, unknown>) {
    const body = { id: uuidv7(), trackerId, ...changes };
    await expectTxid(request('reminders', { body, as: ada }), 201);
    return body.id;
  }
  const fireAt = async (id: string) => {
    const [found] =
      await sql`SELECT fire_at FROM reminders WHERE home_id=${ada.homeId} AND id=${id}`;
    expect(found, `reminder ${id}`).toBeDefined();
    const value = found!.fire_at as string | null;
    return value === null ? null : new Date(value).toISOString();
  };

  beforeAll(async () => {
    server = await startTestServer('usage');
    ({ sql } = server);
    ada = await server.account(BERLIN);
  }, 60_000);
  afterAll(() => server?.stop());

  it('is created with a count of uses, from 1 to 999 and in no unit, its lead in uses its own', async () => {
    const id = await tracker({ ...USAGE, leadDays: 2, priority: 'high' });
    expect(await trackerRow(id)).toMatchObject({
      schedule_type: 'usage',
      schedule: { every: 5 },
      lead_days: 2,
      priority: 'high',
    });
    await tracker({ scheduleType: 'usage', schedule: { every: 999 } });
    // Its lead in uses is the schedule's; its lead in days stays for a dated schedule.
    const led = await tracker({
      scheduleType: 'usage',
      schedule: { every: 5, lead: 2 },
      leadDays: 14,
    });
    expect(await trackerRow(led)).toMatchObject({ schedule: { every: 5, lead: 2 }, lead_days: 14 });
    const refusedSchedules = [
      { every: 0 },
      { every: 1000 },
      { every: 5, unit: 'day' },
      { every: 5, lead: 0 },
      { every: 5, lead: 1000 },
      {},
    ];
    for (const schedule of refusedSchedules) {
      const refused = await request('trackers', {
        body: newTracker({ scheduleType: 'usage', schedule }),
        as: ada,
      });
      expect(refused.status, JSON.stringify(schedule)).toBe(400);
    }
    expect((await patchTracker(id, { schedule: { every: 0 } })).status).toBe(400);
  });

  it('stores uses with no target, a Bounce as a completion, and refuses a first use', async () => {
    const id = await tracker(USAGE);
    await log(id, '2026-11-01', { initial: true });
    const first = await use(id, '2026-11-02');
    expect(await row(first.id)).toMatchObject({
      kind: 'use',
      due_on: null,
      outside_window: false,
      initial: false,
    });
    const bounce = await log(id, '2026-11-03');
    expect(bounce).not.toHaveProperty('kind');
    expect(await row(bounce.id)).toMatchObject({ kind: 'complete' });
    const initialUse = newCompletion('2026-11-04', { kind: 'use', initial: true });
    expect((await send(id, initialUse)).status).toBe(400);
    expect((await send(id, newCompletion('2026-11-04', { kind: 'spent' }))).status).toBe(400);
    expect(await row(initialUse.id)).toBeUndefined();
    expect(await targets(id)).toEqual([
      '2026-11-01 complete for null',
      '2026-11-02 use for null',
      '2026-11-03 complete for null',
    ]);
    // The database holds a use to the same rule, whoever writes it.
    await expect(
      sql`UPDATE completions SET due_on='2026-11-09' WHERE home_id=${ada.homeId} AND id=${first.id}`,
    ).rejects.toThrow(/completions_kind/);
  });

  it('keeps every use, and a replay of one changes nothing', async () => {
    const id = await tracker(USAGE);
    const once = await use(id, '2026-11-02');
    await use(id, '2026-11-02');
    expect(await targets(id)).toEqual(['2026-11-02 use for null', '2026-11-02 use for null']);
    expect(await expectTxid(send(id, once))).toBeNull();
    expect(await targets(id)).toHaveLength(2);
  });

  it('undoes a use for good, and restores a removed one as a use', async () => {
    const id = await tracker(RELATIVE);
    await log(id, '2026-11-01', { initial: true });
    await log(id, '2026-11-09');
    const before = await targets(id);

    const undone = await use(id, '2026-11-10');
    expect(await expectTxid(remove(id, undone.id))).not.toBeNull();
    expect(await row(undone.id)).toBeUndefined();
    expect(await tombstone(undone.id)).toBeDefined();
    expect(await expectTxid(send(id, undone))).toBeNull();
    expect(await row(undone.id)).toBeUndefined();

    const removed = await use(id, '2026-11-12', { note: 'Spare blade' });
    await expectTxid(remove(id, removed.id));
    expect(await tombstone(removed.id)).toMatchObject({ removed: { trackerId: id } });
    const restored = { ...removed, id: uuidv7(), restores: removed.id };
    await expectTxid(send(id, restored), 201);
    expect(await row(restored.id)).toMatchObject({
      kind: 'use',
      completed_on: '2026-11-12',
      due_on: null,
      outside_window: false,
      note: 'Spare blade',
    });
    expect(await targets(id)).toEqual([...before, '2026-11-12 use for null']);
  });

  it('leaves the targets of a scheduled tracker as they are, and is no duplicate', async () => {
    const id = await tracker(RELATIVE);
    await log(id, '2026-11-01', { initial: true });
    // A use at dawn, before the day's Bounce, leaves the Bounce first on that day.
    await use(id, '2026-11-08', { completedAt: '2026-11-08T05:00:00.000Z' });
    await log(id, '2026-11-08');
    const before = await targets(id);
    expect(before).toEqual([
      '2026-11-01 complete for null',
      '2026-11-08 use for null',
      '2026-11-08 complete for 2026-11-08',
    ]);
    const later = await use(id, '2026-11-12');
    await use(id, '2026-11-15');
    await log(id, '2026-11-15');
    expect(await targets(id)).toEqual([
      ...before,
      '2026-11-12 use for null',
      '2026-11-15 use for null',
      '2026-11-15 complete for 2026-11-15',
    ]);
    await expectTxid(remove(id, later.id));
    expect((await targets(id)).at(-1)).toBe('2026-11-15 complete for 2026-11-15');
  });

  it('pauses its due reminders, and rings a one-off until a Bounce, not a use', async () => {
    const id = await tracker(USAGE);
    await log(id, addDays(today(), -3), { initial: true, timeKnown: false });
    const due = await reminder(id, {
      kind: 'due',
      daysBefore: 1,
      time: '09:00',
      repeatDaily: false,
    });
    expect(await fireAt(due)).toBeNull();
    const localAt = `${addDays(today(), 2)}T17:00`;
    const once = await reminder(id, { kind: 'once', localAt, timeZone: BERLIN, setOn: today() });
    const rings = ringAt(addDays(today(), 2), '17:00');
    expect(await fireAt(once)).toBe(rings);
    await use(id, today(), { timeKnown: false });
    expect(await fireAt(once)).toBe(rings);
    expect(await fireAt(due)).toBeNull();
    await log(id, today(), { timeKnown: false });
    expect(await fireAt(once)).toBeNull();
    expect(await fireAt(due)).toBeNull();
    // Given a schedule of days, the due reminder rings for its due date.
    await expectTxid(patchTracker(id, RELATIVE));
    expect(await fireAt(due)).toBe(ringAt(addDays(today(), 6), '09:00'));
  });

  it('syncs the kind of each entry', async () => {
    expect(server.shapes.completions!.columns).toContain('kind');
    const id = await tracker(USAGE);
    const entry = await use(id, '2026-11-02');
    const { columns, table, where } = server.shapes.completions!;
    const [synced] = await sql.unsafe(
      `SELECT ${columns.join(', ')} FROM ${table} WHERE ${where} AND id=$2`,
      [ada.id, entry.id],
    );
    expect(synced).toMatchObject({ kind: 'use', due_on: null });
  });
});
