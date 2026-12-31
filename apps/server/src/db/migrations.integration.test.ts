import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import { connect } from './connect';
import { migrationsFolder } from './migrations';

// Set inside a worktree stack (docker-compose.dev.yml), where there is a Postgres to use.
const url = process.env.BOUNCE_TEST_POSTGRES;

describe.skipIf(!url)('migrations', { timeout: 30_000 }, () => {
  it('bring an empty database up to date, and change nothing when applied again', async () => {
    const admin = postgres(url ?? '');
    const name = `bounce_migrations_${crypto.randomUUID().replaceAll('-', '')}`;
    await admin`CREATE DATABASE ${admin(name)}`;
    try {
      const sql = connect(url ?? '', { database: name, onnotice: () => {} });
      try {
        await migrate(drizzle(sql), { migrationsFolder });
        const applied = () => sql`SELECT hash FROM drizzle.__drizzle_migrations ORDER BY id`;
        const first = await applied();
        await migrate(drizzle(sql), { migrationsFolder });
        expect(await applied()).toEqual(first);
      } finally {
        await sql.end();
      }
    } finally {
      await admin`DROP DATABASE ${admin(name)} WITH (FORCE)`;
      await admin.end();
    }
  });
});
