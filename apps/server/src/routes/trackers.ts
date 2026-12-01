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
import { type HomeEnv, requireHome } from '../lib/requireHome';
import { existingCategory, trackerIn } from '../lib/trackers';
import { currentTxid } from '../lib/txid';
import { completionRoutes } from './completions';
import { trackerTagRoutes } from './trackerTags';

const idParam = zValidator('param', z.object({ id: idSchema }));

export const trackerRoutes = new Hono<HomeEnv>()
  .use(requireHome)
  /** Answers a null txid when the home has the id already: the same create, sent again. */
  .post('/', zValidator('json', createTrackerSchema), async (c) => {
    const homeId = c.get('homeId');
    const values = c.req.valid('json');
    const txid = await db.transaction(async (tx) => {
      const categoryId = await existingCategory(tx, homeId, values.categoryId);
      const created = await tx
        .insert(trackers)
        .values({ ...values, homeId, categoryId })
        .onConflictDoNothing({ target: [trackers.homeId, trackers.id] })
        .returning({ id: trackers.id });
      return created.length > 0 ? currentTxid(tx) : null;
    });
    return c.json({ txid } satisfies TxidResponse, txid === null ? 200 : 201);
  })
  /**
   * Writes only the fields sent, so edits to different fields never undo each other. Deleting
   * and restoring are such a field; a delete of a deleted tracker keeps the time it has.
   */
  .patch('/:id', idParam, zValidator('json', updateTrackerSchema), async (c) => {
    const homeId = c.get('homeId');
    const { deleted, ...changes } = c.req.valid('json');
    const txid = await db.transaction(async (tx) => {
      if (changes.categoryId !== undefined) {
        changes.categoryId = await existingCategory(tx, homeId, changes.categoryId);
      }
      const updated = await tx
        .update(trackers)
        .set({
          ...changes,
          ...(deleted === undefined
            ? {}
            : { deletedAt: deleted ? sql`coalesce(${trackers.deletedAt}, now())` : null }),
        })
        .where(trackerIn(homeId, c.req.valid('param').id))
        .returning({ id: trackers.id });
      return updated.length > 0 ? currentTxid(tx) : null;
    });
    if (txid === null) return c.json({ error: 'Tracker not found' }, 404);
    return c.json({ txid } satisfies TxidResponse);
  })
  /**
   * Removes a deleted tracker for good, with its completions and tags. Answers a null txid when
   * it is gone already, and when it is not deleted: another device has restored it.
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
