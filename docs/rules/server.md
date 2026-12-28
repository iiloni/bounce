---
paths:
  - "apps/server/**"
---

# The server

- A route gets a home only from `requireHome` (`lib/requireHome.ts`), which reads it from the
  signed-in user's membership. Requests never carry a home id; do not add one to a schema.
- Every 4xx to a write has an `error` in its JSON body. A device takes one without it for a proxy's,
  and keeps the change. A new write route goes into `writeRefusals.integration.test.ts`.
- Completions change only through `lib/completions.ts`, which holds the tracker's row
  (`lockTracker`) for the whole write. A write that takes more locks takes the tree lock for
  structural writes, then tags by id, trackers by id, then the rest, or it deadlocks.
- Open connections to Postgres with `connect` in `src/db/connect.ts`, never with `postgres()`: one that
  is cut off could otherwise stop the server, or answer a query with nothing, over which a device drops
  a change. A query cannot send or read an array: pass a list as text,
  `${JSON.stringify(list)}::text::jsonb`. `sql.reserve()` never answers. A test that hands its own client
  to the server's code opens it the same way.
- A new write route, and any other route whose empty lookup refuses something, goes into
  `lostQueries.integration.test.ts`, which resets all connections before each of its queries.
- The server stops within 8 seconds, as Docker kills it after 10. Work that runs outside a request is
  started and stopped in `index.ts` (`stop`). It may be cut off at any moment all the same, so the next
  start has to find what is left of it.
- Signup hooks run inside Better Auth's transaction (`currentTransaction` in `auth.ts`). A write
  that uses `db` there is not rolled back with the account.
- Development stacks run with `REGISTRATION: open`, because seeding and the E2E tests make
  accounts. Production is `closed`, which `production-smoke` covers.
- The production server sends a content security policy (`lib/securityHeaders.ts`) that
  Vite's dev server does not. A script, frame or request to another origin works in
  development and is blocked in production until the policy allows it. Its WebAssembly and
  data URL allowances are for the device database.
- `./scripts/dev.sh generate` makes the migration for an edit to `src/db/schema.ts`. Commit the
  generated SQL, snapshot and journal. Only one agent changes the schema at a time (Drizzle
  migrations are numbered; see `WORKTREES.md`).

## Backups

Read `docs/backups.md` before changing them.

- While a backup restores, every `/api` route but `/api/health` and `/api/compatibility` answers 503
  with `Retry-After`. Clients ask the second before each request, and must hear the 503 from the
  request. Server work that writes on its own, as the reminder scheduler does, must pause meanwhile.
- A backup holds every table but `session`. A new table needs no change there, but one that holds
  a credential belongs in `CREDENTIAL_TABLES` (`backups/postgres.ts`), and server state kept in
  memory must be dropped after a restore, as `forgetVapidKeys` drops the push keys.
- Backups made by earlier versions must still restore: read a new manifest field as optional.
- A restore changes nothing live before its one transaction, and makes its safety copy only once the
  backup has proved good. Add a new way to fail to `operations.integration.test.ts`.
- Connect with `connect` (`backups/postgres.ts`), which gives up on a locked table, and end with
  `close`: a plain `end()` can wait forever once Postgres is gone. The server's start waits for a
  backup. A connection that was cut off starts anew without its settings, so apply them again
  (`applySettings`) before using one that was idle for a while.

## Tests

- Integration tests that need Postgres read `BOUNCE_TEST_POSTGRES`, which is set only inside a
  stack. Name these files `*.integration.test.ts`. CI runs just those server tests in Docker
  on the first Android shard for server and full plans. The local `./scripts/dev.sh check`
  still runs all tests against the stack.

Maps of the code: `docs/code/accounts.md`, `reminders.md` and `engine.md`.
