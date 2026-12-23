# 0001: Stack, copied from Throw and Catch

Status: accepted (2026-11-29)

## Context

Bounce should look and behave like Catch and Throw, release independently and evolve its own
way. Its platform needs are theirs; its data model is not.

## Decisions

**The stack is Throw's.** A Vite and React client with TanStack Router and TanStack DB,
Tailwind v4 and shadcn/ui; a Hono server on Node with Better Auth and Drizzle on Postgres;
Electric behind an auth proxy; an outbox; Capacitor for Android. Tooling is pnpm workspaces,
Biome, Vitest, Playwright and one Docker Compose stack per worktree.

**The code is copied once, not shared.** The repository is seeded from an allowlist of files
at `iiloni/throw@8fc2bc7`. Boards, tasks, MCP, webhooks and the GitHub integration are not
copied. Reminders, push, the dock, the pager and the date and time pickers are ported later
from Catch. There is no shared package and no goal of parity.

**Copied platform code keeps Throw's layout and file paths** (`apps/web`, `apps/server`,
`packages/shared`), so a fix can be carried between the apps as a small patch.

**Inherited behavior stands unless an ADR here changes it.** Throw's ADRs 0002 (offline
persistence and the outbox), 0003 (protocol gate), 0016 (several accounts on a device) and 0018
(user administration and invites) apply, with `X-Bounce-Protocol` at protocol 4 since usage counters (protocol 3 brought trackers with no schedule and protocol 2 the tag tree). Registration
differs from 0018: it is `open` or `closed`, as in Catch, and a valid invite always works. Throw's ADR 0005 (conflicts) does not; see
[0004](0004-completions-and-conflicts.md).

**Separate server, accounts and database.** Nothing reads Catch's or Throw's data.

## Consequences

- A fix to copied code is made by hand in each repository that needs it. CI and releases
  stay independent.
- **Revisit trigger:** consider sharing code when the same fix has been made in all three
  apps three times within a quarter. [0011](0011-shared-files.md) now shares some files.
