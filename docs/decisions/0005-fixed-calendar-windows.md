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
| Not set | Opens when `P` is satisfied. | Opens on `D`, which is when `P` ends. |
| Set | Opens on `D - earlyDays`. | Opens on `D - earlyDays`, or the day after `P`'s late window if that is later. |

A window that is set only narrows the default. The first tracked occurrence has no `P`: its
early window is open from `startsOn`, or from `D - earlyDays` when that is set.

**The active occurrence** on a date is the earliest unsatisfied one that has not been passed
over. An unsatisfied occurrence is passed over when the next one's early window opens.

**A tap:**

| Date of the tap | `due_on` | `outside_window` |
| --- | --- | --- |
| Before the active occurrence's early window | null: logged, satisfies nothing | true |
| Inside its windows | `D` | false |
| After its late window, before the next early window opens | `D` | true |
| Before `startsOn` | null | false |

Satisfied means some completion has that `due_on`, flagged or not. A tap dated in the past is
judged on its own date, using only earlier completions.

**Between the late window and the next early window the tracker shows "Missed Dec 1".** It
stays in Needs Bounce, and its severity keeps growing.

**Misses are derived.** An occurrence that was passed over unsatisfied is a miss. No job
writes one.

### Example

Monthly on the 1st, `earlyDays` 10, `lateDays` 5. November 1 was satisfied.

| Date | State | A tap |
| --- | --- | --- |
| Nov 15 | Fresh, due Dec 1 | Logged, satisfies nothing |
| Nov 21 | Early window opens | Satisfies Dec 1 |
| Dec 4 | 3d overdue | Satisfies Dec 1 |
| Dec 7 | Missed Dec 1 | Satisfies Dec 1, flagged |
| Dec 22 | Jan 1's early window opens; Dec 1 is a miss | Satisfies Jan 1 |

## Consequences

- With both defaults there is no Missed state. The tracker is overdue until the next
  occurrence arrives and is then due today; the miss appears only in history.
- With the default early window, taps on two different days satisfy two occurrences in a row.
  Undo corrects a tap that was not meant. On one date the second is a duplicate.
- Once a tightened early window opens, a tracker that was Missed can read Fresh until its
  lead window starts.
