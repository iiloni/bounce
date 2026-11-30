import { Hono } from 'hono';
import { expect, it, vi } from 'vitest';
import { requestLogger } from './requestLogger';

it('logs the request and its status without its headers', async () => {
  const app = new Hono().use(requestLogger).get('/api/home', (c) => c.text('Denied', 401));
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    await app.request('/api/home?offset=-1', { headers: { Authorization: 'Bearer test-token' } });
    expect(log).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenNthCalledWith(1, '<-- GET /api/home?offset=-1');
    expect(String(log.mock.calls[1]?.[0])).toMatch(/^--> GET \/api\/home\?offset=-1 401 \d+ms$/);
    expect(log.mock.calls.join()).not.toContain('test-token');
  } finally {
    log.mockRestore();
  }
});
