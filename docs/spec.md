# Bounce: product spec

Status: accepted (2026-11-29). This describes the first version (MVP).

The product decisions here are locked. Items marked **(default)** were not decided by the
owner. They are starting points that fit the rest and can change without a new decision.
The tables and write rules are in [data-model.md](data-model.md), and the reasons are in
[decisions](decisions/).

## Purpose

Bounce is a self-hosted, offline-first tracker for recurring chores and maintenance: work
that never permanently finishes, only resets. It takes over remembering when something was
last done and when it needs attention again.

The core entity is a **tracker**. The word is deliberate: chores are the first version's
focus, and it leaves clean terminology and design space for habits later.

Bounce is built for medium-to-long intervals, from every few days to every few months: bed
sheets, a fridge water filter, trash, rent. Frequent daily logging is not the target,
because the logging would become a chore of its own.

Bounce is a companion to Catch and Throw. It has its own repository, server, accounts,
database and releases, and no links to either app
([ADR 0001](decisions/0001-stack.md)).

## Tone and feedback

The app is professional, matter-of-fact, assistive and calm. Wording describes what
happened ("3 days after due") and never scolds.

Feedback is tactile polish only:

- a crisp, spring-physics reset of the card's indicator;
- subtle haptics, and a short, springy sound that marks each Bounce as a small win, both of which
  can be turned off. Nothing plays for a synced change or another device's completion;
- the card leaving the queue as soon as its indicator has reset, under a second;
- Home Freshness % rising with the freshness gained.

There is no gamification: no XP, points, badges, streaks or playful mascots.

## Design constraints

These come from research on behavior and ADHD. Architecture and UI proposals must keep them.

1. **No brittle streaks.** Self-regulation research (Polivy and Herman, the "what-the-hell
   effect") shows that a binary streak reset leads to abandonment after one slip. Use
   non-linear freshness, rolling completion history and descriptive metrics. Never use a
   punitive counter.
2. **Counteract temporal discounting.** Chores cost effort now and pay back later. One-tap
   completion gives immediate tactile and visual relief to bridge that gap.
3. **Make sneaky chores salient.** Dishes announce themselves. Water filters and piles of
   clean laundry depend on prospective memory, which fails. Pulse surfaces these cleanly,
   without notification spam.
4. **Prevent overwhelm without hiding urgency.** A high-consequence or steeply escalating
   overdue tracker looks clearly urgent. Low-consequence drift stays visually restrained.
   Avoid walls of uniform red badges, judgmental framing and unsolicited recalibration
   prompts.
5. **Allow for time blindness, at low friction.** Always pair relative elapsed time
   (`18d / 14d`) with concrete dates (`Last: Nov 8`). Optional Duration and Energy counter
   task-size distortion. They stay low-key and lay groundwork for later ADHD modes.

## Schedules

Each tracker has an explicit `schedule_type`. There are four; a later
`rolling_frequency` (for example 3 times a week) must fit without breaking migrations.

| Type | Next due | Delaying shifts the next cycle |
| --- | --- | --- |
| `relative` (Bounce timer) | N days, weeks or months after the date it was actually done | Yes |
| `fixed_calendar` | The next date of a calendar rule (the 1st of every month, every Sunday) | No |
| `usage` (Usage counter) | After N uses since it was last bounced | No dates at all |
| `none` (No schedule) | Never: it is only logged | — |

The scheduled types share one indicator, with their own calculations behind it. Plain subtext and
a subtle schedule-type mark tell the user which one a tracker has and whether delaying it
shifts the next cycle.

### No schedule

Some things are worth knowing when they were last done without being due on any cadence: what
does not need replacing on a schedule, or what wears out with use that varies, such as a dish
sponge or kitchen towels. A tracker with no schedule ("Just log when it’s done, with no due
date") has no due date, meter, phase or severity, and is never late or missed. It says how long
ago it was last done beside the date ("5d ago · Last Nov 12", "Done today", or "Not logged
yet"). Bounce and Log past date log it as any tracker, with the same feedback and Undo.

- It stays off Pulse and out of Home Freshness %, which are about what comes due. The catalog,
  tracker detail and Insights' Completion Rhythm and History show it; Drift leaves it out.
- It has no Timing & Severity: its lead time, escalation and priority are kept as they were, for
  a schedule it is given later.
- It can be reminded just once. A reminder before each due date, left from a schedule it had,
  is paused, and can be removed or rings again once it has a schedule.
- Switching to or from it is a schedule edit like any other: past completions keep what they
  were for.

### Usage counter

Some things wear out by use, not by time: a razor blade replaced every 5 shaves, an air fryer
deep-cleaned every 8 uses, a water filter changed every 100 jugs. A usage counter counts each use
since it was last bounced and comes due when the count reaches its target (`every`, 1 to 999
uses, picked from 3, 5, 10, 20, 50 or 100 or any other count).

- **+1** logs a use, beside Bounce on Pulse, on the catalog's cards and in tracker detail's dock,
  every tap a use however quick (Pulse holds the card in place meanwhile), with its own haptic,
  sound and an Undo toast (“Logged a use of Razor blade: 4 of 5”) that
  can add a note. Log past date asks whether it was used once or bounced.
- **Bounce** means it was replaced, cleaned or serviced: the count starts again at 0. Undo brings
  the count back.
- Uses are completion events like any other, so uses logged offline on several devices add up
  and never conflict ([ADR 0004](decisions/0004-completions-and-conflicts.md)). The count is
  derived, never stored.
- It has the same meter, phases and Timing & Severity as a dated tracker, counted in uses:
  its lead (default `min(7, 25% of the count)`) is in uses, kept apart from a dated tracker's
  lead in days, and severity grows with each use past the count. Its status says “2 uses left”, “Due now” or “1 use over”, and its line “3 / 5 uses ·
  Since Nov 12”. It has no due date, so it is never missed and is not late on any day. History
  keeps what an entry from a dated schedule it had was for.
- It is on Pulse and in Home Freshness %, ordered after dated trackers in Coming Up and Fresh by
  the uses it has left. Drift leaves it out, since it has no due dates; Completion Rhythm counts
  its Bounces but not its uses. History lists each use as “Use”.
- It can be reminded just once, and a use does not cancel that reminder; a Bounce does. A reminder
  before each due date is paused, as for no schedule.
- Switching to or from it is a schedule edit like any other. Uses stay in its history, and count
  for nothing on a dated schedule; they count again if it goes back to counting.

Due dates are whole calendar dates in the home's time zone. A tracker is overdue from the
midnight after its due date ([ADR 0003](decisions/0003-dates-and-clocks.md)).

### Calendar windows

Completing a `fixed_calendar` tracker satisfies the currently active occurrence, within
configurable early and late windows. Rent, for example, cannot be paid late and sometimes
not too early. The exact rules are in
[ADR 0005](decisions/0005-fixed-calendar-windows.md).

- By default the early window opens halfway between the previous occurrence (or the date it
  was done, if later) and the due date, rounded up to a whole date. When the previous one was
  not done, it opens on the due date. Rent due and paid on Dec 1 can be logged for Jan 1 from
  Dec 17. The first tracked occurrence is open from the start. The late window runs to the
  next occurrence.
- A tap before the early window, set or default, is logged but satisfies nothing. The app says
  which date is still due, and the card does not reset.
- After a tightened late window the tracker shows "Missed Dec 1". A tap still attaches to
  that occurrence, flagged as outside its window, until the next early window opens.
- Once the next occurrence takes over from one that was not done, its own status leads the card
  and "Missed Dec 1" stands on the line below until the next completion that satisfies an
  occurrence. After several misses in a row it names the latest.
- Misses are derived from the schedule and the history. They are not stored.

## Timing, severity and freshness

A tracker stays fresh until it nears its planning window, instead of decaying steadily from
the first day. After the due date its severity grows at a rate chosen per tracker: overflowing
trash matters quickly, while unwashed windows stay low-impact for weeks. The formulas are in
[ADR 0006](decisions/0006-computed-time-engine.md).

Configuration has two layers:

- **Defaults that need no input:** Priority Normal, Lead Time `min(7 days, 25% of the
  interval)`, Escalation Standard.
- **An expandable "Timing & Severity" panel**, collapsed by default, which sets:
  - Lead Time, the planning window that drives Coming Up (for example 14 days for a filter);
  - Escalation: Gentle, Standard or Steep;
  - Priority: Low, Normal or High;
  - for calendar schedules, the early and late windows.

### Phases

| Phase | Section in Pulse | When |
| --- | --- | --- |
| `fresh` | Fresh | Before the lead window. |
| `comingUp` | Coming Up | Inside the lead window, before the due date. |
| `needsBounce` | Needs Bounce | Due today **(default)**, overdue, missed or never logged. |

### Home Freshness %

Home Freshness % averages the freshness of the home's trackers, weighted by priority. It squares
what each has lost, so fresh trackers do not hide a neglected one, and a gain in freshness never
lowers it. Escalation enters through each tracker's severity, so an overdue critical tracker
registers honestly and a fresh one adds no daily noise. A tracker that has never been completed
is left out until its first completion, and so is a deleted one. When nothing counts, no
percentage is shown.

Freshness is never shown as a number on a card.

## Completion

**One-tap Bounce** logs `completed_at = now` at once, with tactile feedback and an Undo
toast. A tap that satisfies nothing is logged the same way; the card stays, and the toast says
which date is still due. Undo restores the card exactly. An optional short note can be added
after the tap, from the toast's Add note, or in the tracker's detail, so the tap itself asks for
nothing.

**Log past date** is a secondary action on long-press, in tracker detail and, for a mouse or
keyboard, a button on the card.
The time of day is optional. The next cycle recalculates from that date at once, also
offline.

**Last Done** is asked when a tracker is created:

- **Today**;
- **Pick a past date**;
- **Unknown / Never**, which places the tracker in Needs Bounce immediately.

A usage counter asks when it was last bounced instead, and starts counting from there with no
uses; uses before that are not asked for.

**History.** Each completion records when it was done, the target due date and an optional
note. Drift (completed minus target) is calculated from them. A completion's date and note
can be edited, and it can be removed with Undo
([ADR 0004](decisions/0004-completions-and-conflicts.md)).

**No skip and no snooze on a tracker.** Pausing a missed chore's urgency hides reality.
Snooze exists only on a reminder's notification.

## Organization

- **Tags.** A home has one tag tree. A root can have a bundled icon and one palette color.
  Each color belongs to at most one root in that home. Any number of roots can be uncolored.
  Descendants inherit their root's appearance. Siblings can be ordered and names can repeat.
- **Assignments.** A tracker can have one primary tag and any number of secondary tags.
  Any tag in the tree can serve either role or both on the same tracker.
- **Notes.** Rich reference text in BlockNote, such as part numbers, purchase links and
  instructions. Text only: no attachments and no code blocks. Detail shows a static preview
  and loads the editor only when editing starts.
- **Duration and Energy.** Optional, low-key fields at creation and edit. The catalog can
  filter by them.

Creating a tracker needs only a name and a schedule. Tags can be made inline.
Deleting a branch clears its primary and secondary assignments and keeps every tracker. Settings › Tags manages
the tree, and confirms a deletion first with how many trackers it affects.

## Views

### Pulse

Pulse is the default page: a passive radar of what needs attention. It is the app's primary
awareness surface. From top to bottom:

1. **Home Freshness %**, calm. A per-user setting hides it; it is shown by default, and the
   page reads well without it.
2. **Needs Bounce**, ranked by severity and urgency. The rank is severity times the priority
   weight, then priority, then the earliest due date, then name; trackers that read as never
   logged come last **(default)**.
3. **Coming Up**, filled by each tracker's lead time, soonest due first **(default)**.
4. **Fresh**, collapsed.

Section headings carry counts. State refreshes on a clock tick, when the app resumes and at
the home's midnight.

### Cards

Pulse is a focused, lower-density radar, not a list of settings rows: each tracker is a spacious
card, laid out as its card in the catalog is, so what is learned on one page carries to the other.
Its name has the card's whole width; then one line, wrapping as it must, of its bold plain status
and its dates, pairing relative time with concrete dates, with a miss and a pending reminder beside
them; then the meter at full width (its due line at the same x on every card of a lane); then a
footer of its duration and energy, with an unmistakable one-tap Bounce, at least 44 px tall and in
the app's own radius rather than a pill's, at its bottom right, where the reading ends and a right
thumb reaches. Pulse leaves out the catalog's tags: it directs attention to what needs it, not to
where a tracker belongs. A tap on the card opens its tracker, and the card stays marked while it is
open beside the page. Log past date, for a mouse or keyboard, is a button beside Bounce that shows on
hover or focus, as in the tracker view's dock; a touch screen has none, and a long-press logs a past
date.

The sections are lanes, in the catalog's masonry. A phone stacks them in one column. Where the page
is wide enough for two of the catalog's columns, Needs Bounce leads the left lane and Coming Up the
right, and Fresh goes under whichever is shorter; where it has three, Needs Bounce's lane has two of
them, its cards in masonry. Cards are the catalog's width, and a card that changes section, as after
a Bounce, springs to its new place.

A card wears its primary tag's root color, as its catalog card and its view do, so on a
phone the view grows out of it in one color; a tracker without a colored primary tag keeps the
neutral card. Needs Bounce's cards are the fullest, all of the tint and lifted; Coming Up's are
quieter and lighter, with less of it; and Fresh's, behind a disclosure bar with its count, are
muted, a wash of it edged in the color. Severity drives emphasis, never the tag: severe cards in
Needs Bounce carry more border contrast (on a neutral card, more surface contrast too, while a
tinted card keeps its tag's color and doubles its edge instead), and low-consequence drift stays
calm. On a tint the muted text and attention are a step stronger, keeping 4.5:1 on every color.

A card leads with a bold, plain status:

| State | Status |
| --- | --- |
| Fresh | "In 19d" |
| Coming up | "Due in 2d" |
| Due today | "Due today" |
| Overdue | "3d overdue" |
| Missed (calendar only) | "Missed Dec 1" |
| Never logged | "Not logged yet" |

A never-logged calendar tracker reads as overdue or missed once its first occurrence is
**(default)**, so a real deadline is not hidden. It gets the Missed line too.

Beside it, a `relative` card shows elapsed time and the interval with the last date
(`17d / 14d · Last Nov 12`). A calendar card shows its rule and due date, with "Missed Dec 1"
while the occurrence before the active one is a miss: rent unpaid since Dec 1 reads "Due
today" on Jan 1 with "Missed Dec 1" beside it. The line changes neither the status nor its
severity, meter or rank. A pending one-off reminder shows quietly ("Reminder Tue 5:00 PM").

### The indicator

Pulse, the catalog and tracker detail share one due-line meter. It reads only `lead`,
`severity` and whether the tracker was ever logged; the card's own text names the state.

| State | Meter |
| --- | --- |
| All but never logged | A rounded track that contains both fills, crossed by a thick due line at the same x on every card, 40% along. |
| Before due | A thin (6 px) lead-color fill ending at the due line. Its left edge moves right as `lead` falls. Full and faint when fresh. |
| Due today | Neither fill: the track is empty on both sides of the due line. |
| Overdue | A thicker (12 px) severity fill, filling the track, growing right from the due line by `severity`. |
| Missed | The severity fill, as overdue. Never grayed out; the card's text says it was missed. |
| Never logged | A dashed, rounded track with no due line or fill. |

**Reset.** On completion the severity retracts to the due line, then the lead side fills back
to full and settles to faint. Neither fill overshoots: a fill is a measure. An on-time completion
gets the same refill; a tap that satisfies nothing plays none. With reduced motion this is a short crossfade. The card holds its
place, already showing its new state, until the refill lands (or the crossfade ends), then moves to
its new section. Home Freshness % rises at once.

- Phase is never shown by color alone. Side of the line, thickness and text carry it too.
- Severity gains contrast against the background in light and dark; it does not simply get
  darker. Priority softens or strengthens it, and the strongest color is for severe
  cards only. Non-text contrast is at least 3:1, on a tag's tint too, where the quieter fills
  and the severity ramp are a step stronger.
- There are no Gentle or Steep tags, no visible "Urgent" label and no idle motion.
- Each state has a screen-reader phrase, and escalation is never called priority. A
  completion is announced politely, with Undo reachable.
- The lead color is an accent token. Position, thicknesses and timings are named constants
  in one place, and motion uses the shared spring presets.

### Trackers

The catalog is the full list, for management. It groups by the primary tag’s root, Schedule Type or
Priority. Trackers without a primary tag group under “No primary tag”, and by Schedule Type or
Priority those with no schedule group under “No schedule”, last: priority weighs nothing while a
tracker is never due. A tag filter matches
a primary or secondary assignment anywhere in the selected subtree. The catalog also filters
by Energy and Duration and searches by name. Grouping and
filters are remembered per device. Multi-select edits or deletes many trackers, with Undo;
priority and timing set that way leave trackers with no schedule as they are, and set a lead
time in days only on dated trackers: a usage counter keeps its lead in uses.
A deleted tracker keeps its history and can be restored or permanently removed.

Tracker detail shows elapsed time with concrete dates, the notes, and the tracker's own
history log and calendar.

### Insights

Insights is purely descriptive and non-judgmental: no scores and no advice.

- **Drift:** trackers ranked by historical average lateness, with the number of completions
  behind each average. Early completions count as negative days **(default)**. Trackers with no
  schedule are never late, and are left out.
- **Completion rhythm:** when trackers are actually completed, by day of week and time of
  day. Completions with no known time are left out of time of day.
- **History:** a cross-tracker log and month calendar, filtered by tag subtree and tracker.

Second completions on one date and the entry made at creation are left out of averages and of
rhythm, which counts each day a tracker was done once. Drift and rhythm leave out deleted trackers.
Time of day is read in the zone a completion's date was read in.
Everything is computed on the device and works offline.

## Platform

- **Ergonomics.** Phones are for fast one-tap logging; desktops are for comfortable setup,
  bulk management and reviewing Insights. Phones use a floating dock and swipe pager;
  desktops use the same dock on its side at the left, and a split pane. A tracker opens in one
  view, beside the page on a desktop and over it on a phone, with its actions on a dock of its own
  ([ADR 0008](decisions/0008-app-shell.md)).
- **Offline.** Reading, completing, editing and Insights work offline and sync later. The
  sync design is Throw's. The app is an installable PWA and an Android app.
- **Accounts.** Several isolated accounts share one server. Each has one hidden home
  ([ADR 0002](decisions/0002-home-tenancy.md)); there is no household or sharing UI.
- **Settings.** Account, appearance, home time zone, "Show Home Freshness %", sound, and
  reminder preferences. The home time zone starts as the device's at signup. Changing it
  updates what the app shows at once.

### Reminders

Reminders are strictly opt-in. None is on by default, and notification permission is asked
for only when one is first set or notifications are turned on in settings.

- **Due reminders** follow the due date: a number of days before, a time, and optionally
  every day until done. A tracker can have several.
- **One-off reminders** are a single date and time ("tomorrow at 5 PM, just this once").

Completing the tracker on any device stops its reminders for the due date it satisfies and
cancels a pending one-off. A tap that satisfies nothing leaves due reminders as they were. A use
of a usage counter is not a completion here: it leaves its one-off pending. Web
Push delivers to browsers and installed PWAs. Android rings exact alarms itself, asks the
server briefly before ringing, and rings anyway when it cannot reach it. Android notifications
have Bounce and Snooze buttons that work offline with the app closed; a web notification opens
its tracker with Bounce one tap away ([ADR 0007](decisions/0007-reminders.md)).

## Deferred

Design space only, with no UI in the first version:

- Habit tracking (the `rolling_frequency` schedule).
- Active planning triage (a "This Week" bucket) and Routine Anchors.
- ADHD execution modes: Pick One for Me, a 10-minute Blitz timer, Partial Bounce or
  micro-steps, and Pause or Rough-Week Mode.
- Structured consumable inventory (stock counts).
- Shared multi-user households, a distant and low-priority idea.
- A day-start offset for night owls. One function leaves a place for it
  ([ADR 0003](decisions/0003-dates-and-clocks.md)).

## Out of scope

- Cross-linking with Catch or Throw.
- Recalibration nudges.
- Streak counters, and gamification of any kind.
