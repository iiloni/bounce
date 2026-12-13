import { releaseChannelSchema } from '@bounce/shared';
import { z } from 'zod';
import { isProxyRange } from './lib/clientIp';

const list = (value: string) =>
  value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.url(),
  ELECTRIC_URL: z.url(),
  ELECTRIC_SECRET: z.string().optional(),
  BETTER_AUTH_SECRET: z.string().min(32),
  /** The server's public URL. */
  BETTER_AUTH_URL: z.url({ protocol: /^https?$/ }),
  /** Extra origins allowed to call the API, e.g. the Vite dev server. Comma separated. */
  TRUSTED_ORIGINS: z.string().default('').transform(list),
  /**
   * Whether anyone who reaches the server may make an account. The first account, the
   * admin's, can always be made; while `closed`, every one after it needs an admin's invite.
   */
  REGISTRATION: z.enum(['open', 'closed']).default('closed'),
  /**
   * Addresses or CIDR ranges of the reverse proxies in front of the server. Only a
   * connection from one of them has its X-Forwarded-For believed. Comma separated.
   */
  TRUSTED_PROXIES: z
    .string()
    .default('')
    .transform(list)
    .refine((entries) => entries.every(isProxyRange), 'Use IP addresses or CIDR ranges'),
  /** Better Auth rate limiting (on in production). Disable only for automated tests. */
  AUTH_RATE_LIMIT: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
  /**
   * Who push services may contact about this server's notifications: a `mailto:` or
   * `https:` address. Defaults to the server's own URL when it is served over HTTPS.
   */
  BOUNCE_PUSH_CONTACT: z
    .string()
    // A push service refuses every message signed with a contact it cannot read.
    .refine(
      (value) =>
        /^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ||
        (value.startsWith('https://') && URL.canParse(value)),
      'Use a mailto: address or an https: URL',
    )
    .optional()
    // Compose passes an unset variable as an empty one.
    .or(z.literal('').transform(() => undefined)),
  /** Directory containing the built web app. Served when set. */
  WEB_DIST_DIR: z.string().optional(),
  /** The release this image was built from, which backups and /api/updates report. Unset in development. */
  BOUNCE_VERSION: z.string().optional(),
  BOUNCE_CHANNEL: releaseChannelSchema.default('dev'),
  /** Where server backups and their schedule live (docs/backups.md). */
  BOUNCE_BACKUPS_DIR: z.string().default('/data/backups'),
  /** Whether startup backs up the database before migrations or a new release touch it. */
  BOUNCE_UPDATE_BACKUPS: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
  BOUNCE_UPDATE_BACKUPS_KEPT: z.coerce.number().int().min(1).default(10),
});

export const env = envSchema.parse(process.env);

/** Origins used by the Capacitor Android WebView. */
export const NATIVE_APP_ORIGINS = ['https://localhost', 'capacitor://localhost'];
