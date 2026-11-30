# 0007: Reminders and cancellation

Status: accepted (2026-11-29)

## Context

Catch's reminders (its ADR 0018) provide the transport: Web Push, exact Android alarms and an
in-process scheduler. A Catch reminder stands alone. A Bounce reminder depends on its
tracker's state, and doing the chore must stop it.

## Decisions

**Two kinds, any number per tracker, owned by one user, none by default.**

- `due`: days before the due date, a time, and optionally every day until done. It rings in
  the home's zone and follows the due date. With no due date it does not ring. A calendar
  tracker's due date is its active occurrence, also while it reads as never logged.
- `once`: one wall clock date and time, in the zone it was set in.

**`fire_at` is server-only, and recomputing it is the cancellation.** It is recomputed in the
same transaction, under the tracker's row lock, as any completion, undo, completion edit,
schedule or reminder edit, zone change, tracker delete or restore. There is no separate
cancelled flag.

**What rings next:**

- The first time still ahead that the current due date (or the one-off) gives, with a minute
  of grace. A time already passed is not rung because of a recompute, but one the scheduler
  was already waiting for, and that still stands, is kept.
- `repeatDaily` gives the time on every day from the first until that due date is satisfied
  or the next occurrence takes over.
- A deleted tracker rings nothing. Restoring it recomputes; what passed meanwhile does not
  ring.

**A `once` reminder is cancelled by a completion dated on or after the day it was set.**
Backdating to before that day does not cancel it. A completion the server already had when
the reminder was set does not count, so a reminder for next time can be set after doing the
chore that morning. Undo restores the reminder if its time is still ahead.

**A completion that satisfies nothing** (before a calendar tracker's early window,
[0005](0005-fixed-calendar-windows.md)) leaves the due date as it was, so `due` reminders,
`repeatDaily` and a `due` snooze go on. They follow the due date and can ring before the early
window opens. It cancels a `once` reminder like any other completion: that one belongs to no
occurrence.

**Snooze is per reminder.** It rings at `snoozed_until` while what it was snoozed for stands:
a `due` snooze only while the due date is unchanged, a `once` snooze only while it is not
cancelled. Nothing snoozes the tracker.

**Clock changes behave as in Catch's `localToInstant`.** A skipped time rings the same
distance after the change (02:30 becomes 03:30); a time shown twice rings the first time.

**The scheduler follows Catch's.** It moves a reminder on before sending, so a crash loses a
ring and never repeats one. A ring up to a day late is sent; a later one is dropped. It pauses
during a restore. It takes the tracker's lock before the reminder's, and checks again before
moving it on. Writes that touch several trackers lock them in id order.

**Web Push is Catch's:** its own RFC 8291 and VAPID code, allowlisted push hosts, keys in the
database, per-user subscriptions that are never synced.

**Android rings its own exact alarms**, from times the app gives it, offline and after a
reboot or update. When one fires it asks the server for a few seconds whether the reminder
still stands, and rings anyway if it cannot reach it. An hourly refresh stays as a fallback,
and a stale server list never overwrites newer times set on the phone.

**Android notifications have Bounce and Snooze.** Bounce queues a completion natively with a
UUIDv7 and the tap's instant and hands it to the web app when it next runs; the id keeps it
from being logged twice. Both buttons work offline with the app closed, for the account that
set the reminder.

## Consequences

- A phone that is offline can ring for a chore done elsewhere. Doze may block the check; the
  hourly refresh then limits how long a phone stays wrong.
- The server and each subscribed device ring independently. Dismissing on one does not
  dismiss on another.
- iOS delivers Web Push only to a web app on the Home Screen, with no action buttons.
