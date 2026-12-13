import type { PushMessage, PushSubscriptionInput } from '@bounce/shared';
import { and, desc, eq, notInArray } from 'drizzle-orm';
import { db } from '../db/client';
import { pushKeys, pushSubscriptions } from '../db/schema';
import { env } from '../env';
import { generateVapidKeys, sendPush, type VapidKeys } from './webPush';

const KEY_ID = 'vapid';
/**
 * How many browsers one user is notified on. Every reminder is a request to each of them,
 * so without a limit a user could have the server make any number of requests per ring.
 */
export const MAX_SUBSCRIPTIONS = 20;
let cachedKeys: VapidKeys | null = null;

/** This server's push identity, made the first time it is asked for. */
export async function vapidKeys(): Promise<VapidKeys> {
  if (cachedKeys) return cachedKeys;
  // Two requests racing to make the first pair both read back whichever one landed.
  await db
    .insert(pushKeys)
    .values({ id: KEY_ID, ...generateVapidKeys() })
    .onConflictDoNothing();
  const [row] = await db.select().from(pushKeys).where(eq(pushKeys.id, KEY_ID));
  if (!row) throw new Error('Could not read the push keys');
  cachedKeys = { publicKey: row.publicKey, privateKey: row.privateKey };
  return cachedKeys;
}

/** A restore may bring back another server's key pair. */
export function forgetVapidKeys() {
  cachedKeys = null;
}

/**
 * Who a push service can write to about this server. Apple refuses tokens whose contact is
 * not a real-looking address, so an HTTP development server falls back to a mailbox.
 */
function contact() {
  if (env.BOUNCE_PUSH_CONTACT) return env.BOUNCE_PUSH_CONTACT;
  const url = new URL(env.BETTER_AUTH_URL);
  return url.protocol === 'https:' ? url.origin : 'mailto:bounce@example.com';
}

export async function saveSubscription(userId: string, subscription: PushSubscriptionInput) {
  const values = {
    endpoint: subscription.endpoint,
    userId,
    p256dh: subscription.keys.p256dh,
    auth: subscription.keys.auth,
  };
  // An endpoint is one browser, which rings for every account signed in on it. An account
  // that leaves takes its own row away; a browser that cannot say so drops the endpoint
  // instead.
  await db
    .insert(pushSubscriptions)
    .values(values)
    .onConflictDoUpdate({
      target: [pushSubscriptions.endpoint, pushSubscriptions.userId],
      set: { ...values, createdAt: new Date() },
    });
  // The newest are kept; the oldest is the browser least likely still in use.
  const kept = db
    .select({ endpoint: pushSubscriptions.endpoint })
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.userId, userId))
    .orderBy(desc(pushSubscriptions.createdAt), desc(pushSubscriptions.endpoint))
    .limit(MAX_SUBSCRIPTIONS);
  await db
    .delete(pushSubscriptions)
    .where(and(eq(pushSubscriptions.userId, userId), notInArray(pushSubscriptions.endpoint, kept)));
}

export async function removeSubscription(userId: string, endpoint: string) {
  await db
    .delete(pushSubscriptions)
    .where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, endpoint)));
}

/**
 * Sends a message to a user's browsers (or to one of them), dropping the subscriptions
 * their push service no longer knows. Returns how many took it.
 */
export async function notifyUser(userId: string, message: PushMessage, endpoint?: string) {
  const targets = await db
    .select()
    .from(pushSubscriptions)
    .where(
      and(
        eq(pushSubscriptions.userId, userId),
        endpoint ? eq(pushSubscriptions.endpoint, endpoint) : undefined,
      ),
    );
  if (targets.length === 0) return 0;
  const keys = await vapidKeys();
  // The browser may hold several accounts; the message says whose it is.
  const payload = Buffer.from(JSON.stringify({ ...message, userId } satisfies PushMessage));
  const results = await Promise.all(
    targets.map(async (target) => {
      try {
        const result = await sendPush(target, payload, keys, contact());
        if (result === 'gone') {
          // Only this user's row, and only as it was sent: each account on the browser learns
          // of it for itself, and a browser that saved new keys meanwhile keeps them.
          await db
            .delete(pushSubscriptions)
            .where(
              and(
                eq(pushSubscriptions.userId, target.userId),
                eq(pushSubscriptions.endpoint, target.endpoint),
                eq(pushSubscriptions.p256dh, target.p256dh),
                eq(pushSubscriptions.auth, target.auth),
              ),
            );
        }
        return result === 'sent';
      } catch (error) {
        console.error(
          `Could not send a notification through ${new URL(target.endpoint).host}`,
          error,
        );
        return false;
      }
    }),
  );
  return results.filter(Boolean).length;
}
