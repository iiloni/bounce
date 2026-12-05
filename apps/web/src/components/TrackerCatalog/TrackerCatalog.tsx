import type { CalendarDate, Tracker } from '@bounce/shared';
import {
  CalendarDays,
  ChevronDown,
  Flag,
  ListChecks,
  RotateCcw,
  SearchX,
  Tag as TagMark,
  Timer,
} from 'lucide-react';
import { useReducedMotion } from 'motion/react';
import { type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { CatalogCard } from '@/components/CatalogCard/CatalogCard';
import { CatalogFilterPanel, CatalogSearchBar } from '@/components/CatalogSearch/CatalogSearch';
import { CompletionNote } from '@/components/CompletionNote/CompletionNote';
import {
  type CompletionRequest,
  CompletionSheet,
} from '@/components/CompletionSheet/CompletionSheet';
import { EmptyState } from '@/components/EmptyState/EmptyState';
import { TagIcon } from '@/components/TagIcon/TagIcon';
import { Button } from '@/components/ui/button';
import { BOUNCE_TOAST_MS, bounce } from '@/lib/bounce';
import {
  type CatalogEntry,
  type CatalogGroup,
  catalogEntries,
  facetCounts,
  filterCount,
  filterEntries,
  groupEntries,
  isFiltered,
  NO_FILTERS,
  useCatalogView,
} from '@/lib/catalog';
import { useToday } from '@/lib/clock';
import { useCompletions, useHome, useTrackers } from '@/lib/collections';
import { outcomeOf, removeCompletion } from '@/lib/completions';
import { filterPanel, filterPanelOpen } from '@/lib/filterPanel';
import { haptics } from '@/lib/haptics';
import { useLaunchScreenReady } from '@/lib/launchScreen';
import { useLocalRowsReady } from '@/lib/localRows';
import { useDesktop } from '@/lib/media';
import { resetHoldMs } from '@/lib/meter';
import { usePageSurface } from '@/lib/pageSurface';
import { shortDate } from '@/lib/pulse';
import { detailPane } from '@/lib/splitView';
import { useAwaitingSync } from '@/lib/syncStatus';
import { useTagIdsByTracker, useTags } from '@/lib/tags';
import { deleteTracker, restoreTracker } from '@/lib/trackers';
import { cn } from '@/lib/utils';

export interface TrackerCatalogProps {
  /** Opens a tracker's detail from its card. */
  onSelectTracker: (trackerId: string) => void;
}

/**
 * The Trackers catalog: every tracker, for management, as a gallery of cards in groups, with
 * search, filters and the deleted ones to restore. It follows the home's date as it changes.
 */
export function TrackerCatalog({ onSelectTracker }: TrackerCatalogProps) {
  const { home, isLoading: homeLoading } = useHome();
  const { trackers, isLoading } = useTrackers();
  const awaitingHome = useAwaitingSync(homeLoading, home ? 1 : 0);
  const awaitingTrackers = useAwaitingSync(isLoading, trackers.length);
  // With them in place the rest of the page is too.
  useLaunchScreenReady(
    useLocalRowsReady('homes', 'trackers', 'completions', 'tags', 'trackerTags') &&
      !awaitingHome &&
      !awaitingTrackers,
  );
  if (!home || awaitingTrackers) {
    return awaitingHome || awaitingTrackers ? (
      <p role="status" className="px-1 text-muted-foreground">
        Loading trackers…
      </p>
    ) : null;
  }
  return (
    <CatalogContent zone={home.timeZone} trackers={trackers} onSelectTracker={onSelectTracker} />
  );
}

/** Where a tracker's detail is, which `openTrackerDetail` names after it. */
const DETAIL_PREFIX = 'tracker:';

function CatalogContent({
  zone,
  trackers,
  onSelectTracker,
}: TrackerCatalogProps & { zone: string; trackers: Tracker[] }) {
  const { byTracker: completions } = useCompletions();
  const { byTracker: tagIds } = useTagIdsByTracker();
  const { tags } = useTags();
  const today = useToday(zone);
  const [view, changeView] = useCatalogView();
  const [search, setSearch] = useState('');
  const desktop = useDesktop();
  const detailKey = detailPane.use()?.key;
  const openId = detailKey?.startsWith(DETAIL_PREFIX)
    ? detailKey.slice(DETAIL_PREFIX.length)
    : null;

  const { active, deleted } = useMemo(
    () => catalogEntries(trackers, completions, tagIds, today),
    [trackers, completions, tagIds, today],
  );
  const shown = useMemo(
    () => filterEntries(active, view, search, tags),
    [active, view, search, tags],
  );
  const shownDeleted = useMemo(
    () => filterEntries(deleted, view, search, tags),
    [deleted, view, search, tags],
  );
  const groups = useMemo(
    () => groupEntries(shown, view.groupBy, tags),
    [shown, view.groupBy, tags],
  );
  const counts = useMemo(
    () => facetCounts(active, view, search, tags),
    [active, view, search, tags],
  );
  const filtered = isFiltered(view, tags);
  const clear = () => {
    setSearch('');
    changeView(NO_FILTERS);
  };
  // Nothing to search or filter until there are trackers.
  const searchable = trackers.length > 0;
  const panelOpen = useFilterPanel(desktop && searchable, filterCount(view, tags));
  // Closing the desktop's panel takes its search away with it; the filters stay, counted.
  useEffect(() => {
    if (desktop && !panelOpen) setSearch('');
  }, [desktop, panelOpen]);

  const [noteFor, setNoteFor] = useState<string | null>(null);
  const closeNote = useCallback(() => setNoteFor(null), []);
  const { resetting, onBounce } = useResets(setNoteFor);
  const [logging, setLogging] = useState<CompletionRequest | null>(null);
  const onLogPast = useCallback((tracker: Tracker) => {
    haptics.selection();
    setLogging({ kind: 'log', trackerId: tracker.id, trackerName: tracker.name });
  }, []);
  const closeLog = useCallback(() => setLogging(null), []);
  const logged = useCallback(
    (id: string, on: CalendarDate) => {
      const name = logging?.kind === 'log' ? logging.trackerName : '';
      toast(`Logged ${name} for ${shortDate(on, today)}`, {
        id: `log-${id}`,
        duration: BOUNCE_TOAST_MS,
        action: { label: 'Undo', onClick: () => removeCompletion(id) },
      });
    },
    [logging, today],
  );
  const onDelete = useCallback((tracker: Tracker) => {
    haptics.warning();
    deleteTracker(tracker.id);
    toast(`${tracker.name} deleted.`, {
      id: `delete-${tracker.id}`,
      action: { label: 'Undo', onClick: () => restoreTracker(tracker.id) },
    });
  }, []);

  let body: ReactNode;
  if (active.length === 0) {
    body = (
      <EmptyState icon={ListChecks} title="No trackers yet">
        Add a chore with New tracker, and it will be listed here to manage.
      </EmptyState>
    );
  } else if (shown.length === 0) {
    const searching = search.trim() !== '';
    body = (
      <EmptyState icon={SearchX} title="No trackers match">
        <span className="flex flex-col items-center gap-3">
          {`None of your trackers fits ${searching && filtered ? 'this search and these filters' : searching ? 'this search' : 'these filters'}.`}
          <Button variant="outline" onClick={clear}>
            Show all trackers
          </Button>
        </span>
      </EmptyState>
    );
  } else {
    body = groups.map((group) => (
      <GroupSection key={`${view.groupBy}:${group.key}`} group={group}>
        {group.entries.map(({ tracker, state, tagIds }) => (
          <li key={tracker.id} className="min-w-0">
            <CatalogCard
              tracker={tracker}
              state={state}
              tagIds={tagIds}
              tags={tags}
              today={today}
              resetting={resetting.has(tracker.id)}
              open={openId === tracker.id}
              onBounce={onBounce}
              onOpen={onSelectTracker}
              onLogPast={onLogPast}
              onDelete={onDelete}
            />
          </li>
        ))}
      </GroupSection>
    ));
  }

  const searchProps = {
    view,
    onChange: changeView,
    tags,
    counts,
    search,
    onSearch: setSearch,
    matching: search.trim() !== '' || filtered ? shown.length : null,
  };
  return (
    <div
      className={cn(
        '@container flex w-full flex-col gap-6',
        // On a phone the last card scrolls clear of the floating bar, and of what filters it.
        searchable && !desktop ? (filtered ? 'pb-40' : 'pb-24') : 'pb-4',
      )}
    >
      {body}
      {shownDeleted.length > 0 && (
        <DeletedSection entries={shownDeleted} onSelectTracker={onSelectTracker} />
      )}
      {searchable &&
        (desktop ? (
          <CatalogFilterPanel
            {...searchProps}
            open={panelOpen}
            onClose={() => filterPanelOpen.set(false)}
          />
        ) : (
          <CatalogSearchBar {...searchProps} />
        ))}
      <CompletionNote completionId={noteFor} onClose={closeNote} />
      <CompletionSheet request={logging} onClose={closeLog} onLogged={logged} />
    </div>
  );
}

/**
 * Offers the dock the catalog's search and filter panel while `offered`, with how many filters
 * are on, and says whether it is open. Leaving the page, or stopping the offer, closes it.
 */
function useFilterPanel(offered: boolean, count: number) {
  const active = usePageSurface()?.active ?? true;
  const shown = offered && active;
  const open = filterPanelOpen.use();
  useEffect(() => {
    if (!shown) return;
    return () => {
      filterPanel.set(null);
      filterPanelOpen.set(false);
    };
  }, [shown]);
  useEffect(() => {
    if (shown) filterPanel.set({ page: '/trackers', count });
  }, [shown, count]);
  return shown && open;
}

const noResets: ReadonlySet<string> = new Set();

/**
 * One-tap Bounce. After a completion that satisfies an occurrence the card's meter plays its
 * reset; the card stays where it is, as the catalog is not ordered by state.
 */
function useResets(onAddNote: (completionId: string) => void) {
  const reduced = useReducedMotion() ?? false;
  const [resetting, setResetting] = useState(noResets);
  const timers = useRef(new Map<string, number>());
  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending.values()) window.clearTimeout(timer);
    };
  }, []);
  const onBounce = useCallback(
    (tracker: Tracker) => {
      const id = bounce(tracker, { onAddNote });
      if (id === null || outcomeOf(id)?.kind !== 'satisfies') return;
      setResetting((current) => new Set(current).add(tracker.id));
      window.clearTimeout(timers.current.get(tracker.id));
      timers.current.set(
        tracker.id,
        window.setTimeout(() => {
          timers.current.delete(tracker.id);
          setResetting((current) => {
            const next = new Set(current);
            next.delete(tracker.id);
            return next;
          });
        }, resetHoldMs(reduced)),
      );
    },
    [onAddNote, reduced],
  );
  return { resetting, onBounce };
}

function Count({ value }: { value: number }) {
  return (
    <span className="min-w-6 rounded-full bg-foreground/[0.07] px-2 py-0.5 text-center font-semibold text-muted-foreground text-xs tabular-nums">
      {value}
    </span>
  );
}

function GroupMark({ group }: { group: CatalogGroup }) {
  const mark = 'size-4 shrink-0';
  switch (group.kind) {
    case 'tag':
      return (
        <span
          data-color={group.tag.color ?? undefined}
          className={group.tag.color ? 'text-tint-accent' : 'text-muted-foreground'}
        >
          <TagIcon name={group.tag.icon} className={mark} />
        </span>
      );
    case 'noTag':
      return <TagMark className={cn(mark, 'text-muted-foreground')} aria-hidden />;
    case 'scheduleType':
      return group.type === 'relative' ? (
        <Timer className={cn(mark, 'text-muted-foreground')} aria-hidden />
      ) : (
        <CalendarDays className={cn(mark, 'text-muted-foreground')} aria-hidden />
      );
    case 'priority':
      return <Flag className={cn(mark, 'text-muted-foreground')} aria-hidden />;
  }
}

/** A group's header and its gallery: one column on a phone, up to three on a wide desktop. */
function GroupSection({ group, children }: { group: CatalogGroup; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} data-group={group.key} className="flex flex-col gap-3">
      <h2
        id={id}
        className="flex items-center gap-2 px-1 font-display font-semibold text-lg tracking-[-0.01em]"
      >
        <GroupMark group={group} />
        <span className="min-w-0 break-words">{group.title}</span>
        <Count value={group.entries.length} />
      </h2>
      <ul className="grid grid-cols-1 gap-3 @xl:grid-cols-2 @4xl:grid-cols-3">{children}</ul>
    </section>
  );
}

/** Deleted trackers, collapsed behind a calm bar with their count, each to open or restore. */
function DeletedSection({
  entries,
  onSelectTracker,
}: {
  entries: CatalogEntry[];
  onSelectTracker: (trackerId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <section aria-labelledby={`${id}-heading`} className="flex flex-col gap-3">
      <h2 id={`${id}-heading`}>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
          className="flex min-h-12 w-full cursor-pointer items-center gap-2 rounded-2xl bg-foreground/[0.04] px-4 text-left font-display font-semibold text-base text-muted-foreground outline-none transition-colors hover:bg-foreground/[0.07] hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <span className="flex-1">Deleted</span>
          <Count value={entries.length} />
          <ChevronDown
            className={cn('size-4 transition-transform', open && 'rotate-180')}
            aria-hidden
          />
        </button>
      </h2>
      <div id={id} hidden={!open}>
        {open && (
          <ul className="flex flex-col divide-y divide-border/70 rounded-2xl border border-border/70 border-dashed">
            {entries.map(({ tracker }) => (
              <li key={tracker.id} className="flex min-h-14 items-center gap-1 py-1 pr-2 pl-4">
                <button
                  type="button"
                  onClick={() => onSelectTracker(tracker.id)}
                  className="min-h-11 min-w-0 flex-1 cursor-pointer break-words text-left text-muted-foreground outline-none hover:text-foreground hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
                >
                  {tracker.name}
                </button>
                <Button
                  variant="ghost"
                  aria-label={`Restore ${tracker.name}`}
                  onClick={() => {
                    haptics.success();
                    restoreTracker(tracker.id);
                  }}
                >
                  <RotateCcw aria-hidden />
                  Restore
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
