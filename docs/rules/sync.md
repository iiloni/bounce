---
paths:
  - "apps/web/src/lib/**"
  - "apps/web/src/routes/**"
  - "apps/server/src/db/**"
  - "apps/server/src/lib/**"
  - "apps/server/src/routes/**"
  - "apps/server/drizzle/**"
  - "packages/shared/src/**"
  - "patches/**"
---

# Sync, the outbox and the device's database

**Read [docs/sync.md](../sync.md) before adding or changing a synced collection.** It has how rows
and edits travel, the steps to add or change a collection, the known limits and how to test.

## Reading and writing

- Read synced rows from their collection and change them through `write()`
  (`apps/web/src/lib/collections.ts`), from an operation in `lib/<name>.ts`. Every write is
  replay-safe, and the last one wins per field: there is no refusal log to port from Throw.
- A row read from a collection also has the collection's own `$` fields. Parse it with its schema
  before keeping or comparing it.
- Loading `lib/collections` opens the account's database and outbox. Import it only from
  components the router loads lazily: anything else would open them on the sign-in page, or before
  `finishSignOuts` has deleted what a signed-out account left.
- `lib/localData.ts` clears what the device keeps for an account. Anything new that a device
  keeps per account is named after the user id and deleted there.

## The outbox

- A write the server has taken leaves the outbox and is shown from `lib/takenWrites.ts` until its
  rows are saved on the device. It must never cover a newer row: the rule is in `docs/sync.md`.
- The outbox gives up on errors whose message names a 4xx. Retried errors keep their fixed
  messages (`classifyWriteError`).

## Shapes and storage

- Electric names the rows of a shape by its key columns, so `home_id` is synced with every
  collection but `homes`; devices drop it.
- An edit that changes nothing must still touch `updated_at`, or answer a null txid, or the device
  waits for a transaction that never streams.
- Write synced tables in `db.transaction`, single statements too. Postgres 16 and later can leave
  Electric waiting up to 20 seconds for a commit on a quiet server, until the release after 17.12
  and 18.7. `db/walNudge.ts` checks 250 ms after a transaction whether Postgres is behind, and
  wakes it with an empty commit if so. A role that may not see that goes by whether anything was
  written. A bare `db.update` is not covered.
- `patches/` carries a fix to the SQLite persistence: a collection reset by a `schemaVersion` bump
  must also forget where it was in its shape.
- `lib/localStore.ts` makes one `SQLiteConnection` per page on Android. A second one's consistency
  check would close the first's databases.
- Browsers give OPFS, Web Locks and service workers only to HTTPS and localhost. On a stack's
  other addresses rows stay in memory and the app does not open offline.
