import { type TxidResponse, updateHomeSchema } from '@bounce/shared';
import { zValidator } from '@hono/zod-validator';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { db } from '../db/client';
import { homes } from '../db/schema';
import { type HomeEnv, requireHome } from '../lib/requireHome';
import { currentTxid } from '../lib/txid';

export const homeRoutes = new Hono<HomeEnv>()
  .use(requireHome)
  .patch('/', zValidator('json', updateHomeSchema), async (c) => {
    const changes = c.req.valid('json');
    const txid = await db.transaction(async (tx) => {
      const updated = await tx
        .update(homes)
        .set(changes)
        .where(eq(homes.id, c.get('homeId')))
        .returning({ id: homes.id });
      return updated.length > 0 ? currentTxid(tx) : null;
    });
    if (txid === null) return c.json({ error: 'Home not found' }, 404);
    return c.json({ txid } satisfies TxidResponse);
  });
