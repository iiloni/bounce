import {
  createCompletionSchema,
  idSchema,
  type TxidResponse,
  updateCompletionSchema,
} from '@bounce/shared';
import { zValidator } from '@hono/zod-validator';
import { type Context, Hono } from 'hono';
import { z } from 'zod';
import { db, type Transaction } from '../db/client';
import {
  addCompletion,
  alreadyAdded,
  alreadyRemoved,
  type CompletionContext,
  type CompletionWrite,
  editCompletion,
  removeCompletion,
} from '../lib/completions';
import type { HomeEnv } from '../lib/requireHome';
import { currentTxid } from '../lib/txid';

const trackerParam = zValidator('param', z.object({ trackerId: idSchema }));
const params = zValidator('param', z.object({ trackerId: idSchema, id: idSchema }));

/** Runs a write in a transaction, and `again` in the same one when there was nothing left to write. */
async function run(
  c: Context<HomeEnv>,
  trackerId: string,
  write: (tx: Transaction, context: CompletionContext) => Promise<CompletionWrite>,
  again?: (tx: Transaction, context: CompletionContext) => Promise<TxidResponse>,
): Promise<TxidResponse | null> {
  const context = {
    homeId: c.get('homeId'),
    userId: c.get('user')!.id,
    trackerId,
    now: new Date(),
  };
  return db.transaction(async (tx) => {
    const result = await write(tx, context);
    if (result === 'missing') return null;
    if (result === 'written') return { txid: await currentTxid(tx) };
    return again ? again(tx, context) : { txid: null };
  });
}

/** A tracker's completions. Mounted under the tracker, which has checked the home. */
export const completionRoutes = new Hono<HomeEnv>()
  .post('/', trackerParam, zValidator('json', createCompletionSchema), async (c) => {
    const body = c.req.valid('json');
    const answer = await run(
      c,
      c.req.valid('param').trackerId,
      (tx, context) => addCompletion(tx, context, body),
      (tx, context) => alreadyAdded(tx, context, body.id),
    );
    if (!answer) return c.json({ error: 'Tracker not found' }, 404);
    return c.json(answer, answer.txid === null ? 200 : 201);
  })
  .patch('/:id', params, zValidator('json', updateCompletionSchema), async (c) => {
    const body = c.req.valid('json');
    const { trackerId, id } = c.req.valid('param');
    const answer = await run(c, trackerId, (tx, context) => editCompletion(tx, context, id, body));
    if (!answer) return c.json({ error: 'Completion not found' }, 404);
    return c.json(answer);
  })
  .delete('/:id', params, async (c) => {
    const { trackerId, id } = c.req.valid('param');
    const answer = await run(
      c,
      trackerId,
      (tx, context) => removeCompletion(tx, context, id),
      (tx, context) => alreadyRemoved(tx, context, id),
    );
    return c.json(answer);
  });
