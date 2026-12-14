import {
  type CalendarDate,
  monthStart,
  type Tag,
  type Tracker,
  type TrackerTag,
  tagPath,
} from '@bounce/shared';
import { Check, ChevronDown, X } from 'lucide-react';
import { type ReactNode, useId, useMemo, useState } from 'react';
import { targetText } from '@/components/CompletionHistory/CompletionHistory';
import { HistoryCalendar } from '@/components/HistoryCalendar/HistoryCalendar';
import { TagBadge } from '@/components/TagBadge/TagBadge';
import { TagIcon } from '@/components/TagIcon/TagIcon';
import { TagTree } from '@/components/TagTree/TagTree';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { formatTime } from '@/lib/clock';
import { haptics } from '@/lib/haptics';
import {
  dayCounts,
  entryCount,
  filterByDay,
  filterByTracker,
  groupByDay,
  type HistoryEntry,
  type HistoryFilter,
  monthSpan,
  NO_FILTER,
  trackersTagged,
} from '@/lib/history';
import { fullDate, shortDate } from '@/lib/trackerText';
import { cn } from '@/lib/utils';

/**
 * Entries the log shows at first and adds on each Show more, so years of history draw a page
 * at a time rather than thousands of rows.
 */
export const LOG_PAGE = 30;

export interface InsightsHistoryProps {
  /** Every tracker's entries, newest first (`historyEntries`). */
  entries: readonly HistoryEntry[];
  tags: readonly Tag[];
  trackerTags: readonly TrackerTag[];
  today: CalendarDate;
  onSelectTracker: (trackerId: string) => void;
}

/**
 * History in Insights: a month calendar of the days anything was done, and the log of every
 * entry across trackers, newest first, filtered by a tag's subtree, a tracker and a day picked on
 * the calendar. An entry opens its tracker.
 */
export function InsightsHistory({
  entries,
  tags,
  trackerTags,
  today,
  onSelectTracker,
}: InsightsHistoryProps) {
  const [filter, setFilter] = useState<HistoryFilter>(NO_FILTER);
  // The month of the newest entry, which is today's but after a quiet spell.
  const [month, setMonth] = useState(() => monthStart(entries[0]?.row.completedOn ?? today));
  const [shown, setShown] = useState(LOG_PAGE);

  // A filter's tag may have been deleted, as may its tracker, since it was picked.
  const tag = filter.tagId === null ? null : (tags.find(({ id }) => id === filter.tagId) ?? null);
  const trackers = useMemo(() => trackersOf(entries), [entries]);
  const tracker =
    filter.trackerId === null ? null : (trackers.find(({ id }) => id === filter.trackerId) ?? null);
  const tagged = useMemo(
    () => (tag ? trackersTagged(tags, trackers, trackerTags, tag.id) : null),
    [tag, tags, trackers, trackerTags],
  );
  const kept = useMemo(
    () =>
      filterByTracker(entries, { tagId: tag?.id ?? null, trackerId: tracker?.id ?? null }, tagged),
    [entries, tag, tracker, tagged],
  );
  const counts = useMemo(() => dayCounts(kept), [kept]);
  const span = useMemo(() => monthSpan(kept), [kept]);
  const log = useMemo(() => filterByDay(kept, filter.day), [kept, filter.day]);
  const days = useMemo(() => groupByDay(log.slice(0, shown)), [log, shown]);
  const choices = tagged ? trackers.filter(({ id }) => tagged.has(id)) : trackers;
  const filtered = tag !== null || tracker !== null || filter.day !== null;

  /** A new tag or tracker shows the month of the newest entry it keeps, from the top. */
  function refilter(next: HistoryFilter) {
    setFilter(next);
    setShown(LOG_PAGE);
    if (next.day !== null) return;
    const nextTagged = next.tagId ? trackersTagged(tags, trackers, trackerTags, next.tagId) : null;
    const newest = filterByTracker(entries, next, nextTagged)[0];
    setMonth(monthStart(newest?.row.completedOn ?? today));
  }

  function pickTag(id: string | null) {
    haptics.selection();
    const keepsTracker =
      id === null ||
      filter.trackerId === null ||
      trackersTagged(tags, trackers, trackerTags, id).has(filter.trackerId);
    refilter({
      tagId: id,
      trackerId: keepsTracker ? filter.trackerId : null,
      day: null,
    });
  }

  function pickTracker(id: string | null) {
    haptics.selection();
    refilter({ ...filter, trackerId: id, day: null });
  }

  return (
    <div className="flex flex-col gap-3">
      <fieldset className="flex min-w-0 flex-wrap items-center gap-2 px-1">
        <legend className="sr-only">Filters</legend>
        <TagFilter tags={tags} tag={tag} onPick={pickTag} />
        <TrackerFilter trackers={choices} tracker={tracker} onPick={pickTracker} />
        {filtered && (
          <Button
            variant="ghost"
            className="h-11"
            onClick={() => {
              haptics.selection();
              refilter(NO_FILTER);
            }}
          >
            <X aria-hidden />
            Clear filters
          </Button>
        )}
      </fieldset>

      <div className="grid @3xl:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] items-start gap-3">
        <div className="rounded-[1.375rem] border border-border/70 bg-card px-3 pt-2 pb-3">
          <HistoryCalendar
            counts={counts}
            today={today}
            month={month}
            onMonthChange={setMonth}
            firstMonth={span.oldest}
            selected={filter.day}
            describe={entryCount}
            onSelectDay={(date) => {
              setShown(LOG_PAGE);
              setFilter({ ...filter, day: filter.day === date ? null : date });
            }}
          />
        </div>

        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex min-h-11 flex-wrap items-center gap-x-2 px-1">
            <p aria-live="polite" className="text-muted-foreground text-sm">
              {filter.day === null
                ? entryCount(log.length)
                : `${entryCount(log.length)} on ${fullDate(filter.day)}`}
            </p>
            {filter.day !== null && (
              <Button
                variant="ghost"
                className="h-11"
                onClick={() => {
                  haptics.selection();
                  setShown(LOG_PAGE);
                  setFilter({ ...filter, day: null });
                }}
              >
                Every day
              </Button>
            )}
          </div>
          {log.length === 0 ? (
            <p className="rounded-[1.375rem] border border-border/70 border-dashed px-5 py-4 text-muted-foreground text-sm">
              Nothing done matches these filters.
            </p>
          ) : (
            <ol aria-label="Log" className="flex flex-col gap-3">
              {days.map(({ date, entries: onDay }) => (
                <li key={date}>
                  <DayGroup date={date} today={today}>
                    {onDay.map((entry) => (
                      <li key={entry.row.id} className="border-border/70 not-first:border-t">
                        <LogEntry
                          entry={entry}
                          tags={tags}
                          today={today}
                          onSelectTracker={onSelectTracker}
                        />
                      </li>
                    ))}
                  </DayGroup>
                </li>
              ))}
            </ol>
          )}
          {log.length > shown && (
            <Button
              variant="ghost"
              className="h-11 self-start"
              onClick={() => setShown((count) => count + LOG_PAGE)}
            >
              Show {Math.min(LOG_PAGE, log.length - shown)} more of {log.length - shown}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

/** The trackers with entries, by name. */
function trackersOf(entries: readonly HistoryEntry[]) {
  const found = new Map<string, Tracker>();
  for (const { tracker } of entries) found.set(tracker.id, tracker);
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
}

function DayGroup({
  date,
  today,
  children,
}: {
  date: CalendarDate;
  today: CalendarDate;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-1">
      <h3 id={id} className="px-1 font-medium text-muted-foreground text-xs">
        <time dateTime={date} title={fullDate(date)}>
          {shortDate(date, today)}
        </time>
        <span className="sr-only">, {fullDate(date)}</span>
      </h3>
      <ul className="flex flex-col overflow-hidden rounded-[1.375rem] border border-border/70 bg-card">
        {children}
      </ul>
    </section>
  );
}

function LogEntry({
  entry: { row, tracker, duplicate },
  tags,
  today,
  onSelectTracker,
}: {
  entry: HistoryEntry;
  tags: readonly Tag[];
  today: CalendarDate;
  onSelectTracker: (trackerId: string) => void;
}) {
  const time = row.timeKnown ? formatTime(new Date(row.completedAt), row.zone) : null;
  const target = targetText(row, duplicate, today, tracker.scheduleType === 'usage');
  const primary = tracker.primaryTagId
    ? tags.find(({ id }) => id === tracker.primaryTagId)
    : undefined;
  return (
    <button
      type="button"
      data-entry={tracker.name}
      onClick={() => {
        haptics.selection();
        onSelectTracker(tracker.id);
      }}
      className="flex min-h-11 w-full cursor-pointer flex-col items-start gap-1 px-4 py-3 text-left text-sm outline-none transition-colors hover:bg-foreground/[0.04] focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset"
    >
      <span className="flex w-full min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="min-w-0 break-words font-semibold">{tracker.name}</span>
        {time && <span className="text-muted-foreground tabular-nums">{time}</span>}
        {primary && (
          <span className="ml-auto max-w-full self-center">
            <TagBadge tag={primary} tags={tags} primary interactive={false} flat />
          </span>
        )}
      </span>
      {target && <span className="text-muted-foreground text-xs">{target}</span>}
      {row.note && <span className="break-words">{row.note}</span>}
    </button>
  );
}

const trigger =
  'inline-flex h-11 min-w-0 max-w-full cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-4 text-sm outline-none transition-colors hover:bg-foreground/[0.04] focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[state=open]:bg-foreground/[0.06]';
const option =
  'flex min-h-11 w-full min-w-0 cursor-pointer items-center gap-2 rounded-xl px-2 text-left text-sm outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring';

/** Picks one tag, whose whole subtree the log keeps. */
function TagFilter({
  tags,
  tag,
  onPick,
}: {
  tags: readonly Tag[];
  tag: Tag | null;
  onPick: (id: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  if (tags.length === 0) return null;
  const root = tag ? (tagPath(tags, tag.id)[0] ?? tag) : null;
  const pick = (id: string | null) => {
    setOpen(false);
    onPick(id);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger className={cn(trigger, tag && 'border-foreground/30')}>
        <span className="text-muted-foreground">Tag</span>
        {root && (
          <span
            data-color={root.color ?? undefined}
            className={root.color ? 'text-tint-accent' : 'text-muted-foreground'}
          >
            <TagIcon name={root.icon} className="size-4" />
          </span>
        )}
        <span className="min-w-0 truncate font-medium">{tag ? tag.name : 'All'}</span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        aria-label="Filter by tag"
        className="flex max-h-[min(28rem,70dvh)] w-[min(20rem,calc(100vw-2rem))] flex-col"
      >
        <button
          type="button"
          aria-pressed={tag === null}
          onClick={() => pick(null)}
          className={option}
        >
          <span className="flex-1">All tags</span>
          {tag === null && <Check className="size-4" aria-hidden />}
        </button>
        <TagTree
          tags={tags}
          className="min-h-0 flex-1"
          renderTag={(each, path) => {
            const label = path.map(({ name }) => name).join(' / ');
            const eachRoot = path[0] ?? each;
            const picked = each.id === tag?.id;
            return (
              <button
                type="button"
                aria-label={label}
                aria-pressed={picked}
                onClick={() => pick(each.id)}
                className={option}
              >
                <span
                  data-color={eachRoot.color ?? undefined}
                  className={eachRoot.color ? 'text-tint-accent' : 'text-muted-foreground'}
                >
                  <TagIcon name={eachRoot.icon} className="size-4" />
                </span>
                <span className="min-w-0 flex-1 truncate">{each.name}</span>
                {picked && <Check className="size-4 shrink-0" aria-hidden />}
              </button>
            );
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

/** Picks one of the trackers with entries. */
function TrackerFilter({
  trackers,
  tracker,
  onPick,
}: {
  trackers: readonly Tracker[];
  tracker: Tracker | null;
  onPick: (id: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const pick = (id: string | null) => {
    setOpen(false);
    onPick(id);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger className={cn(trigger, tracker && 'border-foreground/30')}>
        <span className="text-muted-foreground">Tracker</span>
        <span className="min-w-0 truncate font-medium">{tracker ? tracker.name : 'All'}</span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        aria-label="Filter by tracker"
        className="flex max-h-[min(28rem,70dvh)] w-[min(20rem,calc(100vw-2rem))] flex-col overflow-y-auto"
      >
        <button
          type="button"
          aria-pressed={tracker === null}
          onClick={() => pick(null)}
          className={option}
        >
          <span className="flex-1">All trackers</span>
          {tracker === null && <Check className="size-4" aria-hidden />}
        </button>
        {trackers.map((each) => (
          <button
            key={each.id}
            type="button"
            aria-pressed={each.id === tracker?.id}
            onClick={() => pick(each.id)}
            className={option}
          >
            <span className="min-w-0 flex-1 break-words">{each.name}</span>
            {each.id === tracker?.id && <Check className="size-4 shrink-0" aria-hidden />}
          </button>
        ))}
      </PopoverContent>
    </Popover>
  );
}
