import { type TxidResponse, updateUserSettingsSchema } from '@bounce/shared';
import { zValidator } from '@hono/zod-validator';
import { Hono } from 'hono';
import type { AppEnv } from '../context';
import { db } from '../db/client';
import { userSettings } from '../db/schema';
import { requireUser } from '../lib/requireUser';
import { currentTxid } from '../lib/txid';

/** The signed-in user's own settings. Nobody else's can be named: the row is the session's. */
export const userSettingsRoutes = new Hono<AppEnv>()
  .use(requireUser)
  /**
   * Writes only the fields it was sent, so the last write wins per field, and makes the row on
   * the first, with the defaults for the rest. A field sent as it was still touches the row, so
   * the device's change streams back.
   */
  .patch('/', zValidator('json', updateUserSettingsSchema), async (c) => {
    const userId = c.get('user')!.id;
    const changes = c.req.valid('json');
    const txid = await db.transaction(async (tx) => {
      await tx
        .insert(userSettings)
        .values({ ...changes, userId })
        .onConflictDoUpdate({
          target: userSettings.userId,
          set: { ...changes, updatedAt: new Date() },
        });
      return currentTxid(tx);
    });
    return c.json({ txid } satisfies TxidResponse);
  });
