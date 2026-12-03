import {
  addDays,
  addMonths,
  type CalendarDate,
  type Completion,
  completionDrift,
  daysInMonth,
  monthStart,
  orderCompletions,
  partsOf,
  weekdayOf,
} from '@bounce/shared';
import { ChevronLeft, ChevronRight, History } from 'lucide-react';
import { type ReactNode, useId, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { formatTime } from '@/lib/clock';
import { haptics } from '@/lib/haptics';
import { driftText, fullDate, shortDate, WEEKDAYS_SHORT } from '@/lib/trackerText';
import { cn } from '@/lib/utils';

/** Entries shown before Show all, so a long history does not bury the rest of the detail. */
export const HISTORY_PAGE = 10;

interface Props {
  completions: readonly Completion[];
  today: CalendarDate;
  /** The tracker's due date, which the calendar rings. */
  dueOn: CalendarDate | null;
  onLogPast: () => void;
  onEdit: (completionId: string) => void;
  /** What a change here did, with Undo, under the heading. */
  notice?: ReactNode;
}

interface Entry {
  row: Completion;
  duplicate: boolean;
}

/**
 * A tracker's own history: a month calendar of the days it was done, and the log of each entry
 * with its target and how it stood to it, newest first. An entry opens to be corrected.
 */
export function CompletionHistory({ completions, today, dueOn, onLogPast, onEdit, notice }: Props) {
  const entries = useMemo<Entry[]>(
    () =>
      orderCompletions(
        completions.map((row) => ({ ...row, completedAt: new Date(row.completedAt), row })),
      )
        .map(({ completion, duplicate }) => ({ row: completion.row, duplicate }))
        .reverse(),
    [completions],
  );
  const [all, setAll] = useState(false);
  const shown = all ? entries : entries.slice(0, HISTORY_PAGE);
  const heading = useId();

  return (
    <section aria-labelledby={heading} className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <h3 id={heading} className="flex-1 font-semibold text-base">
          History
        </h3>
        <Button variant="outline" className="h-11" onClick={onLogPast}>
          <History aria-hidden />
          Log past date
        </Button>
      </div>
      <div aria-live="polite" className="empty:hidden">
        {notice}
      </div>

      <HistoryCalendar entries={entries} today={today} dueOn={dueOn} onEdit={onEdit} />

      {entries.length === 0 ? (
        <p className="text-muted-foreground text-sm">Nothing logged yet.</p>
      ) : (
        <ol aria-label="Entries" className="flex flex-col divide-y divide-border/70">
          {shown.map((entry) => (
            <li key={entry.row.id}>
              <HistoryEntry entry={entry} today={today} onEdit={onEdit} />
            </li>
          ))}
        </ol>
      )}
      {!all && entries.length > HISTORY_PAGE && (
        <Button variant="ghost" className="h-11 self-start" onClick={() => setAll(true)}>
          Show all {entries.length}
        </Button>
      )}
    </section>
  );
}

/** "Due Nov 1 · 2 days after due", "Outside the window", or what it was, plainly. */
export function targetText(row: Completion, duplicate: boolean, today: CalendarDate) {
  if (row.initial) return 'Last done, entered with the tracker';
  const parts = [
    row.dueOn && `Due ${shortDate(row.dueOn, today)}`,
    driftText(completionDrift(row)),
    row.outsideWindow && 'Outside the window',
    duplicate && 'Also logged that day',
  ];
  return parts.filter(Boolean).join(' · ');
}

function HistoryEntry({
  entry: { row, duplicate },
  today,
  onEdit,
}: {
  entry: Entry;
  today: CalendarDate;
  onEdit: (completionId: string) => void;
}) {
  const time = row.timeKnown ? formatTime(new Date(row.completedAt), row.zone) : null;
  const target = targetText(row, duplicate, today);
  return (
    <button
      type="button"
      onClick={() => {
        haptics.selection();
        onEdit(row.id);
      }}
      aria-label={`Entry for ${fullDate(row.completedOn)}`}
      className="-mx-2 flex min-h-11 w-[calc(100%+1rem)] cursor-pointer flex-col items-start gap-0.5 rounded-lg px-2 py-2.5 text-left text-sm outline-none transition-colors hover:bg-foreground/[0.04] focus-visible:ring-[3px] focus-visible:ring-ring/50"
    >
      <span className="flex items-baseline gap-1.5">
        <time dateTime={row.completedOn} className="font-medium">
          {shortDate(row.completedOn, today)}
        </time>
        {time && <span className="text-muted-foreground tabular-nums">{time}</span>}
      </span>
      {target && <span className="text-muted-foreground text-xs">{target}</span>}
      {row.note && <span className="break-words">{row.note}</span>}
    </button>
  );
}

const monthName = new Intl.DateTimeFormat(undefined, {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/** The days of a month that have entries, each opening its latest one. */
function HistoryCalendar({
  entries,
  today,
  dueOn,
  onEdit,
}: {
  entries: Entry[];
  today: CalendarDate;
  dueOn: CalendarDate | null;
  onEdit: (completionId: string) => void;
}) {
  const [month, setMonth] = useState(() => monthStart(today));
  const latest = useMemo(() => {
    const byDate = new Map<CalendarDate, Completion>();
    // Newest first, so the first seen on a date is its latest.
    for (const { row } of entries) {
      if (!byDate.has(row.completedOn)) byDate.set(row.completedOn, row);
    }
    return byDate;
  }, [entries]);
  const { year, month: monthNumber } = partsOf(month);
  const length = daysInMonth(year, monthNumber);
  const first = weekdayOf(month);
  const move = (by: number) => {
    haptics.selection();
    setMonth(addMonths(month, by));
  };
  const arrow =
    'flex size-11 items-center justify-center rounded-xl outline-none hover:bg-foreground/[0.06] focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:ring-inset disabled:opacity-30';

  return (
    <section aria-label="Calendar" className="flex flex-col gap-1">
      <div className="flex items-center">
        <button
          type="button"
          aria-label="Previous month"
          onClick={() => move(-1)}
          className={arrow}
        >
          <ChevronLeft className="size-5" aria-hidden />
        </button>
        <p aria-live="polite" className="flex-1 text-center font-medium text-sm">
          {monthName.format(new Date(`${month}T00:00:00Z`))}
        </p>
        <button
          type="button"
          aria-label="Next month"
          disabled={month >= monthStart(today)}
          onClick={() => move(1)}
          className={arrow}
        >
          <ChevronRight className="size-5" aria-hidden />
        </button>
      </div>
      <div aria-hidden className="grid grid-cols-7 text-center text-muted-foreground text-xs">
        {WEEKDAYS_SHORT.map((name, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: weekday names may repeat in a language.
          <span key={index} className="py-1">
            {name}
          </span>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-y-0.5">
        {Array.from({ length }, (_, index) => {
          const day = index + 1;
          const date = addDays(month, index);
          const entry = latest.get(date);
          const due = date === dueOn;
          const style = day === 1 ? { gridColumnStart: first + 1 } : undefined;
          const label = [fullDate(date), entry && 'done', due && 'due'].filter(Boolean).join(', ');
          const cell = cn(
            'mx-auto flex size-11 items-center justify-center rounded-full text-sm tabular-nums',
            due && 'ring-1 ring-foreground/40 ring-inset',
            date === today && 'font-semibold',
          );
          return entry ? (
            <button
              key={date}
              type="button"
              data-date={date}
              data-done=""
              aria-label={label}
              style={style}
              onClick={() => {
                haptics.selection();
                onEdit(entry.id);
              }}
              className={cn(
                cell,
                'cursor-pointer bg-primary font-medium text-primary-foreground outline-none hover:bg-primary/90 focus-visible:ring-[3px] focus-visible:ring-ring/50',
              )}
            >
              {day}
            </button>
          ) : (
            <span
              key={date}
              data-date={date}
              aria-hidden={due ? undefined : true}
              style={style}
              className={cn(cell, date > today && 'text-muted-foreground/60')}
            >
              {due ? (
                <>
                  <span aria-hidden>{day}</span>
                  <span className="sr-only">{label}</span>
                </>
              ) : (
                day
              )}
            </span>
          );
        })}
      </div>
    </section>
  );
}
