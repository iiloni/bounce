# One tracker: where the code is

A map of the new tracker form, and a tracker's view with its notes and history. [The
index](README.md) says how paths are shortened.

Behavior: `docs/spec.md`, "Completion". Decisions: ADR 0008 (the view and the form) and ADR 0004
(completions).

## The new tracker form

The dock has New tracker, which opens the tracker form (`TrackerForm`) on a page of its own,
`/trackers/new`, one step at a time: a name, a schedule of any type (the common intervals as
pills, Other for any, a usage counter's count, or No schedule) and Last Done, beside a live
preview of the tracker's card (`TrackerPreview`), which wears its primary tag's color as the
form's chosen options do. Under Last Done, Tags, Duration & energy and Timing & Severity open the
optional details, one group at a time, with secondary tags and a primary tag that can be made in
place. On a phone the dock carries the form's Cancel or Back and its step dots in place of the
tabs, and New tracker widens into Next and then Create (`lib/trackerFormDock.ts`); a desktop has
them under the step. Enter moves on, Escape goes back a step and Ctrl or Cmd+Enter creates from
any step. Leaving a form with anything in it does not ask: a toast says it was discarded, with
Undo to carry on where it was (`TrackerFormPage`). Every field is shared with the tracker view's
panels (`TrackerFields`).

## Tracker detail

Tracker detail (`openTrackerDetail`, `TrackerDetailHost`), opened by a tap on a tracker's card or
an entry in Insights, is one view in two places: in a pane beside the page where the screen splits
(`DetailPane`, `lib/splitView.ts`, at least 672 × 480 px), where the page stays usable and glides
to its new place with the pane, its cards reflowing, and over the whole screen on a phone, Catch's
open note, where the page below is inert. On a phone it grows out of the card it opened from and
shrinks back into it (`lib/trackerTransition.ts`), and the main dock turns into its own in the
same glass, as Catch's turns to a note's: the tabs give way to its actions and New tracker widens
into Bounce; in the pane another tracker fades in over the last. It is in the address as
`?tracker=<id>` on any page (`lib/trackerView.ts`), so Back, Escape, Close or the page's own tab
close it, the dock's other tabs keep it open beside the next page, a reload keeps it and a
notification's link opens it; the page keeps its scroll. Its details sit beside its notes and
history where the view is wide enough (a container query). It wears its primary tag's color, has
Catch's glass toolbars at the top with Close and Delete, and shows the name, changed where it
stands (`TrackerTitle`), the status and due-line meter, and the details (`TrackerFacts`) on cards,
with Due and Last done as far off as they are (`relativeDate`), whose schedule, duration and
energy, and Timing & Severity each open their fields in a panel of the dock (`TrackerSectionForm`,
the new tracker form's fields; `/trackers/<id>/edit` redirects to the view), each with Close in
its corner, in the dock's glass, its chosen options in the tracker's color as Catch's reminder
panel's are in its note's (`chosen-tint`); Timing & Severity explains its fields behind a help
toggle (`TimingHelp`). The view waits for the home, as Pulse does, since Bounce writes to it.

## The view's dock

The view has a dock of its own (`TrackerDock`, Catch's note toolbar) at the foot of the pane, or
in place of the phone's while it covers the screen. It has Tags, Reminders and Log past date, each
growing a panel upward out of the dock, and Bounce where the main dock keeps New tracker; a
deleted tracker's dock only restores it. What it does offers Undo in a toast.

## Notes

A tracker's notes (`TrackerNotes`) are drawn by `DescriptionPreview`, with Add notes when there
are none, and edited in Throw's BlockNote editor narrowed to text (`DescriptionEditor`: headings,
paragraphs, lists, checklists, bold, italic, underline, strikethrough and links; no code blocks,
so no Shiki), whose chunk `LazyDescriptionEditor` loads only once editing starts, with
`FormattingBar` above it. `lib/notes.ts` reads any stored notes, plain text and unknown blocks
included, into what both draw. Each change is a draft on the device (`lib/noteDrafts.ts`) until
Done, Escape or closing the tracker saves the notes alone (`saveNotes`); a draft left by a reload
opens again, with its tracker. The build fails if a file outgrows what the service worker
precaches (`vite.config.ts`), so notes edit offline.

## History and past dates

A tracker's history (`CompletionHistory`) is a month calendar of the days done and a log of each
entry with its target, drift in words and note. Log past date and an entry's correction share one
form (`CompletionForm`): a date, an optional time of day and a note (and, logging a usage counter,
whether it was used once or bounced), and the entry's removal, whose Undo restores it
(`restoreCompletion`). The view's dock shows it in a panel, and Pulse's cards in a sheet
(`CompletionSheet`).
