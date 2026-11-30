import type { Health } from '@bounce/shared';
import { Hono } from 'hono';

export function createApp() {
  const app = new Hono();

  const api = app.basePath('/api').get('/health', (c) => c.json({ ok: true } satisfies Health));

  return api;
}

export type AppType = ReturnType<typeof createApp>;
