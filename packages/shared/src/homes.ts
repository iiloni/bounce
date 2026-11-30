import { z } from 'zod';
import { timestampSchema } from './sync';

/** Sign-up sends the device's time zone in this header; the account's home starts in it. */
export const TIME_ZONE_HEADER = 'X-Bounce-Time-Zone';

/** The zone of a home whose device did not say where it was. */
export const FALLBACK_TIME_ZONE = 'UTC';

function isTimeZone(value: string) {
  // JavaScript also takes UTC offsets, which do not follow daylight saving.
  if (!/^[A-Za-z]/.test(value)) return false;
  try {
    return Boolean(new Intl.DateTimeFormat('en', { timeZone: value }));
  } catch {
    return false;
  }
}

/** An IANA time zone this runtime can compute with, such as `Europe/Berlin`. */
export const timeZoneSchema = z.string().max(64).refine(isTimeZone, 'Not a known time zone');

/**
 * An account's home as its devices hold it (ADR 0002). The zone is any name the server took:
 * a device that does not know it must still be able to read and change the row.
 */
export const homeSchema = z.object({
  id: z.uuid(),
  timeZone: z.string().min(1),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});
export type Home = z.infer<typeof homeSchema>;

/** Only the fields that changed. The server knows which home is meant. */
export const updateHomeSchema = z.object({ timeZone: timeZoneSchema }).strict();
export type UpdateHome = z.infer<typeof updateHomeSchema>;

/** The device's zone, or null where it cannot name one. */
export function deviceTimeZone(): string | null {
  const parsed = timeZoneSchema.safeParse(Intl.DateTimeFormat().resolvedOptions().timeZone);
  return parsed.success ? parsed.data : null;
}
