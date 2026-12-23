# 0011: Shared files come from foundation

Status: accepted (2026-12-23, owner decision)

## Context

[0001](0001-stack.md) copied Throw's platform code, ruled out a shared package and named a trigger for
reconsidering. Porting by hand was meant to keep copied code in step. A comparison of Catch, Throw and Bounce
on 2026-12-23 found 16 fixes that had reached some of the apps that need them but not all.
Dial is about to become the fourth copy.

## Decision

Files that should be the same in every app live in
[`iiloni/foundation`](https://github.com/iiloni/foundation). Bounce commits its own copies at their
usual paths. `foundation.json` records the commit they came from and a hash of each, and
`scripts/foundation.ts` syncs them, fails `check` when one was edited only here, and carries such
edits back.

- **Copies, not a package.** A build, a release or an old checkout needs nothing from foundation, and
  a shared change reaches Bounce only through a PR that passes Bounce's own CI.
- **Sync PRs have a standing approval.** They merge when CI passes. The change itself was approved in
  foundation, with every affected app named.
- **What is shared stays narrow**: for now the test queue, worktree process handling, the changelog,
  the CI scripts and the E2E page fixtures. Product code, schemas, authentication, signing and
  workflow files stay in Bounce.
- A file can leave at any time, for good or for one urgent fix, by listing it under `forks` with a
  reason.

Taking the CI scripts also brings Throw's release gate to Bounce, which had an older version: a
release accepts the approved PR's verified test results for the same files, not only a full run on the
tagged commit. See [ci.md](../ci.md#what-gets-merged).

## Consequences

- One fix to a shared file is one approval, then one automatic PR per app.
- A mistake in a shared file reaches every app that takes it. Each app's CI is the guard, so a shared
  file needs tests that run in the apps.
- Code that is not shared is still ported by hand. Foundation's `tools/port-check.ts` lists fixes whose
  file also exists in a sibling.
- CI needs to reach GitHub to compare `foundation.json` with foundation. A local `check` does not.
