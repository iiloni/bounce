import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    env: {
      BOUNCE_TEST_POSTGRES:
        process.env.BOUNCE_DB_TESTS === '1' ? (process.env.DATABASE_URL ?? '') : '',
      // The stack's Electric, which follows that database.
      BOUNCE_TEST_ELECTRIC:
        process.env.BOUNCE_DB_TESTS === '1' ? (process.env.ELECTRIC_URL ?? '') : '',
      DATABASE_URL: 'postgres://bounce:bounce@localhost:5432/bounce_test',
      ELECTRIC_URL: 'http://localhost:3001',
      BETTER_AUTH_SECRET: 'test-secret-test-secret-test-secret',
      BETTER_AUTH_URL: 'http://localhost:3000',
    },
  },
});
