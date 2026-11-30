import { asc, eq } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import type { Db, Transaction } from '../db/client';
import { homeMembers, homes } from '../db/schema';

/** Every account starts with a home of its own, made in the account's transaction (ADR 0002). */
export async function createHome(tx: Transaction, userId: string, timeZone: string) {
  const id = uuidv7();
  await tx.insert(homes).values({ id, timeZone });
  await tx.insert(homeMembers).values({ homeId: id, userId });
}

/**
 * The home a user belongs to. This is the only place a `homeId` comes from: routes get it from
 * `requireHome`, and never from a request. An account has one; the oldest is taken so that a
 * second could not change the answer.
 */
export async function homeOf(queryable: Db | Transaction, userId: string) {
  const [membership] = await queryable
    .select({ homeId: homeMembers.homeId })
    .from(homeMembers)
    .where(eq(homeMembers.userId, userId))
    .orderBy(asc(homeMembers.createdAt), asc(homeMembers.homeId))
    .limit(1);
  return membership?.homeId ?? null;
}
