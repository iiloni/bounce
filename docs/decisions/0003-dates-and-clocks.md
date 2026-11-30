# 0003: Calendar dates and clocks

Status: accepted (2026-11-29)

## Context

A chore is due on a day, not at an instant. A tap made offline can reach the server days
later, and the server's clock would then log the wrong day.

## Decisions

**Due dates are whole calendar dates in the home's time zone.** Overdue starts at the
midnight after the due date. Day arithmetic is done on dates, so clock changes cannot move
it.

**One function converts an instant to a local date.** No other code does. A later day-start
offset for night owls would have this one place to live.

**`completed_at` comes from the device, capped at the server's clock.** This departs from
Throw's rule of no device clocks: when it was done is the fact being recorded, and only the
device knows it. Everything else, including the order of edits, uses the server's arrival.

**A completion stores its date and the zone it was read in.** The write carries the zone, so
an offline tap keeps its day if the home's zone changes before it syncs. A later zone or
day-start change never rewrites `completed_on`.

**A day with no time is marked.** `time_known = false` means only a day was picked, and time
of day is never inferred from it.

**The zone belongs to the home.** It starts as the device's at signup and does not follow
travel.

## Consequences

- A device clock that is ahead is corrected on arrival. One that is behind cannot be
  detected; the user can edit the entry.
- After a move west, the last `completed_on` can be ahead of today. The engine treats
  negative elapsed time as zero.
