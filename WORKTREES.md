# Parallel development with Git worktrees

Every checkout runs its own Docker Compose stack: the app container (API + Vite with hot
reload), Postgres and Electric, each with its own volumes. Project names and host ports are
generated per checkout, so several agents can work and run migrations without touching each
other's data. With `flock` installed, each worktree runs one `check`, `test`, `build`,
`production-smoke` or `e2e` at a time, and those runs take turns for a host test slot.
The slots are shared with the companion repos (Catch, Throw and Dial): every repo's runs
wait in one queue, in `$DEV_TURN_DIR` (by default `dev-turn-slots-<uid>` under
`$XDG_RUNTIME_DIR`, else `$TMPDIR` or `/tmp`). A queue lock admits waiters in the order they arrived, so a run is
never overtaken by one that started later, whichever repo it belongs to. A run waiting
for a slot lists the occupied slots, and exiting releases them. Without `flock`, these
commands run immediately in every checkout.

Hosts with at least 12 logical CPUs and 24 GiB of OS-reported RAM get one slot per
four CPUs, up to four. Smaller hosts and failed resource detection use one. Set
`DEV_TEST_SLOTS` to a positive integer to change the limit for every repo, or
`BOUNCE_TEST_SLOTS` to change it for Bounce's runs alone; `BOUNCE_TEST_SLOTS` wins over
`DEV_TEST_SLOTS`, which wins over detection. Each run counts the slots it may use, so keep
the value the same in every shell that shares the queue.

Before it queues for a slot, a run also waits until enough memory is free: 4 GB for `test`,
5 GB for `e2e`, 6 GB for the others, and more while swap is almost full or other runs have just started. It
says what it waits for and gives up after 30 minutes. `DEV_RUN_MEMORY_MB` overrides the amount, and
0 turns the wait off.

[`scripts/memory-limit.sh`](scripts/memory-limit.sh) holds the memory limits: one for each of the
stack's containers, where `check`, `test` and `build` run, and one each for the browsers of `e2e`
and for Capacitor and Gradle in `android`. A run that reaches its limit is ended and says so. A stack that was already up
gets its limits at the next `up`. On GitHub nothing waits for memory and nothing is limited.

Only the app is published to the host, on one port per worktree, from 16080 to 20000. Throw
uses 20080 to 24000 and Catch 24080 to 28000. Project names start with `bounce_`, and the
per-worktree lock, volumes and the download cache carry Bounce's name, so stacks of all three
apps run side by side on one machine; only the test slots above are shared. Postgres and Electric stay
on the stack's private network. The pnpm download cache (`bounce-pnpm-store`) is the only
volume shared between worktrees.
Each worktree also keeps its own pnpm metadata cache, so repeated `up` runs can reuse
lockfile supply-chain verification results.

## Start a checkout

```bash
./scripts/dev.sh up
```

The first run writes an ignored, owner-only `.env.worktree` with the Compose project name,
the host port, a generated `BETTER_AUTH_SECRET` (it signs sessions) and the seed profile. `up` then builds the
dev image, installs dependencies into Docker volumes, applies migrations, seeds the database
and waits until the app is healthy. It prints the URL; print it again with
`./scripts/dev.sh url`.

URLs use the machine's Tailscale MagicDNS name when Tailscale is running (for example
`http://devbox:17311`) and are also reachable on `http://localhost:<port>`. Stacks bind to all
interfaces; set `BOUNCE_DEV_BIND_ADDRESS=127.0.0.1` in `.env.worktree` and recreate the stack
to keep one local-only.

Over HTTP, development sync polls once a second after catching up, leaving the browser's six
connections to the server free for lazy pages, hot reload and writes. Production holds long polls
open, so serve it through an HTTP/2 proxy. Offline use needs a secure origin: use
`http://localhost:<port>` to try it ([sync guide](docs/sync.md#test-it)).

`up` also seeds the database. The `demo` profile (default) makes the two accounts in
[DEVELOPMENT.md](DEVELOPMENT.md#start-the-app) and gives trackers to each home that has none,
`basic` makes only the admin and `none` neither. Rerun seeding with `./scripts/dev.sh seed [demo|basic|none]`; it must stay idempotent and never overwrite existing data.

## Create a worktree

Agents must work in the checkout or worktree they are started in. They must not create
or switch to another worktree unless the user explicitly asks them to.

From any checkout:

```bash
./scripts/worktree.sh create feature/pulse-view
./scripts/worktree.sh create feature/pulse-view ../somewhere-else
```

The default location is a sibling directory: `bounce-feature-pulse-view` next to a primary
checkout named `bounce-main` (or `bounce`). The branch is created from `HEAD` when it does not
exist. Uncommitted changes in the source checkout are not carried over.

Port allocation holds a repository-wide lock and skips ports reserved by other worktrees or
already listening. `./scripts/worktree.sh list` shows every worktree and its URL.

For a worktree made with plain `git worktree add`, run `./scripts/worktree.sh init` inside
it (or just `./scripts/dev.sh up`, which initializes on first use).

## Everyday commands

Run these from inside the worktree; they always target that worktree's stack.

```bash
./scripts/dev.sh logs [app|postgres|electric]
./scripts/dev.sh check          # lint, typecheck, unit tests, build (in the container)
./scripts/dev.sh test           # unit tests only
./scripts/dev.sh e2e            # Playwright from the host against this stack
./scripts/dev.sh generate       # new migration from apps/server/src/db/schema.ts
./scripts/dev.sh migrate
./scripts/dev.sh psql
./scripts/dev.sh shell
./scripts/dev.sh install        # after pulling a lockfile change
./scripts/dev.sh down           # stop, keeping data
./scripts/dev.sh reset [-y]     # wipe this worktree's volumes and start fresh
```

`./scripts/dev.sh help` lists everything. Running `pnpm install` on the host as well is
fine (editors want it, and `e2e` needs Playwright on the host); container dependencies live
in their own volumes and never mix with the host's.

Local Playwright runs use four workers at the same CPU and memory thresholds and two
otherwise. Set `E2E_WORKERS` to a positive integer for a local default, or pass
`--workers=N` for one run. Four full slots can run up to sixteen workers in total.
`pnpm e2e` uses the same pool as `./scripts/dev.sh e2e`. Running `playwright test`
or the container's `pnpm check` directly bypasses it.
Each run recreates the app container and waits for it to be healthy, clearing Vite's HMR
module timestamps so test imports share the app's state. The database and Electric stay running.
Before the first test, `scripts/prepare-shapes.mjs` has Electric set up every table in the
server's `SHAPES`, and the `home_members` their filters read. The first shape on a table locks it,
and on a fresh stack that could deadlock with a test's write and fail either with a 500.

CI splits each of the two browser projects over two runners, each with its own stack and three
workers. The `api` project (tests that only call the server) runs on the first `android` runner
with one worker; `android` is Chromium with a phone viewport. To reproduce a failure, run that
shard the same way: `./scripts/dev.sh e2e --project=android --shard=1/2 --workers=3`.

## Shared settings

Optional settings shared by every worktree go in the
primary checkout's ignored `.env`. Each worktree's stack reads it first, then applies its own
generated values, so worktree settings always win.

`.env.worktree` is written once per checkout. A value added to `scripts/worktree.sh` later does not
reach worktrees that already exist.

## Remove a worktree

From another checkout:

```bash
./scripts/worktree.sh remove feature/pulse-view [-y] [--delete-branch]
```

Or from inside the worktree itself, as an agent's final command:

```bash
./scripts/worktree.sh self-remove [-y] [--delete-branch]
```

Removal refuses the primary checkout, the checkout running the command, and worktrees with
uncommitted changes, untracked files or unexpected ignored files. Dependencies, build output
and test reports are treated as disposable; pass `--strict` to
refuse those too. It then deletes that worktree's Compose volumes and the app image Compose
built for it (asking first unless `-y`), stops host processes left running for it, and
removes the checkout. Pulled images such as Postgres and Electric are shared and kept. The
branch is kept unless `--delete-branch` is given, which uses a non-forced `git branch -d`,
so unmerged work is never deleted.

Host processes are `cap run android` live-reload sessions (`./scripts/dev.sh android`) and their
children. Removal and `./scripts/dev.sh down` or `destroy` interrupt them as Ctrl+C would, then terminate and
finally kill what is left; removal stops if any are still running. Shells, editors and agents
working in the checkout are left alone, as is everything the command runs under. This needs
Linux's `/proc`.

To remove every non-main worktree, run this from the primary checkout while it is on `main`:

```bash
./scripts/worktree.sh remove-all [-y] [--delete-branch]
```

It uses the same safety checks and volume cleanup for each worktree. Without `-y`, it asks
before deleting each initialized worktree's volumes. `--delete-branch` also deletes each
merged branch with `git branch -d`; an unmerged branch is preserved.

## Parallel migrations

Worktrees isolate databases, not Git history. Drizzle numbers migrations sequentially and
records them in `apps/server/drizzle/meta/_journal.json`, so two branches that each generate
a migration will conflict when merged. Let one agent own schema changes at a time. If two
branches do both add migrations, merge the first, then in the second delete its generated
migration files and journal entry, rebase, and run `./scripts/dev.sh generate` again.
