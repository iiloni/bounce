import { z } from 'zod';

/**
 * A push subscription as `PushSubscription.toJSON()` gives it: its keys are unpadded
 * base64url, an uncompressed P-256 point (65 bytes) and a 16 byte secret. Anything else
 * could never be encrypted to.
 */
export const pushSubscriptionSchema = z.object({
  endpoint: z.url().max(2048),
  keys: z.object({
    p256dh: z.string().regex(/^B[A-Za-z0-9_-]{86}$/),
    auth: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
  }),
});
export type PushSubscriptionInput = z.infer<typeof pushSubscriptionSchema>;

export const removePushSubscriptionSchema = pushSubscriptionSchema.pick({ endpoint: true });
export type RemovePushSubscription = z.infer<typeof removePushSubscriptionSchema>;

/** The server's VAPID public key, which a browser subscribes under. */
export const pushKeySchema = z.object({ publicKey: z.string().min(1) });
export type PushKey = z.infer<typeof pushKeySchema>;

/** How many of the user's browsers took the test notification. */
export const testPushResponseSchema = z.object({ sent: z.number().int().nonnegative() });
export type TestPushResponse = z.infer<typeof testPushResponseSchema>;

/**
 * What a notification carries to the service worker. `userId` says whose it is: one browser
 * rings for every account signed in on it.
 */
export const pushMessageSchema = z.object({
  type: z.enum(['reminder', 'test']),
  /** The tracker a reminder is about, which a tap opens; null for a test. */
  trackerId: z.uuid().nullable(),
  title: z.string(),
  body: z.string(),
  userId: z.string().optional(),
});
export type PushMessage = z.infer<typeof pushMessageSchema>;
