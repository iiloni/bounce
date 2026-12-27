import { once } from 'node:events';
import { type AddressInfo, createServer } from 'node:net';
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

it('fails only the query when a new connection is cut off at once', async () => {
  // Lets each connection in, and drops it with the first query on it.
  const server = createServer((socket) => {
    socket.on('error', () => {});
    socket.once('data', () => {
      const signedIn = [0x52, 0, 0, 0, 8, 0, 0, 0, 0];
      const ready = [0x5a, 0, 0, 0, 5, 0x49];
      socket.write(Buffer.from([...signedIn, ...ready]));
      socket.once('data', () => {
        socket.destroy();
        server.close();
      });
    });
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  vi.resetModules();
  vi.stubEnv('DATABASE_URL', `postgres://bounce:bounce@127.0.0.1:${port}/bounce`);
  // An error that nobody catches ends the process.
  const uncaught: unknown[] = [];
  const listener = (error: unknown) => void uncaught.push(error);
  process.on('unhandledRejection', listener);
  try {
    const { sql } = await import('./client');
    await expect(sql`SELECT 1`).rejects.toThrow(/CONNECTION_CLOSED|ECONNREFUSED/);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(uncaught).toEqual([]);
  } finally {
    process.off('unhandledRejection', listener);
  }
});
