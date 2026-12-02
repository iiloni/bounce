import { createCategorySchema, type TxidResponse, updateCategorySchema } from '@bounce/shared';
import { zValidator } from '@hono/zod-validator';
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { db } from '../db/client';
import { categories, trackers } from '../db/schema';
import { type HomeEnv, requireHome } from '../lib/requireHome';
import { currentTxid } from '../lib/txid';

const idParam = zValidator('param', z.object({ id: z.uuid() }));

const categoryIn = (homeId: string, id: string) =>
  and(eq(categories.homeId, homeId), eq(categories.id, id));

export const categoryRoutes = new Hono<HomeEnv>()
  .use(requireHome)
  /** Answers a null txid when the home has the id already: the same create, sent again. */
  .post('/', zValidator('json', createCategorySchema), async (c) => {
    const values = { ...c.req.valid('json'), homeId: c.get('homeId') };
    const txid = await db.transaction(async (tx) => {
      const created = await tx
        .insert(categories)
        .values(values)
        .onConflictDoNothing({ target: [categories.homeId, categories.id] })
        .returning({ id: categories.id });
      return created.length > 0 ? currentTxid(tx) : null;
    });
    return c.json({ txid } satisfies TxidResponse, txid === null ? 200 : 201);
  })
  /** Writes only the fields sent, so edits to different fields never undo each other. */
  .patch('/:id', idParam, zValidator('json', updateCategorySchema), async (c) => {
    const changes = c.req.valid('json');
    const txid = await db.transaction(async (tx) => {
      const updated = await tx
        .update(categories)
        .set(changes)
        .where(categoryIn(c.get('homeId'), c.req.valid('param').id))
        .returning({ id: categories.id });
      return updated.length > 0 ? currentTxid(tx) : null;
    });
    if (txid === null) return c.json({ error: 'Category not found' }, 404);
    return c.json({ txid } satisfies TxidResponse);
  })
  /**
   * Leaves its trackers without a category, deleted ones too. Answers a null txid when the
   * category is gone already: the same delete, sent again.
   */
  .delete('/:id', idParam, async (c) => {
    const homeId = c.get('homeId');
    const { id } = c.req.valid('param');
    const txid = await db.transaction(async (tx) => {
      // From here on no tracker can come to name it (`existingCategory`).
      const [category] = await tx
        .select({ id: categories.id })
        .from(categories)
        .where(categoryIn(homeId, id))
        .for('update');
      if (!category) return null;
      const theirs = and(eq(trackers.homeId, homeId), eq(trackers.categoryId, id));
      await tx
        .select({ id: trackers.id })
        .from(trackers)
        .where(theirs)
        .orderBy(trackers.id)
        .for('no key update');
      await tx.update(trackers).set({ categoryId: null }).where(theirs);
      await tx.delete(categories).where(categoryIn(homeId, id));
      return currentTxid(tx);
    });
    return c.json({ txid } satisfies TxidResponse);
  });
