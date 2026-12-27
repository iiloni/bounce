import { addDays, type CalendarDate, dateInZone, instantInZone } from '@bounce/shared';
import { uuidv7 } from 'uuidv7';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Browser, browser } from '../testing/push';
import {
  expectTxid,
  newCompletion,
  newTracker,
  startTestServer,
  type TestAccount,
  type TestServer,
  testPostgres,
} from '../testing/server';

const SECOND = 1000;
const HOUR = 3_600_000;

// Run inside the worktree stack. Each suite migrates and drops its own empty database.
describe.skipIf(!testPostgres)(
  'the reminder scheduler against Postgres',
  { timeout: 60_000 },
  () => {
    let server: TestServer;
    let sql: TestServer['sql'];
    let scheduler: typeof import('./scheduler');
    let ada: TestAccount;
    let bob: TestAccount;
    let phone: Browser;
    let laptop: Browser;

    const today = () => dateInZone(new Date(), 'UTC');
    const instant = (date: CalendarDate, time: string) => instantInZone(date, time, 'UTC');
    /** Tomorrow at ten, UTC: the home's zone. */
    const tomorrow = () => instant(addDays(today(), 1), '10:00');
    const later = (from: Date, ms: number) => new Date(from.getTime() + ms);

    async function tracker(as = ada, name = 'Bed sheets') {
      const body = newTracker({ name });
      await expectTxid(server.request('trackers', { body, as }), 201);
      return body.id;
    }
    /** A one-off on a tracker of its own, ringing at an instant. */
    async function once(at: Date, as = ada, name?: string) {
      const trackerId = await tracker(as, name);
      const body = {
        id: uuidv7(),
        trackerId,
        kind: 'once',
        localAt: at.toISOString().slice(0, 16),
        timeZone: 'UTC',
        setOn: today(),
      };
      await expectTxid(server.request('reminders', { body, as }), 201);
      return { trackerId, id: body.id };
    }
    const row = async (id: string, as = ada) =>
      (await sql`SELECT * FROM reminders WHERE home_id=${as.homeId} AND id=${id}`)[0]!;
    const time = (value: unknown) =>
      value === null ? null : new Date(value as string).toISOString();

    /** Push services that take every message, after running `onSend`. */
    function pushServices(onSend?: () => Promise<void>) {
      const fetch = vi.fn(async (_url: string, _init: RequestInit) => {
        await onSend?.();
        return new Response(null, { status: 201 });
      });
      vi.stubGlobal('fetch', fetch);
      return fetch;
    }
    /** What a browser was sent, read as it would read it. */
    const received = (fetch: ReturnType<typeof pushServices>, by: Browser) =>
      fetch.mock.calls
        .filter(([url]) => url === by.endpoint)
        .map(([, init]) => by.read(Buffer.from(init.body as Uint8Array)));

    beforeAll(async () => {
      server = await startTestServer('scheduler');
      ({ sql } = server);
      scheduler = await import('./scheduler');
      ada = await server.account('UTC');
      bob = await server.account('UTC');
      phone = browser();
      laptop = browser();
      for (const [as, by] of [
        [ada, phone],
        [bob, laptop],
      ] as const) {
        const body = { endpoint: by.endpoint, keys: by.keys };
        expect((await server.request('push/subscriptions', { body, as })).status).toBe(200);
      }
    }, 60_000);
    // Every test has the database's reminders to itself.
    beforeEach(() => sql`DELETE FROM reminders`);
    afterEach(() => vi.unstubAllGlobals());
    afterAll(() => server?.stop());

    it('rings a reminder once, moved on before it is sent, to its user only', async () => {
      const at = tomorrow();
      const { trackerId, id } = await once(at);
      let whenSent: Record<string, unknown> | undefined;
      const fetch = pushServices(async () => {
        whenSent = await row(id);
      });
      const now = later(at, 5 * SECOND);
      await scheduler.fireDueReminders(now);
      expect(received(fetch, phone)).toEqual([
        { type: 'reminder', trackerId, title: 'Bed sheets', body: 'Reminder', userId: ada.id },
      ]);
      expect(received(fetch, laptop)).toEqual([]);
      // Committed before it went out: a crash then would lose the ring, not repeat it.
      expect(time(whenSent!.fired_at)).toBe(now.toISOString());
      expect(whenSent!.fire_at).toBeNull();
      await scheduler.fireDueReminders(later(now, 5 * SECOND));
      await scheduler.fireDueReminders(later(now, HOUR));
      expect(fetch).toHaveBeenCalledTimes(1);
    });

    it('does not wait on one push service to send the next ring', async () => {
      const at = tomorrow();
      await once(at, ada, 'First');
      await once(later(at, SECOND), ada, 'Second');
      const events: string[] = [];
      let asked = 0;
      pushServices(async () => {
        const call = ++asked;
        events.push(`asked ${call}`);
        if (call === 1) await new Promise((resolve) => setTimeout(resolve, 500));
        events.push(`answered ${call}`);
      });
      await scheduler.fireDueReminders(later(at, 5 * SECOND));
      expect(events).toEqual(['asked 1', 'asked 2', 'answered 2', 'answered 1']);
    });

    it('sends a ring up to a day late, and drops a later one', async () => {
      const at = tomorrow();
      const late = await once(at, ada, 'Late');
      const tooLate = await once(later(at, -2 * HOUR), ada, 'Too late');
      const fetch = pushServices();
      const now = later(at, 23 * HOUR);
      await scheduler.fireDueReminders(now);
      expect(received(fetch, phone).map(({ title }) => title)).toEqual(['Late']);
      expect(await row(late.id)).toMatchObject({ fire_at: null });
      expect(time((await row(late.id)).fired_at)).toBe(now.toISOString());
      // Moved on all the same, without saying it rang.
      expect(await row(tooLate.id)).toMatchObject({ fire_at: null, fired_at: null });
    });

    it('repeats a due reminder every day, and spends a snooze', async () => {
      const trackerId = await tracker();
      const done = newCompletion(addDays(today(), -3));
      await expectTxid(
        server.request(`trackers/${trackerId}/completions`, { body: done, as: ada }),
        201,
      );
      const dueOn = addDays(today(), 11);
      const id = uuidv7();
      await expectTxid(
        server.request('reminders', {
          body: { id, trackerId, kind: 'due', daysBefore: 0, time: '09:00', repeatDaily: true },
          as: ada,
        }),
        201,
      );
      const snoozedUntil = instant(addDays(today(), 2), '12:00');
      await expectTxid(
        server.request(`reminders/${id}`, {
          method: 'PATCH',
          body: { snoozedUntil: snoozedUntil.toISOString(), snoozedFor: dueOn },
          as: ada,
        }),
      );
      expect(time((await row(id)).fire_at)).toBe(snoozedUntil.toISOString());
      const fetch = pushServices();

      await scheduler.fireDueReminders(later(snoozedUntil, SECOND));
      expect(await row(id)).toMatchObject({ snoozed_until: null, snoozed_for: null });
      expect(time((await row(id)).fire_at)).toBe(instant(dueOn, '09:00').toISOString());
      for (const day of [0, 1]) {
        await scheduler.fireDueReminders(later(instant(addDays(dueOn, day), '09:00'), SECOND));
      }
      expect(received(fetch, phone).map(({ body }) => body)).toEqual([
        'Due in 9 days',
        'Due today',
        'Overdue since yesterday',
      ]);
      expect(time((await row(id)).fire_at)).toBe(instant(addDays(dueOn, 2), '09:00').toISOString());
    });

    it('takes the tracker’s lock first, and checks again before moving on', async () => {
      const at = tomorrow();
      const { trackerId, id } = await once(at);
      const fetch = pushServices();
      let pass!: Promise<void>;
      let settled = false;
      await sql.begin(async (tx) => {
        await tx`SELECT id FROM trackers WHERE home_id=${ada.homeId} AND id=${trackerId}
        FOR NO KEY UPDATE`;
        pass = scheduler.fireDueReminders(later(at, SECOND)).then(() => {
          settled = true;
        });
        await new Promise((resolve) => setTimeout(resolve, 300));
        expect(settled).toBe(false);
        // A write that holds the tracker cancels the reminder meanwhile.
        await tx`UPDATE reminders SET fire_at=NULL WHERE home_id=${ada.homeId} AND id=${id}`;
      });
      await pass;
      expect(fetch).not.toHaveBeenCalled();
      expect(await row(id)).toMatchObject({ fire_at: null, fired_at: null });
    });

    it('rings only what still stands, and puts the rest back where it belongs', async () => {
      const at = tomorrow();
      const { id } = await once(at);
      // Not a time it rings at, whatever the column says.
      const wrong = later(at, -HOUR);
      await sql`UPDATE reminders SET fire_at=${wrong.toISOString()}
      WHERE home_id=${ada.homeId} AND id=${id}`;
      const fetch = pushServices();
      await scheduler.fireDueReminders(later(wrong, SECOND));
      expect(fetch).not.toHaveBeenCalled();
      expect(time((await row(id)).fire_at)).toBe(at.toISOString());
    });

    it('does not ring for a deleted tracker', async () => {
      const at = tomorrow();
      const { trackerId, id } = await once(at);
      await expectTxid(
        server.request(`trackers/${trackerId}`, {
          method: 'PATCH',
          body: { deleted: true },
          as: ada,
        }),
      );
      const fetch = pushServices();
      await scheduler.fireDueReminders(later(at, SECOND));
      expect(fetch).not.toHaveBeenCalled();
      expect(await row(id)).toMatchObject({ fire_at: null, fired_at: null });
    });

    describe('a pause', () => {
      it('rings nothing until it is over', async () => {
        const at = tomorrow();
        await once(at);
        const fetch = pushServices();
        const resume = await scheduler.pauseReminders();
        const another = await scheduler.pauseReminders();
        await scheduler.checkReminders(later(at, SECOND));
        resume();
        resume();
        await scheduler.checkReminders(later(at, SECOND));
        expect(fetch).not.toHaveBeenCalled();
        another();
        await scheduler.checkReminders(later(at, SECOND));
        expect(fetch).toHaveBeenCalledTimes(1);
      });

      it('waits for a pass under way, which stops at the next reminder', async () => {
        const at = tomorrow();
        const first = await once(at, ada, 'First');
        await once(later(at, 60 * SECOND), ada, 'Second');
        const fetch = pushServices();
        const events: string[] = [];
        let resume!: () => void;
        await sql.begin(async (tx) => {
          await tx`SELECT id FROM trackers WHERE home_id=${ada.homeId} AND id=${first.trackerId}
          FOR NO KEY UPDATE`;
          void scheduler.checkReminders(later(at, 2 * HOUR)).then(() => events.push('pass'));
          await new Promise((resolve) => setTimeout(resolve, 200));
          void scheduler.pauseReminders().then((resumeIt) => {
            events.push('paused');
            resume = resumeIt;
          });
          await new Promise((resolve) => setTimeout(resolve, 200));
          expect(events).toEqual([]);
        });
        await vi.waitFor(() => expect(events).toEqual(['pass', 'paused']));
        expect(received(fetch, phone).map(({ title }) => title)).toEqual(['First']);
        resume();
        await scheduler.checkReminders(later(at, 2 * HOUR));
        expect(received(fetch, phone).map(({ title }) => title)).toEqual(['First', 'Second']);
      });
    });

    describe('a stop of the server', () => {
      /** Late by a minute or two, as the scheduler reads the real clock here. */
      const makeDue = async (id: string, minutes: number) => {
        const at = new Date(Math.floor(Date.now() / 60_000 - minutes) * 60_000).toISOString();
        await sql`UPDATE reminders SET local_at=${at.slice(0, 16)}, fire_at=${at} WHERE id=${id}`;
      };

      it('sends what it has moved on already, and leaves the rest to the next start', async () => {
        const first = await once(tomorrow(), ada, 'First');
        const second = await once(tomorrow(), ada, 'Second');
        await makeDue(first.id, 2);
        await makeDue(second.id, 1);
        let arrive = () => {};
        const fetch = pushServices(() => new Promise((resolve) => (arrive = resolve)));
        const titles = () => received(fetch, phone).map(({ title }) => title);

        // Holds the pass at the second one, once the first is on its way.
        let schedule!: ReturnType<typeof scheduler.startReminderSchedule>;
        let stopping!: ReturnType<typeof schedule.stop>;
        const stopped = vi.fn();
        const holding = new Promise<void>((held, fail) => {
          sql
            .begin(async (tx) => {
              await tx`SELECT id FROM trackers WHERE id=${first.trackerId} FOR NO KEY UPDATE`;
              schedule = scheduler.startReminderSchedule();
              await new Promise((resolve) => setTimeout(resolve, 200));
              stopping = schedule.stop();
              void stopping.then(stopped);
            })
            .then(() => held(), fail);
        });
        await holding;
        await vi.waitFor(() => expect(titles()).toEqual(['First']));
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect(stopped).not.toHaveBeenCalled();
        arrive();
        const startAgain = await stopping;
        expect(titles()).toEqual(['First']);
        expect((await row(first.id)).fire_at).toBeNull();
        expect((await row(second.id)).fire_at).not.toBeNull();

        startAgain();
        const next = scheduler.startReminderSchedule();
        await vi.waitFor(() => expect(titles()).toEqual(['First', 'Second']));
        arrive();
        (await next.stop())();
        expect(titles()).toEqual(['First', 'Second']);
      });

      it('has the next start schedule what a restore that was cut off left silent', async () => {
        const at = tomorrow();
        const ahead = await once(at, ada, 'Ahead');
        const waiting = await once(at, bob, 'Waiting');
        const rung = await once(at, ada, 'Rung');
        await makeDue(rung.id, 5);
        await sql`UPDATE reminders SET fired_at=now() WHERE id=${rung.id}`;
        // How a restore brings them in, before it works them out.
        await sql`UPDATE reminders SET fire_at=NULL WHERE home_id=${ada.homeId}`;
        const before = await row(waiting.id, bob);
        const fetch = pushServices();
        const schedule = scheduler.startReminderSchedule();
        await vi.waitFor(async () =>
          expect(time((await row(ahead.id)).fire_at)).toBe(at.toISOString()),
        );
        (await schedule.stop())();
        expect((await row(rung.id)).fire_at).toBeNull();
        expect(await row(waiting.id, bob)).toEqual(before);
        expect(fetch).not.toHaveBeenCalled();
      });
    });
  },
);
