# 0004: Completion events and conflicts

Status: accepted (2026-11-29); amended (2026-12-14): uses of a usage counter are completions too

## Context

Two devices may complete or edit the same tracker while offline. A completion is a fact, so
losing one is worse than keeping two.

## Decisions

**Completions are append-only events.** Each tap inserts a row with a UUIDv7 made on the
device. Nothing upserts or merges them, so two devices keep both events. A user can correct
a row's date and note; that is the only update.

**Undo is a delete.** Creates and deletes are safe to replay and to arrive in either order.
A server-only tombstone keeps an undone id from being created by a later replay.

**Undoing a removal restores the entry** (2026-11-30). It is a new row with a new id, because the
old one is undone for good, and it is not judged again: the tombstone keeps what the removed row
and the next one were for, and the server puts that back from there. So a removal and its undo
leave history as it read, also after a schedule edit. The request names the removed completion and
nothing of what it was for, and only a removed completion of the same tracker in the same home
counts. What has changed in between stays changed.

**A use is a completion too** (2026-12-14). A usage counter's +1 inserts a completion whose
`kind` is `use`, so uses logged offline on several devices add up, as completions do, instead of
racing to write one count. Its count is derived: the uses after its latest other completion. A
use has no `due_on`, is never `initial` and is left out of every other completion's order and
target, so logging, moving or removing one changes nothing else. It is undone and restored as
any completion is. A Bounce of a usage counter is an ordinary completion that starts the count
again.

**`due_on` is a snapshot** of the target, computed by the server with the shared engine when
the row is written. The device computes the same value for its optimistic row. Schedule
edits do not touch it, so history keeps saying what was true then.

**A backdate, edit or removal recomputes only the next completion's `due_on`** (and the changed
row's own), under a lock on the tracker's row. Later rows stay as they were.

**A second completion on the same date reuses the first's `due_on`** and is left out of
averages. It is usually the same chore logged twice.

**The Last Done entry made at creation has no `due_on`.** It is marked `initial`, because the
position of a row alone cannot say so after a backdate.

**Edits are last write wins per field**, in the order they reach the server. Throw keeps the
server's value and logs the refusal; here fields are few and quick to set again, and there
is no activity log. `schedule_type` and `schedule` count as one field.

## Consequences

- Drift and misses are always derived, so a correction flows through to Insights.
- Recomputing one neighbor can leave two completions with one `due_on`, or an occurrence with
  none. An occurrence is satisfied by any completion that names it.
- An offline device can overwrite a newer edit. It can never remove another device's
  completion unless the user removes that completion.
- Undoing a removal that was undone already, as two devices can, leaves two rows on one date.
- Undoing a backdated completion judges the next one by the schedule as it is then. Only the
  undo of a removal restores.
