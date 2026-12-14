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
const NONE = { scheduleType: 'none', schedule: {} } as const;
const today = () => dateInZone(new Date(), BERLIN);
const ringAt = (date: CalendarDate, time: string) =>
  instantInZone(date, time, BERLIN).toISOString();

// Trackers with no schedule, which are only logged (docs/spec.md, Schedules). Run inside the
// worktree stack. Each suite migrates and drops its own empty database.
describe.skipIf(!testPostgres)(
  'trackers with no schedule against Postgres',
  { timeout: 60_000 },
  () => {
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
    async function log(trackerId: string, day: CalendarDate) {
      const body = newCompletion(day, { timeKnown: false, zone: BERLIN });
      await expectTxid(request(`trackers/${trackerId}/completions`, { body, as: ada }), 201);
      return body;
    }
    const completions = `trackers/:id/completions`;
    const at = (trackerId: string, id: string) =>
      completions.replace(':id', trackerId).concat(`/${id}`);
    /** What a tracker's completions are for, by their date, in order. */
    const targets = async (trackerId: string) =>
      (
        await sql`SELECT completed_on, due_on, outside_window FROM completions
        WHERE home_id=${ada.homeId} AND tracker_id=${trackerId}
        ORDER BY completed_on, completed_at, id`
      ).map(
        ({ completed_on, due_on, outside_window }) =>
          `${completed_on} for ${due_on}${outside_window ? '!' : ''}`,
      );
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
      server = await startTestServer('unscheduled');
      ({ sql } = server);
      ada = await server.account(BERLIN);
    }, 60_000);
    afterAll(() => server?.stop());

    it('is created and stored with an empty schedule, and keeps its other settings', async () => {
      const id = await tracker({ ...NONE, priority: 'high', leadDays: 5, escalation: 'steep' });
      expect(await trackerRow(id)).toMatchObject({
        schedule_type: 'none',
        schedule: {},
        priority: 'high',
        lead_days: 5,
        escalation: 'steep',
      });
      for (const schedule of [{ every: 7, unit: 'day' }, null]) {
        const refused = await request('trackers', {
          body: newTracker({ scheduleType: 'none', schedule }),
          as: ada,
        });
        expect(refused.status).toBe(400);
      }
    });

    it('gives its completions no target through a log, an edit, a removal and its undo', async () => {
      const id = await tracker(NONE);
      const first = await log(id, '2026-11-01');
      const second = await log(id, '2026-11-20');
      await log(id, '2026-11-20');
      expect(await targets(id)).toEqual([
        '2026-11-01 for null',
        '2026-11-20 for null',
        '2026-11-20 for null',
      ]);
      const moved = '2026-11-25';
      await expectTxid(
        request(at(id, first.id), {
          method: 'PATCH',
          body: {
            completedAt: `${moved}T12:00:00.000Z`,
            timeKnown: false,
            completedOn: moved,
            zone: BERLIN,
          },
          as: ada,
        }),
      );
      await expectTxid(request(at(id, second.id), { method: 'DELETE', as: ada }));
      await expectTxid(
        request(completions.replace(':id', id), {
          body: { ...second, id: uuidv7(), restores: second.id },
          as: ada,
        }),
        201,
      );
      expect(await targets(id)).toEqual([
        '2026-11-20 for null',
        '2026-11-20 for null',
        '2026-11-25 for null',
      ]);
    });

    it('switches to and from a schedule, keeping the targets its history already has', async () => {
      const id = await tracker();
      await log(id, '2026-11-01');
      await log(id, '2026-11-10');
      await expectTxid(patchTracker(id, NONE));
      expect(await trackerRow(id)).toMatchObject({ schedule_type: 'none', schedule: {} });
      await log(id, '2026-11-20');
      expect(await targets(id)).toEqual([
        '2026-11-01 for null',
        '2026-11-10 for 2026-11-15',
        '2026-11-20 for null',
      ]);
      await expectTxid(
        patchTracker(id, { scheduleType: 'relative', schedule: { every: 7, unit: 'day' } }),
      );
      await log(id, '2026-11-26');
      expect((await targets(id)).at(-1)).toBe('2026-11-26 for 2026-11-27');
      // A schedule and its type are one field.
      expect((await patchTracker(id, { scheduleType: 'none' })).status).toBe(400);
      expect((await patchTracker(id, { schedule: {} })).status).toBe(400);
    });

    it('pauses its due reminders, and rings a one-off until it is done', async () => {
      const id = await tracker();
      await log(id, addDays(today(), -3));
      const due = await reminder(id, {
        kind: 'due',
        daysBefore: 1,
        time: '09:00',
        repeatDaily: false,
      });
      expect(await fireAt(due)).toBe(ringAt(addDays(today(), 10), '09:00'));
      await expectTxid(patchTracker(id, NONE));
      expect(await fireAt(due)).toBeNull();
      const localAt = `${addDays(today(), 2)}T17:00`;
      const once = await reminder(id, { kind: 'once', localAt, timeZone: BERLIN, setOn: today() });
      expect(await fireAt(once)).toBe(ringAt(addDays(today(), 2), '17:00'));
      await log(id, today());
      expect(await fireAt(once)).toBeNull();
      expect(await fireAt(due)).toBeNull();
      // Given a schedule again, the due reminder rings for its due date.
      await expectTxid(
        patchTracker(id, { scheduleType: 'relative', schedule: { every: 7, unit: 'day' } }),
      );
      expect(await fireAt(due)).toBe(ringAt(addDays(today(), 6), '09:00'));
    });
  },
);
