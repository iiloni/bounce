---
paths:
  - "packages/shared/src/engine/**"
  - "packages/shared/src/completions.ts"
  - "apps/server/src/lib/completions.ts"
  - "apps/server/src/lib/reminders.ts"
  - "apps/web/src/lib/completions.ts"
  - "apps/web/src/lib/clock.ts"
---

# The time engine and completions

- Read [ADR 0006](../decisions/0006-computed-time-engine.md) for the engine,
  [ADR 0005](../decisions/0005-fixed-calendar-windows.md) for calendar windows and
  [ADR 0004](../decisions/0004-completions-and-conflicts.md) for completions first.
- Only `packages/shared/src/engine` turns an instant into a date in the home's time zone
  (`dateInZone`) or does date math. Elsewhere, pass dates as `YYYY-MM-DD` text and call it; add a
  helper there if one is missing.
- Never store the tracker state it computes (`docs/data-model.md` lists what is stored).
- Completions change only through the two `lib/completions.ts`, the server's and the web app's,
  which judge them with the same engine. The server's holds the tracker's row (`lockTracker`) for
  the whole write; `server.md` here has the order of further locks.

Map of the code: `docs/code/engine.md`.
