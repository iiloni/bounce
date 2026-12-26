import {
  createTrackerSchema,
  idSchema,
  type TxidResponse,
  updateTrackerSchema,
} from '@bounce/shared';
import { zValidator } from '@hono/zod-validator';
import { and, isNotNull, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { db } from '../db/client';
import { trackers } from '../db/schema';
import { rescheduleReminders } from '../lib/reminders';
import { type HomeEnv, requireHome } from '../lib/requireHome';
import { existingTag, trackerIn } from '../lib/trackers';
import { alreadyApplied, currentTxid } from '../lib/txid';
import { completionRoutes } from './completions';
import { trackerTagRoutes } from './trackerTags';

const idParam = zValidator('param', z.object({ id: idSchema }));

export const trackerRoutes = new Hono<HomeEnv>()
  .use(requireHome)
  /** Answers `alreadyApplied` when the home has the id already: the same create, sent again. */
  .post('/', zValidator('json', createTrackerSchema), async (c) => {
    const homeId = c.get('homeId');
    const values = c.req.valid('json');
    const answer = await db.transaction(async (tx) => {
      const primaryTagId = await existingTag(tx, homeId, values.primaryTagId);
      const created = await tx
        .insert(trackers)
        .values({ ...values, homeId, primaryTagId })
        .onConflictDoNothing({ target: [trackers.homeId, trackers.id] })
        .returning({ id: trackers.id });
      return created.length > 0
        ? { txid: await currentTxid(tx) }
        : alreadyApplied(tx, trackers, trackerIn(homeId, values.id));
    });
    return c.json(answer satisfies TxidResponse, answer.txid === null ? 200 : 201);
  })
  /**
   * Writes only the fields sent, so edits to different fields never undo each other. Deleting
   * and restoring are such a field; a delete of a deleted tracker keeps the time it has. A new
   * schedule, a delete and a restore work out its reminders again: a deleted tracker rings
   * nothing, and what passed while it was deleted does not ring when it is restored.
   */
  .patch('/:id', idParam, zValidator('json', updateTrackerSchema), async (c) => {
    const homeId = c.get('homeId');
    const { id } = c.req.valid('param');
    const { deleted, ...changes } = c.req.valid('json');
    const now = new Date();
    const txid = await db.transaction(async (tx) => {
      if (changes.primaryTagId !== undefined) {
        changes.primaryTagId = await existingTag(tx, homeId, changes.primaryTagId);
      }
      const updated = await tx
        .update(trackers)
        .set({
          ...changes,
          ...(deleted === undefined
            ? {}
            : { deletedAt: deleted ? sql`coalesce(${trackers.deletedAt}, now())` : null }),
        })
        .where(trackerIn(homeId, id))
        .returning({ id: trackers.id });
      if (updated.length === 0) return null;
      // The update holds the tracker's row, as `lockTracker` would.
      if (deleted !== undefined || changes.schedule !== undefined) {
        await rescheduleReminders(tx, homeId, id, now);
      }
      return currentTxid(tx);
    });
    if (txid === null) return c.json({ error: 'Tracker not found' }, 404);
    return c.json({ txid } satisfies TxidResponse);
  })
  /**
   * Removes a deleted tracker for good, with its completions, tags and reminders. Answers a null
   * txid when it is gone already, and when it is not deleted: another device has restored it.
   */
  .delete('/:id', idParam, async (c) => {
    const txid = await db.transaction(async (tx) => {
      const removed = await tx
        .delete(trackers)
        .where(
          and(trackerIn(c.get('homeId'), c.req.valid('param').id), isNotNull(trackers.deletedAt)),
        )
        .returning({ id: trackers.id });
      return removed.length > 0 ? currentTxid(tx) : null;
    });
    return c.json({ txid } satisfies TxidResponse);
  })
  .route('/:trackerId/completions', completionRoutes)
  .route('/:trackerId/tags', trackerTagRoutes);
