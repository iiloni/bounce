import {
  type CalendarDate,
  type Completion,
  hasDueDates,
  type Reminder,
  type Tracker,
} from '@bounce/shared';
import { Bell, ChevronRight, Repeat } from 'lucide-react';
import { formatTimeOfDay, useHour12 } from '@/lib/clock';
import {
  dayText,
  dueReminderText,
  engineReminder,
  onceInZone,
  pausedText,
  reminderRing,
  ringText,
} from '@/lib/reminderText';
import { cn } from '@/lib/utils';

interface Props {
  reminder: Reminder;
  tracker: Tracker;
  completions: readonly Completion[];
  /** The tracker's due date, which a `due` reminder with nothing ahead waits for. */
  dueOn: CalendarDate | null;
  zone: string;
  today: CalendarDate;
  now: Date;
  onOpen: () => void;
}

/** What a reminder is set to, in words, on the home's clock. */
export function reminderSetText(reminder: Reminder, zone: string, today: CalendarDate) {
  if (reminder.kind === 'due') return dueReminderText(reminder);
  const { date, time } = onceInZone(reminder, zone);
  return `${dayText(date, today)} ${formatTimeOfDay(time)}`;
}

/**
 * One of a tracker's reminders in its detail: what it is set to and when it rings next, as the
 * server works it out. A one-off with nothing left to ring for is struck through until it is
 * moved or removed, and one before each due date of a tracker that no longer has a schedule is
 * paused. A tap opens it.
 */
export function ReminderChip({
  reminder,
  tracker,
  completions,
  dueOn,
  zone,
  today,
  now,
  onOpen,
}: Props) {
  // Redraws the times below when the clock setting changes.
  useHour12();
  const ring = reminderRing(engineReminder(reminder), tracker, completions, zone, now);
  const snoozed =
    reminder.snoozedUntil !== null && new Date(reminder.snoozedUntil) > now
      ? new Date(reminder.snoozedUntil)
      : null;
  const spent = reminder.kind === 'once' && ring === null;
  // Left from a schedule the tracker no longer has: it waits, quietly, to be removed or for one.
  const paused = reminder.kind === 'due' && !hasDueDates(tracker);
  const set = reminderSetText(reminder, zone, today);
  const next =
    snoozed && ring?.at.getTime() === snoozed.getTime()
      ? `Snoozed until ${ringText(snoozed, zone, today)}`
      : ring
        ? reminder.kind === 'once'
          ? 'Just once'
          : `Next ${ringText(ring.at, zone, today)}`
        : reminder.kind === 'once'
          ? reminder.firedAt
            ? `Rang ${ringText(new Date(reminder.firedAt), zone, today)}`
            : 'Nothing left to ring for'
          : paused
            ? pausedText(tracker)
            : dueOn === null
              ? 'Rings once it has a due date'
              : 'Rings again after the next Bounce';
  const Icon = reminder.kind === 'due' ? Repeat : Bell;
  return (
    <button
      type="button"
      data-reminder-chip=""
      aria-label={`${spent ? 'Past reminder' : paused ? 'Paused reminder' : 'Reminder'}: ${set}. ${next}`}
      onClick={onOpen}
      className="flex min-h-14 w-full items-center gap-3 rounded-xl bg-foreground/[0.05] px-3 py-2 text-left outline-none transition-colors duration-200 hover:bg-foreground/[0.08] focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:ring-inset"
    >
      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <span className="flex min-w-0 flex-1 flex-col">
        <span
          className={cn(
            'truncate font-medium text-sm',
            spent && 'text-muted-foreground line-through',
            paused && 'text-muted-foreground',
          )}
        >
          {set}
        </span>
        <span className="truncate text-muted-foreground text-xs tabular-nums">{next}</span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
    </button>
  );
}
