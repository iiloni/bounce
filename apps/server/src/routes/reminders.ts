import {
  createReminderSchema,
  fitsKind,
  idSchema,
  notificationSnoozeSchema,
  onceRangAt,
  type ReminderAlarms,
  type ReminderRingCheck,
  type TxidResponse,
  updateReminderSchema,
} from '@bounce/shared';
import { zValidator } from '@hono/zod-validator';
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { db, type Transaction } from '../db/client';
import { homes, reminders } from '../db/schema';
import {
  checkRing,
  type ReminderRow,
  reminderAlarms,
  reminderContext,
  reminderIn,
  ringOf,
} from '../lib/reminders';
import { type HomeEnv, requireHome } from '../lib/requireHome';
import { lockTracker } from '../lib/trackers';
import { alreadyApplied, currentTxid } from '../lib/txid';

const idParam = zValidator('param', z.object({ id: idSchema }));

/** An instant in milliseconds since the epoch, as the Android app keeps its alarms. */
const ringQuery = zValidator(
  'query',
  z.object({
    at: z
      .string()
      .regex(/^\d{1,15}$/)
      .transform(Number),
  }),
);

/** What a new reminder has besides what it was made with. */
const UNSET = {
  daysBefore: null,
  time: null,
  repeatDaily: null,
  localAt: null,
  timeZone: null,
  setOn: null,
  setAt: null,
  snoozedUntil: null,
  snoozedFor: null,
  firedAt: null,
  fireAt: null,
} satisfies Partial<ReminderRow>;

/** One of the user's own reminders in the home. Another's answers as if it did not exist. */
const ownReminder = (homeId: string, userId: string, id: string) =>
  and(reminderIn(homeId, id), eq(reminders.userId, userId));

/**
 * Finds one of the user's reminders and holds its tracker, the home, then the reminder: the order
 * the scheduler and every other write to a tracker keep. Null when either is gone.
 */
async function lockReminder(tx: Transaction, homeId: string, userId: string, id: string) {
  const [found] = await tx
    .select({ trackerId: reminders.trackerId })
    .from(reminders)
    .where(ownReminder(homeId, userId, id));
  if (!found || !(await lockTracker(tx, homeId, found.trackerId))) return null;
  const context = await reminderContext(tx, homeId, found.trackerId);
  const [row] = await tx
    .select()
    .from(reminders)
    .where(ownReminder(homeId, userId, id))
    .for('update');
  return row ? { row, context } : null;
}

/**
 * The signed-in user's reminders (ADR 0007). Each write holds the tracker and works out when the
 * reminder rings in the same transaction. `requireHome` also turns away a request without a user.
 */
export const reminderRoutes = new Hono<HomeEnv>()
  .use(requireHome)
  /**
   * The Android app's alarms, every one of the user's reminders on a tracker that is not
   * deleted. Its hourly refresh asks, so that what was set or done on another device reaches a
   * phone whose app stays closed.
   */
  .get('/alarms', async (c) => {
    const homeId = c.get('homeId');
    const alarms = await reminderAlarms(db, homeId, c.get('user')!.id, new Date());
    const [home] = await db
      .select({ timeZone: homes.timeZone })
      .from(homes)
      .where(eq(homes.id, homeId));
    if (!home) return c.json({ error: 'Home not found' }, 404);
    return c.json({ alarms, timeZone: home.timeZone } satisfies ReminderAlarms);
  })
  /**
   * Asked by the Android app as an alarm goes off, for a few seconds: whether that ring still
   * stands. A reminder that is gone answers that it does not, rather than 404, which the phone
   * reads as a server it cannot ask and rings anyway.
   */
  .get('/:id/ring', idParam, ringQuery, async (c) => {
    const { id } = c.req.valid('param');
    const { at } = c.req.valid('query');
    const answer = await checkRing(
      db,
      c.get('homeId'),
      c.get('user')!.id,
      id,
      new Date(at),
      new Date(),
    );
    return c.json(answer satisfies ReminderRingCheck);
  })
  /**
   * Answers `alreadyApplied` when the user has it already: the same create, sent again. Under a
   * tracker that is gone for good it answers 404. One made under a deleted tracker waits until it
   * is restored.
   */
  .post('/', zValidator('json', createReminderSchema), async (c) => {
    const homeId = c.get('homeId');
    const userId = c.get('user')!.id;
    const body = c.req.valid('json');
    const answer = await db.transaction(async (tx) => {
      if (!(await lockTracker(tx, homeId, body.trackerId))) return 'missing';
      const now = new Date();
      const values = { ...body, homeId, userId, setAt: body.kind === 'once' ? now : null };
      const row: ReminderRow = { ...UNSET, ...values, createdAt: now, updatedAt: now };
      const ring = ringOf(row, await reminderContext(tx, homeId, body.trackerId), now);
      const created = await tx
        .insert(reminders)
        .values({ ...values, fireAt: ring?.at ?? null })
        .onConflictDoNothing({ target: [reminders.homeId, reminders.id] })
        .returning({ id: reminders.id });
      return created.length > 0
        ? { txid: await currentTxid(tx) }
        : alreadyApplied(tx, reminders, ownReminder(homeId, userId, body.id));
    });
    if (answer === 'missing') return c.json({ error: 'Tracker not found' }, 404);
    return c.json(answer satisfies TxidResponse, answer.txid === null ? 200 : 201);
  })
  /**
   * Writes only the fields sent, of the reminder's own kind. A new date and time for a one-off is
   * set anew: the server notes when it received it. A snooze of a `due` reminder names the due
   * date it is for.
   */
  .patch('/:id', idParam, zValidator('json', updateReminderSchema), async (c) => {
    const homeId = c.get('homeId');
    const userId = c.get('user')!.id;
    const { id } = c.req.valid('param');
    const changes = c.req.valid('json');
    const answer = await db.transaction(async (tx) => {
      const locked = await lockReminder(tx, homeId, userId, id);
      if (!locked) return 'missing';
      const { row, context } = locked;
      if (!fitsKind(row.kind, changes)) return 'unfit';
      const now = new Date();
      const { snoozedUntil, ...fields } = changes;
      const set: Partial<ReminderRow> = {
        ...fields,
        ...(snoozedUntil === undefined
          ? {}
          : { snoozedUntil: snoozedUntil === null ? null : new Date(snoozedUntil) }),
        ...(fields.localAt === undefined ? {} : { setAt: now }),
      };
      const ring = ringOf({ ...row, ...set }, context, now);
      // Also when nothing changes: `updated_at` moves, so the device sees its edit stream back.
      await tx
        .update(reminders)
        .set({ ...set, fireAt: ring?.at ?? null })
        .where(reminderIn(homeId, id));
      return currentTxid(tx);
    });
    if (answer === 'missing') return c.json({ error: 'Reminder not found' }, 404);
    if (answer === 'unfit') return c.json({ error: 'Not a field of this kind of reminder' }, 400);
    return c.json({ txid: answer } satisfies TxidResponse);
  })
  /**
   * A Snooze tapped on an Android notification, which the phone sends while the app may be
   * closed, and again until it gets an answer. It only moves the snooze later: a late or repeated
   * delivery never pulls one set since earlier, brings back one spent, or snoozes a one-off set
   * again after the ring it put off. Those answer a null txid. The web app's outbox sends a
   * notification's Snooze here too, as a rule after the phone, so a snooze that is there just as it
   * was sent answers `alreadyApplied`.
   */
  .post('/:id/snooze', idParam, zValidator('json', notificationSnoozeSchema), async (c) => {
    const homeId = c.get('homeId');
    const userId = c.get('user')!.id;
    const { id } = c.req.valid('param');
    const { until, snoozedFor, ringAt } = c.req.valid('json');
    const answer = await db.transaction(async (tx) => {
      const locked = await lockReminder(tx, homeId, userId, id);
      if (!locked) return 'missing';
      const { row, context } = locked;
      if (!fitsKind(row.kind, { snoozedUntil: until, snoozedFor })) return 'unfit';
      const now = new Date();
      const ends = new Date(until);
      if (row.snoozedUntil?.getTime() === ends.getTime() && row.snoozedFor === snoozedFor)
        return alreadyApplied(tx, reminders, reminderIn(homeId, id));
      if (
        ends <= now ||
        (row.snoozedUntil !== null && row.snoozedUntil >= ends) ||
        (row.firedAt !== null && row.firedAt >= ends) ||
        (row.kind === 'once' &&
          row.setAt !== null &&
          row.localAt !== null &&
          row.timeZone !== null &&
          !onceRangAt(
            { setAt: row.setAt, localAt: row.localAt, timeZone: row.timeZone },
            new Date(ringAt),
          ))
      ) {
        return { txid: null };
      }
      const set = { snoozedUntil: ends, snoozedFor };
      const ring = ringOf({ ...row, ...set }, context, now);
      await tx
        .update(reminders)
        .set({ ...set, fireAt: ring?.at ?? null })
        .where(reminderIn(homeId, id));
      return { txid: await currentTxid(tx) };
    });
    if (answer === 'missing') return c.json({ error: 'Reminder not found' }, 404);
    if (answer === 'unfit') return c.json({ error: 'Not a snooze of this kind of reminder' }, 400);
    return c.json(answer satisfies TxidResponse);
  })
  /** Answers a null txid when it is gone already: the same delete, sent again. */
  .delete('/:id', idParam, async (c) => {
    const homeId = c.get('homeId');
    const userId = c.get('user')!.id;
    const { id } = c.req.valid('param');
    const txid = await db.transaction(async (tx) => {
      if (!(await lockReminder(tx, homeId, userId, id))) return null;
      await tx.delete(reminders).where(reminderIn(homeId, id));
      return currentTxid(tx);
    });
    return c.json({ txid } satisfies TxidResponse);
  });
