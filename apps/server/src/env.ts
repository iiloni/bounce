import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.url(),
  /** The server's public URL, under the name Better Auth will read it by. */
  BETTER_AUTH_URL: z.url({ protocol: /^https?$/ }),
  /** Directory containing the built web app. Served when set. */
  WEB_DIST_DIR: z.string().optional(),
});

export const env = envSchema.parse(process.env);
