import { TIME_ZONE_HEADER } from '@bounce/shared';
import { eq } from 'drizzle-orm';
import { auth } from '../auth';
import { sql as connection, db } from './client';
import { user } from './schema';

/**
 * Idempotent development fixtures, chosen by `BOUNCE_SEED_PROFILE`. `basic` creates the admin
 * account; `demo` adds a regular user, whose home is in another time zone so that the two are
 * easy to tell apart.
 */
const profile = process.env.BOUNCE_SEED_PROFILE ?? 'none';

const ACCOUNTS = {
  admin: {
    body: { name: 'Admin', email: 'admin@example.com', password: 'adminadmin' },
    timeZone: 'Europe/Berlin',
  },
  user: {
    body: { name: 'Demo User', email: 'user@example.com', password: 'userpassword' },
    timeZone: 'America/New_York',
  },
};

async function ensureAccount({ body, timeZone }: (typeof ACCOUNTS)[keyof typeof ACCOUNTS]) {
  const [existing] = await db.select().from(user).where(eq(user.email, body.email));
  if (existing) return;
  await auth.api.signUpEmail({ body, headers: new Headers({ [TIME_ZONE_HEADER]: timeZone }) });
  console.log(`Seeded account ${body.email} / ${body.password}`);
}

if (profile === 'basic' || profile === 'demo') {
  await ensureAccount(ACCOUNTS.admin);
  if (profile === 'demo') await ensureAccount(ACCOUNTS.user);
} else if (profile !== 'none') {
  throw new Error(`Unknown BOUNCE_SEED_PROFILE "${profile}". Use none, basic or demo.`);
}

await connection.end();
