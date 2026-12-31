import postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import { startTestServer, testPostgres } from './server';

describe.skipIf(!testPostgres)('the test server', () => {
  it('drops its database while a connection to it is still open', async () => {
    const server = await startTestServer('stop');
    const [{ name }] = await server.sql<[{ name: string }]>`SELECT current_database() AS name`;
    const url = new URL(testPostgres!);
    url.pathname = name;
    const late = postgres(url.href, { max: 1 });
    const control = postgres(testPostgres!, { max: 1 });
    try {
      await late`SELECT 1`;
      await server.stop();
      expect(await control`SELECT 1 FROM pg_database WHERE datname = ${name}`).toHaveLength(0);
    } finally {
      await late.end();
      await control.end();
    }
  }, 60_000);
});
