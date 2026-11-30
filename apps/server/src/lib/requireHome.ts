import { createMiddleware } from 'hono/factory';
import type { AppEnv } from '../context';
import { db } from '../db/client';
import { homeOf } from './homes';

export type HomeEnv = { Variables: AppEnv['Variables'] & { homeId: string } };

/** Lets a signed-in user's request through with the home it may read and write. */
export const requireHome = createMiddleware<HomeEnv>(async (c, next) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);
  const homeId = await homeOf(db, user.id);
  if (!homeId) return c.json({ error: 'Home not found' }, 404);
  c.set('homeId', homeId);
  await next();
});
