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
  type CompletionContext,
  type CompletionWrite,
  editCompletion,
  removeCompletion,
} from '../lib/completions';
import type { HomeEnv } from '../lib/requireHome';
import { currentTxid } from '../lib/txid';

const trackerParam = zValidator('param', z.object({ trackerId: idSchema }));
const params = zValidator('param', z.object({ trackerId: idSchema, id: idSchema }));

/** Runs a write in a transaction. Its txid is null when there was nothing left to write. */
async function run(
  c: Context<HomeEnv>,
  trackerId: string,
  write: (tx: Transaction, context: CompletionContext) => Promise<CompletionWrite>,
) {
  const context = {
    homeId: c.get('homeId'),
    userId: c.get('user')!.id,
    trackerId,
    now: new Date(),
  };
  return db.transaction(async (tx) => {
    const result = await write(tx, context);
    return result === 'written' ? { txid: await currentTxid(tx) } : { txid: null, result };
  });
}

/** A tracker's completions. Mounted under the tracker, which has checked the home. */
export const completionRoutes = new Hono<HomeEnv>()
  .post('/', trackerParam, zValidator('json', createCompletionSchema), async (c) => {
    const body = c.req.valid('json');
    const answer = await run(c, c.req.valid('param').trackerId, (tx, context) =>
      addCompletion(tx, context, body),
    );
    if (answer.result === 'missing') return c.json({ error: 'Tracker not found' }, 404);
    const { txid } = answer;
    return c.json({ txid } satisfies TxidResponse, txid === null ? 200 : 201);
  })
  .patch('/:id', params, zValidator('json', updateCompletionSchema), async (c) => {
    const body = c.req.valid('json');
    const { trackerId, id } = c.req.valid('param');
    const answer = await run(c, trackerId, (tx, context) => editCompletion(tx, context, id, body));
    if (answer.result === 'missing') return c.json({ error: 'Completion not found' }, 404);
    return c.json({ txid: answer.txid } satisfies TxidResponse);
  })
  .delete('/:id', params, async (c) => {
    const { trackerId, id } = c.req.valid('param');
    const { txid } = await run(c, trackerId, (tx, context) => removeCompletion(tx, context, id));
    return c.json({ txid } satisfies TxidResponse);
  });
