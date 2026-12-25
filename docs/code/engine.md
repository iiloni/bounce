# The time engine: where the code is

A map of the shared module that says what is due, and of each schedule type. [The
index](README.md) says how paths are shortened.

Behavior: `docs/spec.md`, "Schedules" and "Timing, severity and freshness". Decisions: ADRs 0003
to 0007, whose formulas and rules this map does not repeat.

## The engine

The time engine is in `packages/shared/src/engine`: schedules, occurrences, windows, tracker
state, completion targets, Home Freshness % and when a reminder rings (ADRs 0003 to 0007).
Completions are judged with it on both sides, by `lib/completions.ts` of the server and of the web
app.

## Schedule types

A tracker's schedule is `relative`, `fixed_calendar`, `usage` or `none`: one with no schedule is
only logged, with no due date, meter, phase or Timing & Severity (`status` `unscheduled`, the days
since it was done); it stays off Pulse, Home Freshness % and Drift, and its `due` reminders wait
for a schedule.

## Usage counters

A usage counter (`{ every }`) is due after so many uses since its last Bounce: a use is a
completion whose `kind` is `use`, with no target, invisible to every other completion's order
(`engine/usage.ts`, `usageCount`, `withoutUses`), so offline uses add up. Its state is the same
curves in uses (`TrackerState.usage`); it is on Pulse and in Home Freshness %, off Drift, its uses
off Completion Rhythm, its `due` reminders paused and its one-offs cancelled only by a Bounce.
`hasDueDates` tells the dated types apart. Its lead in uses is its schedule's `lead`, never
`leadDays`, and with no due dates nothing is judged. Its +1 (`logUse` in `lib/bounce.ts`), every
tap a use, sits beside Bounce on Pulse, which holds the card in place meanwhile, the catalog's
cards and the tracker's dock, with an Undo toast. Its mark everywhere is `SCHEDULE_TYPE_ICONS`
(`lib/scheduleIcons.ts`).
