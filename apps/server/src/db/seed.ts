import {
  createCategorySchema,
  createCompletionSchema,
  createTagSchema,
  createTrackerSchema,
  dateInZone,
  instantInZone,
  positionsBetween,
  TIME_ZONE_HEADER,
} from '@bounce/shared';
import { eq } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { auth } from '../auth';
import { addCompletion } from '../lib/completions';
import { sql as connection, db } from './client';
import { DEMO_CATEGORIES, DEMO_TAGS, demoTrackers } from './demo';
import { categories, homeMembers, homes, tags, trackers, trackerTags, user } from './schema';

/**
 * Idempotent development fixtures, chosen by `BOUNCE_SEED_PROFILE`. `basic` creates the admin
 * account; `demo` adds a regular user, whose home is in another time zone so that the two are
 * easy to tell apart, and trackers to a home that has none.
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

/** Dated relative to now, so every phase is there on the day of seeding. */
async function ensureTrackers({ body }: (typeof ACCOUNTS)[keyof typeof ACCOUNTS]) {
  const now = new Date();
  await db.transaction(async (tx) => {
    const [home] = await tx
      .select({ id: homes.id, zone: homes.timeZone, userId: user.id })
      .from(user)
      .innerJoin(homeMembers, eq(homeMembers.userId, user.id))
      .innerJoin(homes, eq(homes.id, homeMembers.homeId))
      .where(eq(user.email, body.email));
    if (!home) return;
    const { id: homeId, zone, userId } = home;
    // Deleted ones too: a home someone has used is not seeded again, or its names would repeat.
    const used = await Promise.all(
      [trackers, categories, tags].map((table) => tx.$count(table, eq(table.homeId, homeId))),
    );
    if (used.some((count) => count > 0)) return;

    const positions = positionsBetween(null, null, DEMO_CATEGORIES.length);
    const categoryRows = DEMO_CATEGORIES.map((values, index) =>
      createCategorySchema.parse({ ...values, id: uuidv7(), position: positions[index] }),
    );
    await tx.insert(categories).values(categoryRows.map((row) => ({ ...row, homeId })));
    const tagRows = DEMO_TAGS.map((name) => createTagSchema.parse({ id: uuidv7(), name }));
    await tx.insert(tags).values(tagRows.map((row) => ({ ...row, homeId })));

    for (const demo of demoTrackers(dateInZone(now, zone), zone)) {
      const { category, tags: names, done, deleted, ...values } = demo;
      const categoryId = categoryRows.find(({ name }) => name === category)?.id ?? null;
      const tracker = createTrackerSchema.parse({ ...values, id: uuidv7(), categoryId });
      await tx.insert(trackers).values({ ...tracker, homeId, deletedAt: deleted ? now : null });
      for (const { id: tagId } of tagRows.filter(({ name }) => names.includes(name))) {
        await tx.insert(trackerTags).values({ homeId, trackerId: tracker.id, tagId });
      }
      const context = { homeId, userId, trackerId: tracker.id, now };
      for (const { completedOn, completedAt, initial, note } of done) {
        const instant = completedAt ?? instantInZone(completedOn, '12:00', zone);
        const completion = createCompletionSchema.parse({
          id: uuidv7(),
          completedAt: instant.toISOString(),
          timeKnown: completedAt !== null,
          completedOn,
          zone,
          initial,
          note,
        });
        await addCompletion(tx, context, completion);
      }
    }
    console.log(`Seeded trackers for ${body.email}`);
  });
}

if (profile === 'basic' || profile === 'demo') {
  await ensureAccount(ACCOUNTS.admin);
  if (profile === 'demo') {
    await ensureAccount(ACCOUNTS.user);
    await ensureTrackers(ACCOUNTS.admin);
    await ensureTrackers(ACCOUNTS.user);
  }
} else if (profile !== 'none') {
  throw new Error(`Unknown BOUNCE_SEED_PROFILE "${profile}". Use none, basic or demo.`);
}

await connection.end();
