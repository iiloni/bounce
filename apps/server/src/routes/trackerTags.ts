import { addTrackerTagSchema, idSchema, type TxidResponse } from '@bounce/shared';
import { zValidator } from '@hono/zod-validator';
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { db } from '../db/client';
import { tags, trackers, trackerTags } from '../db/schema';
import type { HomeEnv } from '../lib/requireHome';
import { trackerIn } from '../lib/trackers';
import { currentTxid } from '../lib/txid';

const trackerParam = zValidator('param', z.object({ trackerId: idSchema }));
const params = zValidator('param', z.object({ trackerId: idSchema, tagId: idSchema }));

/** A tracker's tags. Mounted under the tracker, which has checked the home. */
export const trackerTagRoutes = new Hono<HomeEnv>()
  /** Answers a null txid when the tracker has the tag already, and 404 without either. */
  .post('/', trackerParam, zValidator('json', addTrackerTagSchema), async (c) => {
    const homeId = c.get('homeId');
    const { trackerId } = c.req.valid('param');
    const { tagId } = c.req.valid('json');
    const answer = await db.transaction(async (tx) => {
      // Held, so neither goes before the row that names them is there.
      const [tag] = await tx
        .select({ id: tags.id })
        .from(tags)
        .where(and(eq(tags.homeId, homeId), eq(tags.id, tagId)))
        .for('key share');
      const [tracker] = await tx
        .select({ id: trackers.id })
        .from(trackers)
        .where(trackerIn(homeId, trackerId))
        .for('key share');
      if (!tracker) return 'Tracker not found';
      if (!tag) return 'Tag not found';
      const added = await tx
        .insert(trackerTags)
        .values({ homeId, trackerId, tagId })
        .onConflictDoNothing()
        .returning({ tagId: trackerTags.tagId });
      return { txid: added.length > 0 ? await currentTxid(tx) : null };
    });
    if (typeof answer === 'string') return c.json({ error: answer }, 404);
    return c.json(answer satisfies TxidResponse, answer.txid === null ? 200 : 201);
  })
  /** Answers a null txid when the tracker does not have the tag, or is gone itself. */
  .delete('/:tagId', params, async (c) => {
    const { trackerId, tagId } = c.req.valid('param');
    const txid = await db.transaction(async (tx) => {
      const removed = await tx
        .delete(trackerTags)
        .where(
          and(
            eq(trackerTags.homeId, c.get('homeId')),
            eq(trackerTags.trackerId, trackerId),
            eq(trackerTags.tagId, tagId),
          ),
        )
        .returning({ tagId: trackerTags.tagId });
      return removed.length > 0 ? currentTxid(tx) : null;
    });
    return c.json({ txid } satisfies TxidResponse);
  });
