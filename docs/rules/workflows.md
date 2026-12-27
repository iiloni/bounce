---
paths:
  - ".github/workflows/**"
  - "scripts/release.sh"
  - "scripts/release.ts"
  - "scripts/tag-release.ts"
  - "scripts/require-release-tag.sh"
  - "scripts/changelog.ts"
  - "scripts/change-scope.ts"
  - "scripts/ci-*.sh"
  - "scripts/pr-ci-reuse.ts"
  - "scripts/repeat-failures.ts"
  - "scripts/wait-for-ci.ts"
  - "apps/server/src/routes/updates.ts"
  - "apps/web/src/lib/updates.ts"
  - "apps/web/src/lib/webUpdates.ts"
---

# CI, release workflows and updaters

- Read [docs/releases.md](../releases.md) before changing versions, release workflows, signing or
  the updaters, and [docs/ci.md](../ci.md) before changing CI.
- Publishing anything, running a release workflow, pushing tags, creating repository secrets or
  variables and changing repository settings each need the owner's specific approval.
- The release workflows' job outputs must not contain "bounce": the signing key's alias is a
  secret with that value, and GitHub drops any output holding a secret. Name images and APKs in
  `env` instead, as `release.yml` does.
- A shard count in `ci.yml` can change freely. Each E2E project's result is reported by its
  `e2e (<project>)` job, whose name the CI reuse scripts look for.
- The `schedule` in `ci.yml` is a switch: with it, a merge runs only `check`, some PRs run less, and
  a red full run on `main` blocks older releases (`docs/ci.md`, "Full runs on `main`").
- Several of these scripts are shared with the other apps (`shared-files.md` here).

Map of the code: `docs/code/updates.md`.
