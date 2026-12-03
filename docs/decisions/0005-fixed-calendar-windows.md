# 0005: Fixed-calendar windows

Status: accepted (2026-11-29)

## Context

A calendar tracker's occurrences come whether or not the last one was done. A tap has to be
matched to one of them, and some chores can be done only so early or so late.

## Decisions

Take consecutive occurrences `P`, `D` and `N`. All times are whole dates, and windows include
both ends.

**Late window.** It ends the day before `N`. With `lateDays` set it ends at
`D + lateDays` if that is sooner. Zero means it cannot be late.

**Early window.**

| `earlyDays` | `P` satisfied | `P` not satisfied |
| --- | --- | --- |
| Not set | Opens halfway to `D` (below). | Opens on `D`, which is when `P` ends. |
| Set | Opens on `D - earlyDays`. | Opens on `D - earlyDays`, or the day after `P`'s late window if that is later. |

A `lateDays` that is set only narrows the default. `earlyDays` replaces it, so a large one can
open `D` sooner than halfway. The first tracked occurrence has no `P`: its early window is
open from `startsOn`, or from `D - earlyDays` when that is set.

**Halfway to `D`** keeps a stray tap after `P` was done from satisfying `D`. Let `M` be the
later of `P` and the date `P` was done (`completed_on`). `D` opens on
`M + ceil((D - M) / 2)`, in whole days, and never after `D`.

- Done early or on time, `M` is `P`. Done late, `M` is the date it was done, whether inside
  the late window or flagged after it.
- When several completions name `P`, the latest of their dates counts. A tap looks only at
  completions earlier than its own date.
- `D` opens at least a day after `M`. When `P` was done the day before `D`, `D` opens on `D`.

| Rule | `P`, and when it was done | `D` | Opens |
| --- | --- | --- | --- |
| Daily | Dec 1, on time | Dec 2 | Dec 2 |
| Every 2 days | Dec 1, on time | Dec 3 | Dec 2 |
| Every 2 days | Dec 1, on Dec 2 | Dec 3 | Dec 3 |
| Weekly on Sunday | Dec 6, on time | Dec 13 | Dec 10 |
| The 1st and 15th | Dec 1, on time | Dec 15 | Dec 8 |
| The 1st and 15th | Dec 15, on time | Jan 1 | Dec 24 |
| Monthly on the 1st | Dec 1, on time or on Nov 25 | Jan 1 | Dec 17 |
| Monthly on the 1st | Dec 1, on Dec 20 | Jan 1 | Dec 26 |
| Monthly on the 1st | Dec 1, on Dec 31 | Jan 1 | Jan 1 |
| Monthly on the 1st | Feb 1, on time | Mar 1 | Feb 15 (Feb 16 in a leap year) |
| Monthly on the 31st | Jan 31, on time | Feb 28 | Feb 14 |

These dates, and those in the examples, run from November 2026.

**The active occurrence** on a date is the earliest unsatisfied one that has not been passed
over. An unsatisfied occurrence is passed over when the next one's early window opens.

**A tap:**

| Date of the tap | `due_on` | `outside_window` |
| --- | --- | --- |
| Before the active occurrence's early window, set or default | null: logged, satisfies nothing | true |
| Inside its windows | `D` | false |
| After its late window, before the next early window opens | `D` | true |
| Before `startsOn` | null | false |

Satisfied means some completion has that `due_on`, flagged or not. A tap dated in the past is
judged on its own date, using only earlier completions.

**A tap that satisfies nothing** is logged, and the app says which date is still due ("Logged.
Jan 1 is still due."), with Undo. It is not blocked and asks nothing, and it plays no reset.
The date named is the tracker's due date now, also for a backdated tap. The card keeps its
status, section and indicator, except that a never-logged tracker now counts as logged. An
early window that is not open yet does not change how a card reads: after a late completion,
or with a long lead, "Due in 2d" can come before it.

**Later changes.** Undo, edits, backdated taps and offline taps recompute `due_on` as
[0004](0004-completions-and-conflicts.md) says, and the window follows what is stored:

- When the completion of `P` is undone, the next completion is judged again. A stray tap on
  Dec 3 then satisfies Dec 1. With no other completion `P` is unsatisfied: it is due or overdue
  again if `D` is still ahead, and `D` opens on `D`.
- When it moves from Dec 1 to Dec 20, Jan 1 opens on Dec 26, and a completion on Dec 24 that
  had satisfied Jan 1 is logged only.
- When taps on Dec 1 and Dec 3 arrive in the other order, Dec 3 first satisfies Dec 1. Once
  Dec 1 arrives, Dec 3 satisfies nothing.
- When Dec 1 was done on Dec 20 and a tap dated Dec 3 is added, Dec 3 satisfies Dec 1 and
  Jan 1 opens on Dec 18. The one on Dec 20 then satisfies Jan 1.
- Only the next completion is judged again; after a date edit, the next one in its new place.
  A later one can keep null though the window now opens before it, and its occurrence stays
  due. It can also keep an occurrence that now opens after it.

**Between the late window and the next early window the tracker shows "Missed Dec 1".** It
stays in Needs Bounce, and its severity keeps growing.

**Misses are derived.** An occurrence that was passed over unsatisfied is a miss. No job
writes one.

**The Missed line.** While the occurrence just before the active one is a miss, "Missed Dec 1"
stands on the line below the card's status. It applies with any windows and to never-logged
trackers.

- The status, severity, meter, rank and Home Freshness % stay the active occurrence's own. On
  Jan 1 the tracker is "Due today" with severity 0, and from Jan 2 it is overdue as usual.
- After several misses in a row it names the latest. While the status itself says "Missed",
  that is the latest and the line is not shown.
- It goes with the next completion that satisfies an occurrence, also one on `D` itself, and
  comes back if that is undone. The passed-over occurrence stays a miss in history.
- A backdated tap that satisfies the missed occurrence removes the miss and the line. A tap
  that satisfies nothing leaves both.
- Occurrences before `startsOn` are not tracked, so a rule change ends it.

### Example: default windows

Monthly on the 1st. November 1 was done on time.

| Date | State | A tap |
| --- | --- | --- |
| Nov 16 | Dec 1's early window opens | Satisfies Dec 1 |
| Dec 1 | Due today | Satisfies Dec 1 |

Done on Dec 1:

| Date | State | A tap |
| --- | --- | --- |
| Dec 3 | Fresh, due Jan 1 | Logged, satisfies nothing: Jan 1 is still due |
| Dec 17 | Jan 1's early window opens | Satisfies Jan 1 |

Done late, on Dec 29:

| Date | State | A tap |
| --- | --- | --- |
| Dec 30 | Due in 2d | Logged, satisfies nothing: Jan 1 is still due |
| Dec 31 | Jan 1's early window opens | Satisfies Jan 1 |

Not done:

| Date | State | A tap |
| --- | --- | --- |
| Dec 31 | 30d overdue | Satisfies Dec 1; Jan 1 then opens on Jan 1 |
| Jan 1 | Due today; "Missed Dec 1" below | Satisfies Jan 1; the line goes |
| Jan 4 | 3d overdue; "Missed Dec 1" below | Satisfies Jan 1; the line goes |
| Feb 1 | Due today; "Missed Jan 1" below | Satisfies Feb 1; the line goes |

### Example: set windows

Monthly on the 1st, `earlyDays` 10, `lateDays` 5. November 1 was satisfied.

| Date | State | A tap |
| --- | --- | --- |
| Nov 15 | Fresh, due Dec 1 | Logged, satisfies nothing |
| Nov 21 | Early window opens | Satisfies Dec 1 |
| Dec 4 | 3d overdue | Satisfies Dec 1 |
| Dec 7 | Missed Dec 1 | Satisfies Dec 1, flagged |
| Dec 22 | Jan 1's early window opens; fresh, "Missed Dec 1" below | Satisfies Jan 1 |

## Consequences

- With both defaults there is no Missed state. The tracker is overdue until the next
  occurrence arrives and is then due today, with the miss on the line below.
- With the default early window, taps on two different days satisfy two occurrences in a row
  only when the second is at least halfway to its due date. Undo corrects a tap that was not
  meant. On one date the second is a duplicate.
- Doing the chore before halfway cannot count for the next occurrence. Setting `earlyDays`
  allows it.
- Once a set early window opens, a tracker that was Missed can read Fresh until its lead
  window starts. The Missed line stays.
- The first tracked occurrence has no `P` to measure from. A tracker created on Dec 2 with Last
  Done Dec 1, or one whose rule changed that day, counts a tap on Dec 3 for Jan 1.
