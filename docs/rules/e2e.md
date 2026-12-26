---
paths:
  - "e2e/**"
  - "playwright.config.ts"
---

# End-to-end tests

- Run the affected specs or cases with `./scripts/dev.sh e2e <file> [--grep <pattern>]` and the
  host-scaled worker count. Reserve `--workers=1` for low-memory hosts or isolating a flaky test.
  When to run Firefox or the full suite is in `docs/ci.md`.
- Repeat a test, or run many specs, on GitHub with `node scripts/start-e2e.ts` rather than on the
  development machine (`docs/ci.md`, "Chosen E2E tests"). It runs three at once, as CI does.
  Start repeats in the background: they can wait an hour for room.
- Import `test`, `expect` and Playwright types from `./fixtures` in E2E specs. Its browser
  fixture restarts app loads that Chromium drops with `net::ERR_NETWORK_CHANGED` when
  another stack changes the host's networks. The app retries its own data requests.
- An E2E test that only uses `request` is tagged `@api` and runs once in the `api` project
  instead of once per layout. The `android` project is Chromium with a phone viewport.
- The dev server has no service worker: it exists only in a production build, and
  `scripts/production-offline.mjs`, which `production-smoke` runs, is its test. Specs for offline
  behavior cut off `/api` instead (`docs/sync.md`, "Test it").
- Development stacks run with `REGISTRATION: open`, so tests can make accounts.
- Traces slow every E2E test, so only the rerun of a failed test records one
  (`playwright.config.ts`). A test that passes on its rerun is reported as flaky, which fails CI.
