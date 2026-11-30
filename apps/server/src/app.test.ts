import { healthSchema } from '@bounce/shared';
import { describe, expect, it } from 'vitest';
import { createApp } from './app';

const app = createApp();

describe('api', () => {
  it('reports health', async () => {
    const res = await app.request('/api/health');
    expect(res.status).toBe(200);
    expect(healthSchema.parse(await res.json())).toEqual({ ok: true });
  });

  it('answers 404 for a route it does not have', async () => {
    expect((await app.request('/api/nothing')).status).toBe(404);
  });
});
