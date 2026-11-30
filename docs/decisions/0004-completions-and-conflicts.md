# 0004: Completion events and conflicts

Status: accepted (2026-11-29)

## Context

Two devices may complete or edit the same tracker while offline. A completion is a fact, so
losing one is worse than keeping two.

## Decisions

**Completions are append-only events.** Each tap inserts a row with a UUIDv7 made on the
device. Nothing upserts or merges them, so two devices keep both events. A user can correct
a row's date and note; that is the only update.

**Undo is a delete.** Creates and deletes are safe to replay and to arrive in either order.
A server-only tombstone keeps an undone id from being created by a later replay.

**`due_on` is a snapshot** of the target, computed by the server with the shared engine when
the row is written. The device computes the same value for its optimistic row. Schedule
edits do not touch it, so history keeps saying what was true then.

**A backdate, edit or undo recomputes only the next completion's `due_on`** (and the changed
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
