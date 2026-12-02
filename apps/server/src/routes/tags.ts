import { createTagSchema, idSchema, type TxidResponse, updateTagSchema } from '@bounce/shared';
import { zValidator } from '@hono/zod-validator';
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { db } from '../db/client';
import { tags } from '../db/schema';
import { type HomeEnv, requireHome } from '../lib/requireHome';
import { currentTxid } from '../lib/txid';

const idParam = zValidator('param', z.object({ id: idSchema }));

const tagIn = (homeId: string, id: string) => and(eq(tags.homeId, homeId), eq(tags.id, id));

export const tagRoutes = new Hono<HomeEnv>()
  .use(requireHome)
  /** Answers a null txid when the home has the id already: the same create, sent again. */
  .post('/', zValidator('json', createTagSchema), async (c) => {
    const values = { ...c.req.valid('json'), homeId: c.get('homeId') };
    const txid = await db.transaction(async (tx) => {
      const created = await tx
        .insert(tags)
        .values(values)
        .onConflictDoNothing({ target: [tags.homeId, tags.id] })
        .returning({ id: tags.id });
      return created.length > 0 ? currentTxid(tx) : null;
    });
    return c.json({ txid } satisfies TxidResponse, txid === null ? 200 : 201);
  })
  .patch('/:id', idParam, zValidator('json', updateTagSchema), async (c) => {
    const changes = c.req.valid('json');
    const txid = await db.transaction(async (tx) => {
      const updated = await tx
        .update(tags)
        .set(changes)
        .where(tagIn(c.get('homeId'), c.req.valid('param').id))
        .returning({ id: tags.id });
      return updated.length > 0 ? currentTxid(tx) : null;
    });
    if (txid === null) return c.json({ error: 'Tag not found' }, 404);
    return c.json({ txid } satisfies TxidResponse);
  })
  /** Takes the tag off its trackers with it. Answers a null txid when it is gone already. */
  .delete('/:id', idParam, async (c) => {
    const txid = await db.transaction(async (tx) => {
      const deleted = await tx
        .delete(tags)
        .where(tagIn(c.get('homeId'), c.req.valid('param').id))
        .returning({ id: tags.id });
      return deleted.length > 0 ? currentTxid(tx) : null;
    });
    return c.json({ txid } satisfies TxidResponse);
  });
