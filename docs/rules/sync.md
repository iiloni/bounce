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
- A change is dropped only over an answer that is the server's own and gives a reason
  (`isRefusal` in `lib/api.ts`). Anything else keeps it, first in the queue (`docs/sync.md`, "Whose
  answer it is"). Such an answer reads as "Blocked" only if the server is there right after it.
- What needs a discarded change goes with it, and the user is told before. A new way for one row to need
  another, or a new refusal in a route, needs its rule in `planDiscard` (`lib/blockedWrites.ts`), a test
  there and its place in the table of `docs/sync.md`, "Blocked changes".
- While an account is marked as signing out (`lib/signOutMark.ts`) nothing is queued for it, and a
  sign-out that was cut short is finished, never dropped. So finishing one deletes only what its user
  agreed to lose. Keep both, or neither (`docs/sync.md`, "Accounts"). While the changes are counted again
  (`isHeld`, but not `isLeaving`) nobody has agreed yet, so nothing may finish or delete then.
- A sign-in goes ahead of a stuck sign-out after 20 seconds. So take an account's lock only through
  `withAccountStorage`, and ask `stillMarked` right before each step that deletes something of an account.
- Every place that signs out passes the number its user agreed to lose to `signOutAccount`, and asks
  again if that returns another. `null` is for a user who was told that any may be lost.
- Every transaction on the outbox's IndexedDB, a read too, is committed as it is made (`commitNow` in
  `lib/localStore.ts`), or a page that closes just after a change could lose it, in another tab too. So
  none may write what depends on its own read. Tabs share the record of a taken write: once it is
  stored, change it only through `revise`, which reads and writes apart, under a Web Lock. No change
  the user makes may wait for that lock.
- Take a change that is done out of the outbox only through `finished` (`lib/finishedWrites.ts`), and ask
  its `clear()` before changing a stored one. On a device whose storage fails, an older one could
  otherwise stay behind alone, and the next page would send it over the newer one.
- The outbox gives up on errors whose message names a 4xx. Retried errors keep their fixed
  messages (`classifyWriteError`).
- `onServerBack` (`lib/compatibility.ts`) ends the outbox's wait. Call it only for a return: the check
  works after it had not, or a table that had itself failed gets through, and for each of the two every
  30 seconds at most. Anything more would have a change that cannot get through sent in a loop. Send
  the outbox's changes, and nothing else, with `sendChange`. A return must not lead to `tryAgainSoon`
  or to `offline: false`: listen with `onConnection` (`lib/localStore.ts`) for those.
  `e2e/sync-return.spec.ts` checks it.
- After a failure a table asks without `live` until something has told of the return
  (`canTellOfReturn`), or the server would hold the request that could. It gets through like that once in
  30 seconds, or a table whose live requests alone fail would be asked without end. Never take a request
  that is held for a return.
- Every request of a change goes through `sendUnlessHeld` (`lib/collections.ts`), which keeps it while
  its account is signing out. So whatever wakes the outbox needs no check of its own. Keep it waiting
  there: an error would count as a failed try, and split or undo the write.

## Shapes and storage

- An offset is never saved ahead of its rows, or Electric does not send them again. Every collection
  syncs eagerly and fetches through `shapeLogs.fetchFor`, which `shapeOptions` does.
- A page goes on from the device's rows and asks only for what has changed since. Electric's collection
  would take a snapshot of every shape with a subquery on each start, as it does not save which filter
  values let a row in (its "tags"), so `Stream.watch` (`lib/shapeLog.ts`) tells it that none are needed.
  Only rows that move out need them, as when a user leaves a home: `fetchFor` looks for that and has the
  collection take a snapshot. So does an update to a row that the device does not have, and a client that
  goes back to the log's start without a 409, which its collection is not told. `fetchFor` knows that by
  the `cache-buster` that `@electric-sql/client` adds only after a 409. An upgrade of Electric,
  `@electric-sql/client` or `@tanstack/electric-db-collection` must pass `lib/shapeLog.test.ts` and
  `e2e/start-from-saved.spec.ts`.
- Electric names the rows of a shape by its key columns, so `home_id` is synced with every
  collection but `homes`; devices drop it.
- An edit that changes nothing must still write its row and answer that `txid`, or a device that sent
  it twice does not keep it (`docs/sync.md`, "Taken"). Electric must stream it: in a shape whose filter
  has a subquery it streams every `UPDATE`, in any other only one that changes a synced column, such
  as `updated_at`. After an Electric upgrade or a change to a filter, run `e2e/sync-taken.spec.ts` and
  `e2e/sync-lost-answer.spec.ts`.
- A create that finds its row answers `alreadyApplied` (`lib/txid.ts`), which names the row's `xmin`,
  and a device waits for that to stream. So never write a synced row in a savepoint (a nested
  `tx.transaction`), which has a number of its own that does not stream. Add a new create to
  `replays.integration.test.ts`.
- Write synced tables in `db.transaction`, single statements too. Postgres 16 and later can leave
  Electric waiting up to 20 seconds for a commit on a quiet server, until the release after 17.12
  and 18.7. `db/walNudge.ts` checks 250 ms after a transaction whether Postgres is behind, and
  wakes it with an empty commit if so. A role that may not see that goes by whether anything was
  written. A bare `db.update` is not covered.
- Electric deadlocks with a write if it has to set `REPLICA IDENTITY FULL` when a table's first shape
  opens, so `db/replicaIdentity.ts` sets it with the migrations, before every server start. It reads
  the tables from `SHAPES`, those in a `where`'s subquery included, so a new shape needs no entry
  elsewhere. A dev server that only reloaded has not run it: use `./scripts/dev.sh migrate`.
- `patches/` carries fixes to the SQLite persistence. A collection reset by a `schemaVersion` bump
  must also forget where it was in its shape. A tab that closes or reloads halfway through a save
  must leave the other tabs a whole database (`e2e/shared-database.spec.ts`).
- `lib/localStore.ts` makes one `SQLiteConnection` per page on Android. A second one's consistency
  check would close the first's databases.
- Browsers give OPFS, Web Locks and service workers only to HTTPS and localhost. On a stack's
  other addresses rows stay in memory and the app does not open offline.
