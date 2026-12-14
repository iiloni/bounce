# 0006: A computed time engine

Status: accepted (2026-11-29); amended (2026-12-14): usage counters count in uses

## Context

Everything Pulse shows changes with the date. Storing it would need a job at every home's
midnight, and an offline device would show stale values.

## Decisions

**One pure module in `packages/shared`** turns a tracker, its completions, a date and a time
zone into phase, due date, occurrence, window, missed date, `lead`, `severity` and freshness,
and many trackers into Home Freshness %. The client uses it for all reads; the server uses it
for `due_on` and reminder times. Nothing it returns is stored as current state. The missed
date is the active occurrence while its state is Missed, or else the one just before it when
that is a miss ([0005](0005-fixed-calendar-windows.md)).

**Inputs**, in days:

| | `relative` | `fixed_calendar` |
| --- | --- | --- |
| Start | Last `completed_on` | The rule's occurrence before `D` |
| Due `D` | Start plus the interval | The active occurrence |
| `I` | `D - start` | `D - start`, the gap between the surrounding occurrences |
| `e` | `max(0, today - start)` | `max(0, today - start)` |

`L = min(7, 0.25 * I)`, or the override, at most `I`. It is not rounded.

**Curves** (tunable constants, first values):

| When | `lead` | `severity` |
| --- | --- | --- |
| `e < I - L` | `1 - 0.2 * (e / (I - L))^2` | 0 |
| `I - L <= e <= I`, when `L < I` | `0.8 * (1 - (e - (I - L)) / L)` | 0 |
| `e <= I`, when `L = I` | `1 - e / I` | 0 |
| `e > I` | 0 | `1 - exp(-(e - I) / (k * sqrt(I)))` |

`k` is 5 for Gentle, 2 for Standard and 0.75 for Steep.

When the Lead Time override covers the whole interval there is no fresh part to fall from, so
`lead` falls in a straight line from 1 to 0 instead of starting at 0.8. A tracker just done
reads fully fresh whatever its Lead Time.

Freshness is `0.5 + 0.5 * lead` up to and including the due date, and `0.5 * (1 - severity)`
after it. Both give 0.5 on the due date.

**Phase** is `fresh` while `e < I - L`, `comingUp` while `I - L <= e < I`, and `needsBounce`
from `e = I`. A tracker due today needs Bounce even though it is not overdue; otherwise a
daily calendar tracker would never reach that section.

**Home Freshness %** is `100 * (1 - sqrt(sum(w * (1 - freshness)^2) / sum(w)))`, where `w` is
the priority: Low 0.5, Normal 1 or High 2. Lost freshness is squared so that fresh trackers do
not hide a neglected one, and it is not part of `w`, so a gain in freshness can never lower the
result. Never-completed and deleted trackers are excluded, and with none left there is no value.

A completion dated today can lower the result only when it is the tracker's first: it brings the
tracker in, and it may be due again soon.

**Never logged.** A tracker with no completions is `needsBounce` and has no freshness. A
`relative` one has no due date, and its `lead` and `severity` are 0. A calendar one reads the
same until its first tracked occurrence is overdue; from then its due date, severity and
Missed state are shown like any other's, so a real deadline is not hidden. It stays out of
Home Freshness % until its first completion.

From then the status and `lead` are the active occurrence's too, and the card is ranked by its
severity. It stays `needsBounce`, also while the next occurrence's set early window is open and
its date still ahead. The active occurrence and its window are known all along: a tap can
satisfy it, and reminders hang on it ([0007](0007-reminders.md)).

**A usage counter** (2026-12-14) has the same curves and outputs in uses instead of days: `I`
is its `every`, `e` the uses since its latest completion that is not a use, and `L` its lead in
uses, `min(7, 0.25 * I)` by default, held in its schedule apart from `lead_days`. A use past the count raises severity as a day past the due
date does. It has no due date or occurrence and is never missed; it is in Home Freshness % from
its first completion of either kind. Its status is `dueToday` at exactly `I` uses and `overdue`
past it, which the app words as “Due now” and “1 use over”. Drift leaves it out and Completion
Rhythm leaves out its uses, which say nothing about when the chore gets done.

**`rolling_frequency`** would be another member of the `schedule` union with its own inputs
and the same outputs.

### Example

`relative`, every 14 days, Standard, so `L = 3.5`:

| `e` | Phase | `lead` | `severity` | Freshness |
| --- | --- | --- | --- | --- |
| 0 | `fresh` | 1.000 | 0 | 1.000 |
| 7 | `fresh` | 0.911 | 0 | 0.956 |
| 12 | `comingUp` | 0.457 | 0 | 0.729 |
| 14 | `needsBounce` | 0 | 0 | 0.500 |
| 18 | `needsBounce` | 0 | 0.414 | 0.293 |

## Consequences

- The curves use basic arithmetic only. `Math.exp` can differ in its last bits between browsers,
  and two devices must not rank rows differently.
- Tuning a constant changes every screen at once, with no migration. Freshness has no stored
  history to correct.
- Both sides must ship the same engine. A change that affects `due_on` or `fire_at` needs
  thinking through for old clients.
- Satisfying a calendar occurrence early makes elapsed time negative for the next one. It
  clamps to zero, so the tracker reads fully fresh, also when its Lead Time override covers the
  whole interval and it is `comingUp` from the start.
