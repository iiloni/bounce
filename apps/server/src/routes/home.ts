import { type TxidResponse, updateHomeSchema } from '@bounce/shared';
import { zValidator } from '@hono/zod-validator';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { db } from '../db/client';
import { homes } from '../db/schema';
import { lockHomeTrackers, rescheduleHome } from '../lib/reminders';
import { type HomeEnv, requireHome } from '../lib/requireHome';
import { currentTxid } from '../lib/txid';

export const homeRoutes = new Hono<HomeEnv>()
  .use(requireHome)
  /**
   * A new zone rewrites no date, and moves every due reminder of the home to its time there, in the
   * same transaction (ADR 0007).
   */
  .patch('/', zValidator('json', updateHomeSchema), async (c) => {
    const homeId = c.get('homeId');
    const changes = c.req.valid('json');
    const now = new Date();
    const txid = await db.transaction(async (tx) => {
      // Trackers before the home: the order every write that takes several locks keeps.
      await lockHomeTrackers(tx, homeId);
      const updated = await tx
        .update(homes)
        .set(changes)
        .where(eq(homes.id, homeId))
        .returning({ id: homes.id });
      if (updated.length === 0) return null;
      await rescheduleHome(tx, homeId, now);
      return currentTxid(tx);
    });
    if (txid === null) return c.json({ error: 'Home not found' }, 404);
    return c.json({ txid } satisfies TxidResponse);
  });
