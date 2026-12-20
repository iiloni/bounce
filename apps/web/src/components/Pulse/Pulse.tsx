import {
  type CalendarDate,
  type Color,
  dateInZone,
  type Reminder,
  type Tag,
  type Tracker,
  tagPath,
} from '@bounce/shared';
import { useLiveQuery } from '@tanstack/react-db';
import { Activity, ChevronDown } from 'lucide-react';
import { useReducedMotion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { CatalogMasonry, type MasonryGroup } from '@/components/CatalogMasonry/CatalogMasonry';
import { CompletionNote } from '@/components/CompletionNote/CompletionNote';
import {
  type CompletionRequest,
  CompletionSheet,
} from '@/components/CompletionSheet/CompletionSheet';
import { EmptyState } from '@/components/EmptyState/EmptyState';
import { HomeFreshness } from '@/components/HomeFreshness/HomeFreshness';
import { PulseCard, type PulseSection } from '@/components/PulseCard/PulseCard';
import { BOUNCE_TOAST_MS, bounce, logUse } from '@/lib/bounce';
import { formatTime, useMinute, useToday } from '@/lib/clock';
import { remindersCollection, useCompletions, useHome, useTrackers } from '@/lib/collections';
import { outcomeOf, removeCompletion } from '@/lib/completions';
import { useLaunchScreenReady } from '@/lib/launchScreen';
import { useLocalRowsReady } from '@/lib/localRows';
import { pulseLanesFor } from '@/lib/masonry';
import { resetHoldMs } from '@/lib/meter';
import {
  type PulseCard as Card,
  type HeldPlace,
  type PulseSections,
  pendingOnceReminders,
  placeHeld,
  placeOf,
  pulseSections,
  reminderText,
  shortDate,
} from '@/lib/pulse';
import { useAwaitingSync } from '@/lib/syncStatus';
import { useTags } from '@/lib/tags';
import { openTrackerId } from '@/lib/trackerView';
import { cn } from '@/lib/utils';

export interface PulseProps {
  /** The per-user "Show Home Freshness %" setting. Shown unless it is turned off. */
  showHomeFreshness?: boolean;
  /** Opens a tracker's detail from its card. */
  onSelectTracker?: (trackerId: string) => void;
}

/**
 * Pulse, the passive radar of what needs attention: Home Freshness %, then Needs Bounce by rank,
 * Coming Up by due date, and Fresh, collapsed. It follows the home's date as it changes.
 *
 * The sections are lanes in the catalog's masonry (`CatalogMasonry`, `pulseLanesFor`): one stack
 * on a phone; beside it, Needs Bounce leads the left lane and Coming Up the right, and Fresh goes
 * under whichever is shorter. Where the catalog has three columns, Needs Bounce's lane has two of
 * them. Cards are the catalog's width there, and one that changes section springs to its new place.
 */
export function Pulse({ showHomeFreshness = true, onSelectTracker }: PulseProps) {
  const { home, isLoading: homeLoading } = useHome();
  const { trackers, isLoading } = useTrackers();
  const awaitingHome = useAwaitingSync(homeLoading, home ? 1 : 0);
  const awaitingTrackers = useAwaitingSync(isLoading, trackers.length);
  // Cards wear their primary tags' colors, so a home that has them waits for them too, rather
  // than drawing its cards neutral first.
  const { tags, isLoading: tagsLoading } = useTags();
  const awaitingTags =
    useAwaitingSync(tagsLoading, tags.length) &&
    trackers.some((tracker) => tracker.primaryTagId !== null);
  // With them in place the rest of the page is too.
  useLaunchScreenReady(
    useLocalRowsReady('homes', 'trackers', 'completions', 'reminders', 'tags') &&
      !awaitingHome &&
      !awaitingTrackers &&
      !awaitingTags,
  );
  if (!home || awaitingTrackers || awaitingTags) {
    return awaitingHome || awaitingTrackers || awaitingTags ? (
      <p role="status" className="px-1 text-muted-foreground">
        Loading your home…
      </p>
    ) : null;
  }
  return (
    <PulseContent
      zone={home.timeZone}
      trackers={trackers}
      tags={tags}
      showHomeFreshness={showHomeFreshness}
      onSelectTracker={onSelectTracker}
    />
  );
}

const noReminders: Reminder[] = [];

/** Each tracker's primary tag's root color, for those that have one. */
function trackerColors(trackers: readonly Tracker[], tags: readonly Tag[]) {
  const colors = new Map<string, Color>();
  for (const tracker of trackers) {
    if (!tracker.primaryTagId) continue;
    const color = tagPath(tags, tracker.primaryTagId)[0]?.color;
    if (color) colors.set(tracker.id, color);
  }
  return colors;
}

function PulseContent({
  zone,
  trackers,
  tags,
  showHomeFreshness,
  onSelectTracker,
}: Required<Pick<PulseProps, 'showHomeFreshness'>> &
  Pick<PulseProps, 'onSelectTracker'> & { zone: string; trackers: Tracker[]; tags: Tag[] }) {
  const { byTracker } = useCompletions();
  const { data: reminders = noReminders } = useLiveQuery((q) =>
    q.from({ reminder: remindersCollection }),
  );
  const today = useToday(zone);
  const minute = useMinute();
  const [freshOpen, setFreshOpen] = useState(false);
  const [noteFor, setNoteFor] = useState<string | null>(null);

  const sections = useMemo(
    () => pulseSections(trackers, byTracker, today),
    [trackers, byTracker, today],
  );
  const colors = useMemo(() => trackerColors(trackers, tags), [trackers, tags]);
  const reminderLines = useMemo(() => {
    const byId = new Map(trackers.map((tracker) => [tracker.id, tracker]));
    const rings = pendingOnceReminders(reminders, byId, byTracker, zone, new Date(minute));
    const lines = new Map<string, string>();
    for (const [trackerId, at] of rings) {
      lines.set(trackerId, reminderText(dateInZone(at, zone), formatTime(at, zone), today));
    }
    return lines;
  }, [reminders, trackers, byTracker, zone, minute, today]);

  const { held, onBounce, onUse } = useResetHolds(sections, setNoteFor);
  const shown = useMemo(() => placeHeld(sections, held), [sections, held]);
  const closeNote = useCallback(() => setNoteFor(null), []);
  const [logging, setLogging] = useState<CompletionRequest | null>(null);
  const onLogPast = useCallback(
    (tracker: Tracker) =>
      setLogging({ kind: 'log', trackerId: tracker.id, trackerName: tracker.name }),
    [],
  );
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

  const { needsBounce, comingUp, fresh } = shown;
  const { freshness } = sections;
  const count = needsBounce.length + comingUp.length + fresh.length;
  // The pane beside the page shows the open tracker; its card stays marked, as in the catalog.
  const openId = openTrackerId.use();
  const cards = (list: Card[], section: PulseSection) =>
    list.map((card) => ({
      id: card.tracker.id,
      card: (
        <PulseCard
          card={card}
          section={section}
          today={today}
          reminder={reminderLines.get(card.tracker.id) ?? null}
          color={colors.get(card.tracker.id) ?? null}
          resetting={held.has(card.tracker.id)}
          onBounce={onBounce}
          onUse={onUse}
          onSelectTracker={onSelectTracker}
          onLogPast={onLogPast}
          open={openId === card.tracker.id}
        />
      ),
    }));
  const groups: MasonryGroup[] = [
    {
      key: 'needsBounce',
      heading: (
        <div className="flex flex-col gap-3">
          <SectionHeading title="Needs Bounce" count={needsBounce.length} />
          {needsBounce.length === 0 && (
            <p className="rounded-2xl border border-border/70 border-dashed px-5 py-4 text-muted-foreground text-sm">
              Nothing needs a bounce right now.
            </p>
          )}
        </div>
      ),
      cards: cards(needsBounce, 'needsBounce'),
    },
  ];
  if (comingUp.length > 0) {
    groups.push({
      key: 'comingUp',
      heading: <SectionHeading title="Coming Up" count={comingUp.length} />,
      cards: cards(comingUp, 'comingUp'),
    });
  }
  if (fresh.length > 0) {
    groups.push({
      key: 'fresh',
      heading: <FreshBar count={fresh.length} open={freshOpen} onOpenChange={setFreshOpen} />,
      cards: freshOpen ? cards(fresh, 'fresh') : [],
    });
  }

  return (
    <div className="flex w-full flex-col gap-8 pb-4">
      {count === 0 ? (
        <EmptyState icon={Activity} title="Nothing to bounce yet">
          Add a chore with New tracker, and Pulse will show when it needs doing.
        </EmptyState>
      ) : (
        <>
          {showHomeFreshness && freshness !== null && <HomeFreshness value={freshness} />}
          <CatalogMasonry groups={groups} lanesFor={pulseLanesFor} page="pulse" />
        </>
      )}
      <CompletionNote completionId={noteFor} onClose={closeNote} />
      <CompletionSheet request={logging} onClose={closeLog} onLogged={logged} />
    </div>
  );
}

const noHolds: ReadonlyMap<string, HeldPlace> = new Map();

/**
 * One-tap Bounce. After a completion that satisfies an occurrence, the card holds its place, with
 * its new state, while its meter resets, so the reset is seen before the card moves on to its new
 * section. A tap that satisfies nothing changes nothing, and plays nothing.
 *
 * And one-tap +1, after which the card holds its place too, so a quick second tap lands on the
 * same card rather than on whatever moved under it.
 */
function useResetHolds(sections: PulseSections, onAddNote: (completionId: string) => void) {
  const reduced = useReducedMotion() ?? false;
  const [held, setHeld] = useState(noHolds);
  const latest = useRef({ sections, held, reduced });
  latest.current = { sections, held, reduced };
  const timers = useRef(new Map<string, number>());
  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending.values()) window.clearTimeout(timer);
    };
  }, []);

  const hold = useCallback((tracker: Tracker) => {
    const { sections, held, reduced } = latest.current;
    const place = held.get(tracker.id) ?? placeOf(placeHeld(sections, held), tracker.id);
    if (!place) return;
    setHeld((current) => new Map(current).set(tracker.id, place));
    window.clearTimeout(timers.current.get(tracker.id));
    timers.current.set(
      tracker.id,
      window.setTimeout(() => {
        timers.current.delete(tracker.id);
        setHeld((current) => {
          const next = new Map(current);
          next.delete(tracker.id);
          return next;
        });
      }, resetHoldMs(reduced)),
    );
  }, []);

  const onBounce = useCallback(
    (tracker: Tracker) => {
      const id = bounce(tracker, { onAddNote });
      if (id !== null && outcomeOf(id)?.kind === 'satisfies') hold(tracker);
    },
    [onAddNote, hold],
  );
  const onUse = useCallback(
    (tracker: Tracker) => {
      if (logUse(tracker, { onAddNote }) !== null) hold(tracker);
    },
    [onAddNote, hold],
  );
  return { held, onBounce, onUse };
}

function Count({ value }: { value: number }) {
  return (
    <span className="min-w-6 rounded-full bg-foreground/[0.07] px-2 py-0.5 text-center font-semibold text-muted-foreground text-xs tabular-nums">
      {value}
    </span>
  );
}

function SectionHeading({ title, count }: { title: string; count: number }) {
  return (
    <h2 className="flex items-center gap-2 px-1 font-display font-semibold text-lg tracking-[-0.01em]">
      {title}
      <Count value={count} />
    </h2>
  );
}

/** Fresh, collapsed behind a calm bar with its count until it is asked for. */
function FreshBar({
  count,
  open,
  onOpenChange,
}: {
  count: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <h2>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => onOpenChange(!open)}
        className="flex min-h-12 w-full cursor-pointer items-center gap-2 rounded-2xl bg-foreground/[0.04] px-4 text-left font-display font-semibold text-base text-muted-foreground outline-none transition-colors hover:bg-foreground/[0.07] hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <span className="flex-1">Fresh</span>
        <Count value={count} />
        <ChevronDown
          className={cn('size-4 transition-transform', open && 'rotate-180')}
          aria-hidden
        />
      </button>
    </h2>
  );
}
