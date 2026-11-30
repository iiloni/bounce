import { z } from 'zod';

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

/** What an account may read of its home (ADR 0002). Nothing else about it is shown. */
export const homeSchema = z.object({ timeZone: z.string() });
export type Home = z.infer<typeof homeSchema>;

/** The device's zone, or null where it cannot name one. */
export function deviceTimeZone(): string | null {
  const parsed = timeZoneSchema.safeParse(Intl.DateTimeFormat().resolvedOptions().timeZone);
  return parsed.success ? parsed.data : null;
}
