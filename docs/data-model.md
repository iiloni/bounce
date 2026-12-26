# Data model

Status: accepted (2026-11-29).

This states the tables, who assigns each value and what the server does with each write.
Product behavior is in [spec.md](spec.md). Items marked **(default)** were not decided by the
owner and can change without a new decision. Field names are in the API's camel case;
columns are snake case.

## Rules for every table

- Ids are UUIDv7 made on the device, except where a table says otherwise.
- Every product row carries a `homeId`, and queries and shapes filter on membership of it
  ([ADR 0002](decisions/0002-home-tenancy.md)). The server sets it from the user's home or
  the parent row. A client never chooses it.
- `reminders` and `userSettings` also belong to one user, and their shapes filter on
  `userId`.
- An id in another home answers as if it did not exist, also to a create. A table whose ids devices
  make is therefore keyed by `homeId` and `id` together. References (tag, tracker) must be
  in the same home, so they are foreign keys on both.
- **Who sets it** is *Client* (the value in the write is stored), *Server* (set when the
  write is applied) or *Fixed* (set at creation and never changed).
- Times come from the server's clock, except where a completion says otherwise
  ([ADR 0003](decisions/0003-dates-and-clocks.md)).
- An update carries only the fields it changed, and they apply in the order they reach the
  server: last write wins per field.
- Every write is safe to replay. A create whose id already exists in the home, and a delete
  of a row that is gone, answer `{ txid: null }`. A create, an undone completion and a notification's
  Snooze that is there already add the `appliedTxid` that wrote it ([sync.md](sync.md), "Taken").
- A write under a permanently removed tracker answers 404 and is dropped with a notice, except one
  that only takes something away, which is gone as it wanted: `{ txid: null }`.
- The seven synced tables are `homes`, `tags`, `trackerTags`, `trackers`, `completions`,
  `reminders` and `userSettings`, each with an explicit column list. Where `homeId` is part of
  the key it is synced, because Electric needs the key columns, and the device drops it.

Auth, session and invite tables are Throw's and are not described here.

## Home

| Field | Who sets it | Notes |
| --- | --- | --- |
| `id` | Server, fixed | |
| `timeZone` | Client | IANA name. The device's at signup, or UTC when it names none, then editable. |
| `createdAt`, `updatedAt` | Server | |

`homeMembers` has `homeId`, `userId` and `createdAt`, keyed by home and user. It is not
synced.

- Signup creates the account, its home and its membership in one transaction. It is refused
  when the device names a zone the server does not know.
- In the first version every account has exactly one home and every home one member.
- Deleting an account deletes its home with everything in it.
- Changing `timeZone` rewrites no `completedOn` and no `dueOn`. It recomputes every
  reminder's `fireAt` in the same transaction.

## Tag tree

| Field | Who sets it | Notes |
| --- | --- | --- |
| `id` | Client, fixed | Keyed with `homeId`. |
| `name` | Client | Trimmed, 1 to 100 characters **(default)**. Names may repeat. |
| `parentId` | Client | Null for a root, otherwise another tag in this home. |
| `icon`, `color` | Client | Nullable bundled icon and palette color. Only roots hold them. A non-null color is unique within the home. |
| `position` | Client | Nullable fractional index among siblings, compared by code unit. Positioned tags come first, with name and id breaking ties. |
| `createdAt`, `updatedAt` | Server | |

Writes take the home's tree lock before validating parentage and color. A move under a missing
parent or into the tag's own branch is refused. A root moving under a parent must clear any
appearance it holds in the same patch. A move clears its old position unless the patch supplies
one in the new sibling group. Descendants derive appearance along the path to their root.

One branch delete clears every affected `primaryTagId`, including on soft-deleted trackers, and
cascades the subtree and its secondary assignments in one transaction. Trackers survive.
Deleting an absent branch returns `{ txid: null }`.

`trackerTags` holds secondary assignments, keyed by `homeId`, `trackerId` and `tagId`.
Any tag can be both primary and secondary. Secondary adds and removes apply independently on
arrival. Repeating one is a no-op. Adding a missing tag returns 404. Permanently removing a
tracker cascades its assignments.

## Tracker

| Field | Who sets it | Notes |
| --- | --- | --- |
| `id` | Client, fixed | |
| `name` | Client | Trimmed, 1 to 200 characters **(default)**. |
| `notes` | Client | Nullable BlockNote JSON, text only. One field: the whole document is replaced. The app stores a document with no text as null. |
| `primaryTagId` | Client | Nullable. |
| `scheduleType` | Client | `relative`, `fixed_calendar`, `usage` or `none`. |
| `schedule` | Client | JSON, validated against `scheduleType`. |
| `leadDays` | Client | Nullable override of the lead, 1 to 365 **(default)**. Null means `min(7, 0.25 * I)`. Always in days: a usage counter's lead is its schedule's `lead`. Kept, unused, on a tracker with no schedule or a usage counter, as `escalation` and `priority` are on one with no schedule. |
| `escalation` | Client | `gentle`, `standard` (initial) or `steep`. |
| `priority` | Client | `low`, `normal` (initial) or `high`. |
| `durationMinutes` | Client | Nullable estimate, 1 to 1440 **(default)**. |
| `energy` | Client | Nullable `low`, `medium` or `high` **(default)**. |
| `deletedAt` | Server | Set while deleted. |
| `createdAt`, `updatedAt` | Server | |

- `scheduleType` and `schedule` are one field for conflicts and are always written together,
  so two devices' edits can never combine into an invalid pair.
- A schedule edit never rewrites any completion's `dueOn`. It recomputes reminders.
- An update says `deleted`: true sets `deletedAt` unless it is set, and false clears it. A deleted
  tracker keeps its completions, tags and reminders, does not ring and counts nowhere. It still
  accepts completions and edits, so one made offline elsewhere is not lost.
- Permanent removal applies only to a deleted tracker and cascades to its completions, tags
  and reminders. On one that was restored elsewhere it does nothing and answers
  `{ txid: null }`.
- A replay of the create of a tracker removed for good makes it again, without its history: the
  server keeps no trace of it. What was undone under it stays undone.
- A create or update naming a primary tag that no longer exists stores null.
- Notes lose NULs and halves of surrogate pairs, which Postgres cannot store in JSON.

### Schedule JSON

`scheduleType` is the discriminator. `rolling_frequency` can be added as another member.
The names are starting points; the validated schema lives in `packages/shared`.

`relative`:

| Field | Notes |
| --- | --- |
| `every` | Whole number, 1 to 999 **(default)**. |
| `unit` | `day`, `week` or `month`. A month step clamps to the last day of a short month. |

`fixed_calendar`:

| Field | Notes |
| --- | --- |
| `frequency` | `daily`, `weekly`, `monthly` or `yearly`. |
| `interval` | Every this many of them, 1 to 999 **(default)**. |
| `anchor` | A date. Intervals count from it in both directions, in weeks that start on Sunday **(default)**, and a yearly rule takes its month and day. |
| `weekdays` | Weekly: one or more, 0 (Sunday) to 6. |
| `monthDays` | Monthly: one or more of 1 to 31, such as `[1, 15]`. A day past the month's end clamps to its last day; days that clamp together are one occurrence. |
| `weekdayOfMonth` | Monthly, instead of `monthDays`: `ordinal` 1 to 4, or -1 for the last, of a `weekday`. |
| `startsOn` | A date. Only occurrences on or after it are tracked. |
| `earlyDays` | Nullable, 0 to 999 **(default)**. Null is the default early window. |
| `lateDays` | Nullable, 0 to 999 **(default)**. Null is the default late window. |

Dates are from 1900 to 2999 **(default)**. Fields of another frequency are refused.

`none`: an empty object, `{}`. The tracker is only logged and is never due: no completion of it
has a target, and its `due` reminders, which a schedule it had may have left, do not ring until it
has one again. Its `once` reminders ring as on any tracker. Switching a tracker to or from `none`
is a schedule edit like any other, and changes no completion's target.

`usage`: `{ "every": 5, "lead": 2 }`. `every` is a count of uses from 1 to 999 **(default)**, and
`lead` its lead in uses, 1 to 999, or null or absent for `min(7, 0.25 * every)`; other fields are
refused. The lead is the schedule's rather than `leadDays`, so a switch between days and uses never
reads one as the other, and an edit queued for the other kind of schedule cannot set it.
The tracker is due when the uses logged since its last completion that is not a use reach
`every` ([ADR 0006](decisions/0006-computed-time-engine.md)). No completion of it has a target,
and its `due` reminders are paused as with `none`. Switching to or from `usage` changes no
completion: uses stay, count for nothing under a dated schedule and count again under `usage`.
Uses are counted in the completions' order; where only ids would tell a use from another
completion, as two with no time of day on one date, the other completion comes first, so an undone
removal, whose entry has a new id, never moves a use across it.

The device sets `startsOn`:

- At creation it is the day after Last Done, so an occurrence on that day counts as handled;
  or today for Unknown / Never.
- Changing the rule, or switching to `fixed_calendar`, sets it to today, so the new rule
  does not invent past misses. Changing only the windows leaves it alone. A completion from
  before that still satisfies an occurrence its `dueOn` names.

## Completion

| Field | Who sets it | Notes |
| --- | --- | --- |
| `id` | Client, fixed | |
| `trackerId` | Client, fixed | |
| `completedAt` | Client, capped | The device's instant, at most the server's clock. |
| `timeKnown` | Client | False when only a day was picked. |
| `completedOn` | Client or server | The calendar date. See below. |
| `zone` | Client | The home zone `completedOn` was read in. |
| `dueOn` | Server | The target date; nullable. The device's optimistic row has its own computed value. |
| `outsideWindow` | Server | Calendar only: logged before an early window, set or default, or after a late one. |
| `initial` | Client, fixed | True for the Last Done entry made at creation. |
| `kind` | Client, fixed | `complete` (initial) or `use`: one use of a usage counter. |
| `note` | Client | Nullable, at most 500 characters **(default)**. |
| `completedBy` | Server, fixed | The user. Null once that account is gone. |
| `createdAt` | Server | When the server received it. |

**Dates.** With a known time, `completedOn` is the date of the capped `completedAt` in
`zone`. With only a day, `completedOn` is the day picked, at most today in `zone`, and
`completedAt` is noon that day (capped): a placeholder for ordering, never shown or used for
time of day. A placeholder the device already capped earlier that day, at its own clock, stays,
so a server that stores it later orders it as the device did. Instants are from 1900 to 2999 **(default)**, as dates are. The server goes by the
zone the device sent, which was the home's when it was made, also when the home has moved since.

**Order.** Completions are ordered by `completedOn`, then `completedAt`, then `id`. The first
on a date is primary; the others on it are duplicates. The duplicate test is derived.

**`dueOn`** is a snapshot of what the completion was for:

- `initial`: null.
- A use: null, with `outsideWindow` false, on any schedule.
- A duplicate: the primary's `dueOn` and `outsideWindow`. A duplicate of an `initial` entry
  has null.
- `relative`: the previous completion date plus the interval, or null when there is none.
- `none` and `usage`: null. With no due dates nothing is judged: entries on one date need not share
  a target, a new or moved one has none, one retimed on its date or restored keeps its own, and no
  other completion changes. A target from a dated schedule it had stays.
- `fixed_calendar`: the occurrence the date satisfies ([ADR 0005](decisions/0005-fixed-calendar-windows.md)),
  or null before an early window, set or default, opens or before `startsOn`. The default
  window depends on the `completedOn` of the completions that name the previous occurrence.

**Uses** are completions with `kind` `use`. They are never `initial` (a create with both answers
400), never primary or duplicate, and invisible to every other completion: the order, targets and
recompute below are of the completions that are not uses, so a use logged, moved or removed on
any tracker changes no other completion. A usage counter's count is the uses after its latest
other completion, in the order above, so uses logged offline on several devices add up. A use
does not cancel a `once` reminder.

**Recompute.** Adding a completion in the past, editing a date, or removing one recomputes
`dueOn` and `outsideWindow` only for the changed completion and the next one in order, which
after a date edit is the one after its new place.
Duplicates follow their primary. Later ones are left alone. Recomputing uses the tracker's
current schedule; a calendar completion dated before `startsOn` keeps what it has.

- The next one is the first on a later date: those on the changed one's own date are its
  duplicates, or it is theirs.
- A date that has a completion is judged again only when what it is judged by has changed: the
  previous completion date on a `relative` tracker, the occurrences done before it and when
  on a calendar one. So adding or removing one of two completions on a date, or editing its
  time of day, leaves all else alone, and so does a tap that satisfies nothing.
- A completion moved onto a date that has one shares that date's target, which is judged again
  if the move changed what it is judged by.
- A completion that was a duplicate of the `initial` entry is judged when the entry is removed.
  When an edit moves a primary to another date, its duplicates keep what they have.
- Before `startsOn`, a new completion takes what its date has, or null. One moved there from a
  tracked date no longer satisfies anything.

**Writes.** All are under their tracker, whose id is in the path, run under a lock on its row and
recompute its reminders.

- Create inserts one row. It never replaces another completion.
- Edit changes `completedOn`, `completedAt`, `timeKnown` and `zone` as one field, and `note`
  as another. Nothing else can change. One that changes nothing still writes the row, and names that
  transaction, which Electric streams ([sync.md](sync.md)).
- Undo and removal delete the row and leave a tombstone, also when the row is not there.
- Undoing a removal creates a completion with a new id that `restores` the removed one.

**Undoing a removal** restores the entry rather than logging it again. After a removal and its
undo, with nothing in between, history reads as it did, the neighbor included, also when the
schedule was edited earlier.

- The tombstone keeps the removed row's four dates, its `createdAt`, its `dueOn` and
  `outsideWindow`, and the `dueOn` and `outsideWindow` of the completions on its date and on the
  next one, before the removal and after it. The restored row takes its dates, `createdAt` and
  target from it, and the note, `initial` and `kind` from the request. `completedBy` is the user who
  restores it. Keeping `createdAt` keeps a one-off reminder set in between from counting the
  restored entry as new.
- The server takes them from its own tombstone, never from the request, and only from one of the
  same tracker in the same home. Otherwise, and when the removal found nothing to remove, it is an
  ordinary create, judged now.
- A neighbor gets back the target it had while it still has the one the removal gave it. One that
  was changed since is judged as after any other create.
- On a date that has gained another completion the two share what that one is for.
- A removal can be undone more than once, by two devices say. Each undo makes a row of its own,
  and they share the date's target.

**Derived, not stored.** Drift is `completedOn - dueOn` in days, negative when early.
Duplicates, uses, `initial` entries and entries without `dueOn` are left out of averages.

`completionTombstones` is server-only: `homeId` and `id` (together the key), `deletedAt`, and
`removed`, which is what an undo restores and null when the row had not arrived. It outlives its
tracker. A create whose id has a tombstone does nothing and answers `{ txid: null }`, so an undo
that arrives before its completion still wins.

## Reminder

| Field | Who sets it | Notes |
| --- | --- | --- |
| `id` | Client, fixed | |
| `trackerId` | Client, fixed | |
| `userId` | Server, fixed | |
| `kind` | Client, fixed | `due` or `once`. |
| `daysBefore` | Client | `due`: 0 to 365 **(default)**. |
| `time` | Client | `due`: `HH:MM`, read in the home's zone. |
| `repeatDaily` | Client | `due`: every day until done. |
| `localAt` | Client | `once`: `YYYY-MM-DDTHH:MM`. |
| `timeZone` | Client | `once`: the zone it was set in. |
| `setOn` | Client | `once`: the home's date when it was set or its time last changed. |
| `setAt` | Server | `once`: when the server received that. |
| `snoozedUntil` | Client | Nullable instant. A past one means nothing; the scheduler clears it when it reaches the reminder. |
| `snoozedFor` | Client | `due`: the due date the snooze belongs to, set with `snoozedUntil`. Null on a `once`. |
| `firedAt` | Server | Last ring. |
| `fireAt` | Server | The instant the scheduler waits for. Indexed and never synced. |
| `createdAt`, `updatedAt` | Server | |

A tracker can have several. A check constraint requires the fields of the row's `kind` and
forbids the other's. `localAt`, `timeZone` and `setOn` are one field, as are the snooze's
two. How `fireAt` is computed is in [ADR 0007](decisions/0007-reminders.md).

**Writes.** Each holds its tracker's row, then the home's in share mode, then the reminder's, and
computes `fireAt` in the same transaction. A field of the other kind answers 400.

- Create under a tracker that is gone for good answers 404. Under a deleted one it is stored and
  rings once the tracker is restored.
- Another user's reminder, also in the same home, answers as if it did not exist.
- An edit that changes nothing still touches `updatedAt`. A write that only moves `fireAt`, such
  as a completion's recompute, does not, since no device would see it. The scheduler touches it
  when it rings or spends a snooze.
- Deleting the tracker for good, or the user, deletes the reminder.
- A server restore works out every `fireAt` again, without keeping a time that has passed
  ([ADR 0009](decisions/0009-server-backups.md)).

## User settings

One row per user, keyed by `userId`, with last write wins per field. It belongs to no home and is
deleted with its user. The first write makes it, with the defaults for the fields it does not
send; until then a device reads the defaults, and a device that has no row sends only the fields it
set otherwise.

| Field | Notes |
| --- | --- |
| `showHomeFreshness` | True by default. |
| `sound` | True by default **(default)**. |
| `snoozeMinutes` | 15, 30 (initial) or 60 **(default)**, as in Catch. |
| `reminderTimes` | Quick times for morning, afternoon and evening; null uses the app's defaults. |

Theme, catalog grouping and filters belong to the device and are not stored here.

## Push

Neither table is synced.

- `pushSubscriptions`: `endpoint` and `userId` (together the key), `p256dh`, `auth` and
  `createdAt`. One browser can ring for several accounts. Endpoints must be on allowlisted
  push hosts.
- `pushKeys`: the server's VAPID pair, made on first use and kept in the database.

## Computed, never stored

Phase, due date, active occurrence, window, misses, `lead`, `severity`, freshness and Home
Freshness % come from the engine in `packages/shared`
([ADR 0006](decisions/0006-computed-time-engine.md)). `dueOn` and `fireAt` are its only
results written down: the first as history, the second as an index for the scheduler.

## Invariants

1. Every product row is reachable only through membership of its home, and a reminder or
   settings row only by its user.
2. No two completions are merged or overwritten. Two devices completing one tracker keep two
   rows.
3. An undone completion never comes back through a replay.
4. `completedAt` is never after the server's clock when it was stored, and `completedOn`
   never changes unless the user edits that completion.
5. `schedule` is always valid for `scheduleType`.
6. An `initial` completion or a use never has a `dueOn`, and a use is never `initial` or
   outside a window (a check constraint).
7. After any write to a tracker, its completions or its reminders, every `fireAt` matches the
   state committed in the same transaction.
8. Nothing on a schedule writes a miss, a phase or a score.
