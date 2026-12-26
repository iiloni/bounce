import {
  createTagSchema,
  idSchema,
  type TxidResponse,
  tagSubtreeIds,
  tagWriteIssue,
  updateTagSchema,
} from '@bounce/shared';
import { zValidator } from '@hono/zod-validator';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { db, type Transaction } from '../db/client';
import { homes, tags, trackers } from '../db/schema';
import { type HomeEnv, requireHome } from '../lib/requireHome';
import { alreadyApplied, currentTxid } from '../lib/txid';

const idParam = zValidator('param', z.object({ id: idSchema }));
const tagIn = (homeId: string, id: string) => and(eq(tags.homeId, homeId), eq(tags.id, id));

/** Serialize tree changes even when the home has no tags to lock yet. */
async function lockTree(tx: Transaction, homeId: string) {
  await tx.select({ id: homes.id }).from(homes).where(eq(homes.id, homeId)).for('no key update');
  return tx.select().from(tags).where(eq(tags.homeId, homeId));
}

export const tagRoutes = new Hono<HomeEnv>()
  .use(requireHome)
  .onError((err, c) => {
    // Those of the tree. A body cut off on the way is no refusal of the change it had.
    if (err instanceof HTTPException && err.status === 409)
      return c.json({ error: err.message }, err.status);
    throw err;
  })
  /** Answers `alreadyApplied` when the home has the id already: the same create, sent again. */
  .post('/', zValidator('json', createTagSchema), async (c) => {
    const homeId = c.get('homeId');
    const values = c.req.valid('json');
    const answer = await db.transaction(async (tx) => {
      const rows = await lockTree(tx, homeId);
      if (rows.some((tag) => tag.id === values.id))
        return alreadyApplied(tx, tags, tagIn(homeId, values.id));
      const issue = tagWriteIssue(values, rows);
      if (issue) throw new HTTPException(409, { message: issue });
      await tx.insert(tags).values({ ...values, homeId });
      return { txid: await currentTxid(tx) };
    });
    return c.json(answer satisfies TxidResponse, answer.txid === null ? 200 : 201);
  })
  .patch('/:id', idParam, zValidator('json', updateTagSchema), async (c) => {
    const homeId = c.get('homeId');
    const { id } = c.req.valid('param');
    const changes = c.req.valid('json');
    const txid = await db.transaction(async (tx) => {
      const rows = await lockTree(tx, homeId);
      const current = rows.find((tag) => tag.id === id);
      if (!current) return null;
      if (changes.parentId !== undefined && changes.parentId !== current.parentId)
        changes.position ??= null;
      const issue = tagWriteIssue({ ...current, ...changes }, rows);
      if (issue) throw new HTTPException(409, { message: issue });
      await tx.update(tags).set(changes).where(tagIn(homeId, id));
      return currentTxid(tx);
    });
    if (txid === null) return c.json({ error: 'Tag not found' }, 404);
    return c.json({ txid } satisfies TxidResponse);
  })
  .delete('/:id', idParam, async (c) => {
    const homeId = c.get('homeId');
    const { id } = c.req.valid('param');
    const txid = await db.transaction(async (tx) => {
      const rows = await lockTree(tx, homeId);
      if (!rows.some((tag) => tag.id === id)) return null;
      // A single parameter also accommodates branches beyond Postgres's bind-parameter limit.
      const removed = sql`(SELECT jsonb_array_elements_text(${JSON.stringify([...tagSubtreeIds(rows, id)])}::jsonb)::uuid)`;
      const branch = and(eq(tags.homeId, homeId), inArray(tags.id, removed));
      // Block incoming assignments before collecting every tracker that needs clearing.
      await tx.select({ id: tags.id }).from(tags).where(branch).orderBy(tags.id).for('update');
      const affected = and(eq(trackers.homeId, homeId), inArray(trackers.primaryTagId, removed));
      await tx
        .select({ id: trackers.id })
        .from(trackers)
        .where(affected)
        .orderBy(trackers.id)
        .for('no key update');
      await tx.update(trackers).set({ primaryTagId: null }).where(affected);
      await tx.delete(tags).where(branch);
      return currentTxid(tx);
    });
    return c.json({ txid } satisfies TxidResponse);
  });
