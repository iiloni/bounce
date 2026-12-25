# Insights: where the code is

A map of Drift, Completion Rhythm and History. [The index](README.md) says how paths are
shortened.

Behavior: `docs/spec.md`, "Insights".

## The page

Insights (`components/Insights`, worked out by `lib/insights.ts` with the engine's `driftRanking`
and `completionRhythm`) has Drift, the trackers by average lateness with the completions behind
each, which open their detail (`DriftList`), and Completion Rhythm, the days done by day of week
and by hour, as hand-built SVG charts (`RhythmChart`) with a table for screen readers, and History
(`InsightsHistory`, worked out by `lib/history.ts`): every entry across trackers, newest first by
day, a page at a time, filtered by a tag's subtree (primary or secondary, picked in `TagTree`), by
tracker and by a day picked on its month calendar, which opens on the newest entry's month. An
entry opens its tracker. The calendar is `HistoryCalendar`, which tracker detail's history shares.
Insights leaves out deleted trackers.
