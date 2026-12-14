import {
  type CalendarDate,
  type Completion,
  completionDrift,
  isUse,
  orderCompletions,
} from '@bounce/shared';
import { History } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import { HistoryCalendar } from '@/components/HistoryCalendar/HistoryCalendar';
import { VIEW_HEADING } from '@/components/TrackerDetail/viewSection';
import { Button } from '@/components/ui/button';
import { formatTime } from '@/lib/clock';
import { haptics } from '@/lib/haptics';
import { driftText, fullDate, shortDate } from '@/lib/trackerText';
import { cn } from '@/lib/utils';

/** Entries shown before Show all, so a long history does not bury the rest of the detail. */
export const HISTORY_PAGE = 10;

interface Props {
  completions: readonly Completion[];
  today: CalendarDate;
  /** The tracker's due date, which the calendar rings. */
  dueOn: CalendarDate | null;
  /** Offers Log past date beside the heading, where nothing else does. */
  onLogPast?: () => void;
  onEdit: (completionId: string) => void;
  /** A usage tracker's, whose Bounces start its count again. */
  counted?: boolean;
}

interface Entry {
  row: Completion;
  duplicate: boolean;
}

/**
 * A tracker's own history: a month calendar of the days it was done, and the log of each entry
 * with its target and how it stood to it, newest first. A use says so, and is no other entry's
 * duplicate. An entry opens to be corrected.
 */
export function CompletionHistory({
  completions,
  today,
  dueOn,
  onLogPast,
  onEdit,
  counted = false,
}: Props) {
  const entries = useMemo<Entry[]>(() => {
    const ordered = orderCompletions(
      completions.map((row) => ({ ...row, completedAt: new Date(row.completedAt), row })),
    );
    // Order them all, but find duplicates among what was done: a use on a date is not the date
    // done again.
    const seen = new Set<CalendarDate>();
    return ordered
      .map(({ completion: { row } }) => {
        if (isUse(row)) return { row, duplicate: false };
        const duplicate = seen.has(row.completedOn);
        seen.add(row.completedOn);
        return { row, duplicate };
      })
      .reverse();
  }, [completions]);
  const [all, setAll] = useState(false);
  const shown = all ? entries : entries.slice(0, HISTORY_PAGE);
  const heading = useId();

  return (
    <section aria-labelledby={heading} className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <h2 id={heading} className={cn(VIEW_HEADING, 'flex min-h-11 flex-1 items-center')}>
          History
        </h2>
        {onLogPast && (
          <Button variant="outline" className="h-11" onClick={onLogPast}>
            <History aria-hidden />
            Log past date
          </Button>
        )}
      </div>

      <Calendar entries={entries} today={today} dueOn={dueOn} onEdit={onEdit} />

      {entries.length === 0 ? (
        <p className="text-muted-foreground text-sm">Nothing logged yet.</p>
      ) : (
        <ol aria-label="Entries" className="flex flex-col divide-y divide-border/70">
          {shown.map((entry) => (
            <li key={entry.row.id}>
              <HistoryEntry entry={entry} today={today} counted={counted} onEdit={onEdit} />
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

/**
 * "Due Nov 1 · 2 days after due", "Outside the window", or what it was, plainly. A use says it is
 * one, and a usage tracker's Bounce that its count started again.
 */
export function targetText(
  row: Completion,
  duplicate: boolean,
  today: CalendarDate,
  counted = false,
) {
  if (isUse(row)) return 'Use';
  if (row.initial) return `Last ${counted ? 'bounced' : 'done'}, entered with the tracker`;
  // One from a dated schedule it had still says what it was for.
  if (counted && row.dueOn === null && !row.outsideWindow)
    return ['Bounced, the count started again', duplicate && 'Also logged that day']
      .filter(Boolean)
      .join(' · ');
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
  counted,
  onEdit,
}: {
  entry: Entry;
  today: CalendarDate;
  counted: boolean;
  onEdit: (completionId: string) => void;
}) {
  const time = row.timeKnown ? formatTime(new Date(row.completedAt), row.zone) : null;
  const target = targetText(row, duplicate, today, counted);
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

/** The days of the tracker's entries, each opening its latest one. */
function Calendar({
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
  const { latest, counts } = useMemo(() => {
    const latest = new Map<CalendarDate, Completion>();
    const counts = new Map<CalendarDate, number>();
    // Newest first, so the first seen on a date is its latest.
    for (const { row } of entries) {
      if (!latest.has(row.completedOn)) latest.set(row.completedOn, row);
      counts.set(row.completedOn, (counts.get(row.completedOn) ?? 0) + 1);
    }
    return { latest, counts };
  }, [entries]);
  return (
    <HistoryCalendar
      counts={counts}
      today={today}
      dueOn={dueOn}
      onSelectDay={(date) => {
        const entry = latest.get(date);
        if (entry) onEdit(entry.id);
      }}
    />
  );
}
