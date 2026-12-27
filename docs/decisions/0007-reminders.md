# 0007: Reminders and cancellation

Status: accepted (2026-11-29), amended (2026-11-30): a `due` reminder also rings for the next
occurrence while the one before is open; amended (2026-12-13): how the Android app checks a ring
and keeps newer times; amended (2026-12-14): what the Android notification's Bounce and Snooze
do; amended (2026-12-14): a use of a usage counter cancels nothing.

## Context

Catch's reminders (its ADR 0018) provide the transport: Web Push, exact Android alarms and an
in-process scheduler. A Catch reminder stands alone. A Bounce reminder depends on its
tracker's state, and doing the chore must stop it.

## Decisions

**Two kinds, any number per tracker, owned by one user, none by default.**

- `due`: days before the due date (0 to 365 **(default)**), a time, and optionally every day
  until done. It rings in the home's zone and follows the due date. With no due date it does not
  ring. A calendar tracker's due date is its active occurrence, also while it reads as never
  logged.
- `once`: one wall clock date and time, in the zone it was set in.

**`fire_at` is server-only, and recomputing it is the cancellation.** It is recomputed in the
same transaction, under the tracker's row lock, as any completion, undo, completion edit,
schedule or reminder edit, zone change, tracker delete or restore. There is no separate
cancelled flag.

**A `due` reminder rings for every open due date** (owner, 2026-11-30). The open due dates are
every date the tracker will be due on from today if nothing more is done. A relative tracker has
one, open until it is satisfied. A calendar tracker has its active occurrence, open until it is
satisfied or the next occurrence takes over ([0005](0005-fixed-calendar-windows.md)), and every
occurrence after it. So a missed occurrence does not silence the next one: with rent due on the
1st and December's still unpaid, a reminder three days before rings on December 29 for January.

**What rings next:**

- The first time still ahead that an open due date (or the one-off) gives, with a minute of
  grace. A time already passed is not rung because of a recompute, but one the scheduler was
  already waiting for, and that still stands, is kept. Nothing at or before the last ring
  (`firedAt`) rings again.
- Each open due date rings `daysBefore` days before it. `repeatDaily` gives the time on every
  day from that first ring until the due date is satisfied or the next occurrence takes over.
- A reminder rings at most once a day, at its time. When two open due dates both ring on a day,
  as when the missed occurrence repeats daily and the next one's first ring comes, it rings
  once, for the earlier.
- A deleted tracker rings nothing. Restoring it recomputes; what passed meanwhile does not
  ring.
- A ring the scheduler reaches moves the reminder on to its first ring after that moment, so
  what came due in between is skipped rather than rung one after another.

**A `once` reminder is cancelled by a completion dated on or after the day it was set.**
Backdating to before that day does not cancel it. A completion the server already had when
the reminder was set does not count, so a reminder for next time can be set after doing the
chore that morning. "Already had" compares when the server received each: the completion's
`createdAt` with the reminder's `setAt`. Moving the reminder to another time sets it anew, and
drops its snooze. Undo restores the reminder if its time is still ahead.

**A completion that satisfies nothing** (before a calendar tracker's early window,
[0005](0005-fixed-calendar-windows.md)) leaves the due date as it was, so `due` reminders,
`repeatDaily` and a `due` snooze go on. They follow the due date and can ring before the early
window opens. It cancels a `once` reminder like any other completion: that one belongs to no
occurrence.

**A use of a usage counter is not a completion here** (2026-12-14). A usage counter has no due
date, so its `due` reminders are paused, as on a tracker with no schedule, and ring again if it is
given a dated schedule. A use cancels no `once` reminder; a Bounce of it does, as any completion
does. The Android app's alarms are worked out by the same engine, so they pause and cancel alike,
and its notification's Bounce logs a Bounce, never a use.

**Snooze is per reminder.** It rings at `snoozed_until` while what it was snoozed for stands,
besides the reminder's other times: whichever comes first rings. A `due` snooze names the due
date of the ring it put off (`snoozed_for`) and stands while that date is still open, also when a
later due date rings meanwhile. Satisfying it, or the next occurrence taking over, ends the
snooze. A `once` snooze stands while the reminder is not cancelled. A snooze is spent when the
scheduler reaches it. Nothing snoozes the tracker.

**Clock changes behave as in Catch's `localToInstant`.** A skipped time rings the same
distance after the change (02:30 becomes 03:30); a time shown twice rings the first time.

**The scheduler follows Catch's.** It moves a reminder on and commits before sending, so a crash
loses a ring and never repeats one. A server that is stopped still sends those it has moved on, for up
to 8 seconds, and leaves the rest to its next start. A ring up to a day late is sent; a later one is dropped. It
pauses during a restore (`pauseReminders`, which waits for a pass under way). It takes the
tracker's lock before the reminder's, and checks again that the ring still stands before moving
it on. Every write that works out `fire_at` holds the tracker, then the home's row in share mode,
then the reminder: a zone change holds the trackers it knows of, and the home stops a write to a
tracker made since from reading the old zone. Writes that touch several trackers lock them in id
order: a zone change locks all the home's trackers before the home, and deleting an account locks
its homes' trackers, then the homes, then the user.

**The rule is in `packages/shared/src/engine/reminders.ts`.** The server keeps its result as
`fire_at`; a phone ringing its own alarms asks the same functions for its times.

**Web Push is Catch's:** its own RFC 8291 and VAPID code, allowlisted push hosts, keys in the
database, per-user subscriptions that are never synced.

**Android rings its own exact alarms**, from times the app gives it, offline and after a
reboot or update. When one fires it asks the server for a few seconds whether the reminder
still stands, and rings anyway if it cannot reach it. An hourly refresh stays as a fallback,
and a stale server list never overwrites newer times set on the phone.

- The app works out each reminder's next 16 rings from the rows on the device, with the engine's
  `upcomingRings` and the words of the Web Push message, so the phone rings what the server would.
  A reminder with nothing left to ring is still listed: one missing from the list is gone, and its
  notification is withdrawn.
- The check is `GET /api/reminders/:id/ring?at=<ms>`, which answers whether that ring stands
  (`ringStands`) and the reminder's coming rings. A ring stands while the engine would still give
  it. One the server's scheduler already rang, spending a snooze, stands until a completion
  reaches the server after it, or a one-off is set again, so the phone and the scheduler agree. A reminder that is gone, not
  the user's or on a deleted tracker answers that nothing stands, rather than 404.
- Every answer short of "it no longer stands" rings: no network, a timeout, an error, an expired
  session. A reminder is never lost for want of an answer.
- Each account's list on the phone has a revision that every list moves on, from a random start
  at each sign-in. The refresh's list lands only if the revision is still the one it was asked
  under, and never while the app has changes waiting to be sent, during which the phone does not
  ask before ringing either.
- A check's answer stands unless the phone made changes since the ring came due that the server
  may have answered without: changes still waiting, or sent meanwhile. It also fails if the
  account signed out and in again. An answer that does not stand rings, as no answer does, if the
  reminder is still listed. One that stands decides the ring, and replaces that reminder's alarm
  unless the app or the refresh handed over a list meanwhile, which may know more. Neither such a
  list nor the answers about other reminders turn its "no" into a ring.
- The app's list replaces the phone's only once its rows have caught up with the server since it
  opened. Until then the phone takes from it only the reminders that changed since it last handed
  a list over, and drops every reminder of a tracker deleted since, so an app opened offline
  cannot take back what the refresh brought.
- The phone remembers each ring it gave for a day, so an older list cannot ring it twice, and
  drops a ring more than a day late, as the scheduler does. A ring that came due but was not
  given yet survives a newer list without it, such as one worked out after the server rang it.
- The check matches the ring the phone has, not the one the server rang: a phone whose alarm
  came late, for a reminder moved and rung since, rings once rather than not at all.

**Android notifications have Bounce and Snooze.** Both work offline with the app closed, for the
account that set the reminder, and neither opens the app.

- The phone keeps each tap for that account until the web app has it in its outbox. The app
  takes it when it next runs, or at once when it is open, and acknowledges it with the next list
  it hands over, worked out with it. So it counts the way a tap in the app does, through
  `lib/completions.ts` or `lib/reminders.ts`.
- Bounce is a completion at the tap's instant, with a UUIDv7 made on the phone. The id keeps it
  from being logged twice, whether the phone, the app or both send it. Until the phone hears the
  end of it (the app has it, or a list from the server after the server took it), it silences
  the tracker's one-offs, which a completion cancels, and its rings for the due date the
  notification rang for or an earlier one. None, from a one-off's notification or from a ring
  before its due date's window, for which the completion counts for nothing: each ring says
  whether a Bounce on its day would count (`satisfies`).
- Snooze rings again after the user's snooze length, which the app hands the phone with the
  alarms (30 minutes until it has). It names the due date of the ring it put off, which each ring
  of an alarm carries, as `snoozedFor`; a one-off's names none. Until the server has it, its ring
  is not checked first.
- Online, the phone also sends each tap for a few seconds, so other devices hear of it before the
  app is opened: the completion, dated in the home's zone as the server's alarm list says it now,
  and the snooze to `POST /api/reminders/:id/snooze`. That route only moves a snooze later: a late
  or repeated delivery never pulls a newer snooze earlier, brings back one spent, or snoozes a
  one-off set again since the ring (one set for the minute it was set in rang within the grace,
  after it was set). The app's outbox sends a notification's Snooze to the same route. Without the
  zone, or offline, the app sends it, or the hourly refresh does. Nothing is sent twice once the
  server has answered for good.

## Consequences

- A phone that is offline can ring for a chore done elsewhere. An alarm that wakes a phone from
  Doze lets the app use the network for a few seconds, but the network may not come up in time,
  and the check then fails and the phone rings. The hourly refresh, which Doze also defers,
  limits how long a phone stays wrong.
- A phone not unlocked since a restart rings unchecked: its sessions are in storage that opens
  with the first unlock. Its times and tracker names are not, so it can ring at all.
- A chore done on the phone in the minutes Doze holds its alarm back can still ring once: the
  held ring survives the app's newer list, and with the change still to send it rings unasked.
  Offline, a change made on the phone takes over that tracker's reminders from the refresh, with
  the times the device's rows had, until it is sent.
- The server and each subscribed device ring independently. Dismissing on one does not
  dismiss on another.
- iOS delivers Web Push only to a web app on the Home Screen, with no action buttons.
