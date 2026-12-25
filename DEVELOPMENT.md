# Developing Bounce

This guide is for people changing Bounce's code. It covers the development environment,
tests and how changes reach `main`. For the conventions the code
follows, read [AGENTS.md](AGENTS.md); for where each feature's code is,
[the code maps](docs/code/README.md).

## What you need

- Docker with Compose 2.24.4 or newer, which runs the app, Postgres and Electric.
- Node 24 and pnpm (`corepack enable`) on the host, for end-to-end tests and editor support.
- JDK 21 and the Android SDK, only for [the Android app](docs/android.md).

## Start the app

```bash
./scripts/dev.sh up
```

This builds and starts a stack for this checkout and prints its URL. Hot reload is on. The
stack seeds two accounts, each with its own home and trackers in every phase on that day:

| Account | Email | Password | Time zone |
| --- | --- | --- | --- |
| Admin | `admin@example.com` | `adminadmin` | Europe/Berlin |
| User | `user@example.com` | `userpassword` | America/New_York |

The sign-in form comes filled in for the admin. Development stacks run with `REGISTRATION=open`,
so anyone can also sign up. To try first setup, where the first account becomes the admin, empty
the stack and seed it again afterwards:

```bash
./scripts/dev.sh psql -c 'TRUNCATE "user", homes CASCADE'
./scripts/dev.sh seed
```

Each Git worktree gets its own stack with its own database and port, so several branches can
run side by side. See [WORKTREES.md](WORKTREES.md).

`./scripts/dev.sh help` lists every command, including `logs`, `psql`, `shell`, `seed` and
`reset`.

## Check your changes

```bash
./scripts/dev.sh check   # lint, typecheck, unit tests, build
pnpm format              # apply formatting and import sorting
```

`check` must pass before a change is finished. `./scripts/dev.sh production-smoke` builds the
production image and checks that it boots, migrates, serves the app, refuses uninvited accounts
and works offline in a browser, in a temporary Compose project it then removes. It uses the
Chromium that the end-to-end tests do, and Firefox as well with `E2E_FIREFOX=1`.

`./scripts/dev.sh test` runs the unit tests inside the stack, with the integration tests that need
Postgres.

### End-to-end tests

Playwright runs on the host against this checkout's stack. Set it up once:

```bash
pnpm install
pnpm exec playwright install chromium
```

Then run the specs your change affects:

```bash
./scripts/dev.sh e2e e2e/auth.spec.ts --workers=1
./scripts/dev.sh e2e e2e/auth.spec.ts --grep "signing in again" --workers=1
```

Specs run in Firefox as well with `E2E_FIREFOX=1` and `--project=firefox`, after
`pnpm exec playwright install firefox`.

The full suite runs in CI before a merge, so it is not a routine local check. With
`flock` installed, runs take turns with Bounce's other worktrees on the machine.

## Synced data

[Sync and offline writes](docs/sync.md) explains how rows reach a device and edits come back, how
to add a collection and how to try the app offline.

## Android

`./scripts/dev.sh android` installs Bounce Dev on a connected phone or emulator, with live reload.
Add `--static` for a bundled build that also opens offline, and `--usb` to reach the stack through
adb. [The Android app](docs/android.md) covers the tools it needs, the channels and what to check
on a device.

## Pull requests

Changes go through a draft pull request against `main`. Commits and PR titles use
[Conventional Commits](https://www.conventionalcommits.org/).

[Pull requests and CI](docs/ci.md) explains the labels that request the full test suite and
approve a merge, and the checks a PR must pass. [AI code review](docs/ai-reviews.md) covers
the optional review.

## Build the production image

```bash
cp .env.example .env   # then fill it in and uncomment COMPOSE_FILE
docker compose up -d --build --wait
```

`BETTER_AUTH_SECRET` signs sessions and has no default: Compose refuses to start without it.
[README.md](README.md#who-can-make-an-account) covers who can make an account.

It serves on port 3200 by default. Released images are `ghcr.io/iiloni/bounce` once the owner
enables publishing ([releases](docs/releases.md)); until then a checkout builds its own image. A
build is on the `dev` channel unless `BOUNCE_CHANNEL` in `.env` names `stable` or `preview`, and
reports no version.
