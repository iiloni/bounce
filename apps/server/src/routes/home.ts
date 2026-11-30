import { homeSchema } from '@bounce/shared';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { db } from '../db/client';
import { homes } from '../db/schema';
import { type HomeEnv, requireHome } from '../lib/requireHome';

export const homeRoutes = new Hono<HomeEnv>().use(requireHome).get('/', async (c) => {
  const [home] = await db
    .select({ timeZone: homes.timeZone })
    .from(homes)
    .where(eq(homes.id, c.get('homeId')));
  if (!home) return c.json({ error: 'Home not found' }, 404);
  c.header('Cache-Control', 'no-store');
  return c.json(homeSchema.parse(home));
});
