---
paths:
  - "apps/web/src/**"
---

# The web app's interface

## Components and style

- Style with Tailwind utilities and the tokens in `apps/web/src/styles.css`. Tokens already
  handle dark mode via `light-dark()`, so avoid `dark:` variants. The neutrals are Catch's and
  Throw's; `--brand` is Bounce's cobalt (`docs/branding.md`), which a new accent must match in
  contrast.
- The chosen pill of a settings picker or a filter's choice is `segment-chosen`, lighter than its
  track in dark mode; on the phone's glass (`SegmentedTabs`) it is a tint of the ink.
- Design for touch first: no hover-only controls on mobile widths, and targets at least 44 px
  tall. The app draws edge to edge, so pad fixed UI with the `--safe-*` tokens.
- Controls appear only when they are usable. Do not add UI that advertises capability.
- Feature components go in `apps/web/src/components/<Name>/<Name>.tsx` with a
  `<Name>.test.tsx` next to them.
- Motion uses the presets in `apps/web/src/lib/motion.ts` and respects reduced motion
  ([ADR 0008](../decisions/0008-app-shell.md)).

## Data, accounts and pages

- Components change synced rows through the operations in `lib/<name>.ts`, never a collection
  directly (`sync.md` here). Only components the router loads lazily may import
  `lib/collections`.
- Dates are `YYYY-MM-DD` text, and only the shared engine does date math (`engine.md` here).
- A page belongs to one account for its whole life (`lib/auth.ts`). Changing account is a full
  page load, and routes never see the `/u/<n>` prefix: use `accountPath` for a full load.
- On Android a route that reads rows holds the launch screen (`holdsLaunchScreen`), and an overlay
  that is not in the URL closes on Back through `useBackHandler`.
- The production server's content security policy (`apps/server/src/lib/securityHeaders.ts`)
  blocks scripts, frames and requests to other origins that work on the dev server.
- The service worker exists only in a production build. `scripts/production-offline.mjs`, which
  `production-smoke` runs, is its test.

## Before handing over

- Also run the affected E2E cases in Firefox when changing navigation/transitions, scrolling or
  fixed/sticky layers, focus/keyboard handling, or browser APIs with different engine support,
  and whenever a bug is reported in Firefox or a Firefox-based browser such as Zen
  (`docs/ci.md`, "Targeted Firefox testing").
- For visual rendering bugs, verify painted frames rather than computed CSS alone.

Maps of the code, in `docs/code/`: `shell.md`, `pulse.md`, `trackers.md`, `catalog.md`, `tags.md`,
`insights.md`, `accounts.md`, `reminders.md` and `updates.md`.
