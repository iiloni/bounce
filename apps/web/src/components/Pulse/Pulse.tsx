import { type CalendarDate, dateInZone, type Reminder, type Tracker } from '@bounce/shared';
import { useLiveQuery } from '@tanstack/react-db';
import { Activity, ChevronDown } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { type ReactNode, useCallback, useId, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { CompletionNote } from '@/components/CompletionNote/CompletionNote';
import {
  type CompletionRequest,
  CompletionSheet,
} from '@/components/CompletionSheet/CompletionSheet';
import { EmptyState } from '@/components/EmptyState/EmptyState';
import { HomeFreshness } from '@/components/HomeFreshness/HomeFreshness';
import { PulseCard, type PulseSection } from '@/components/PulseCard/PulseCard';
import { BOUNCE_TOAST_MS, bounce } from '@/lib/bounce';
import { formatTime, useMinute, useToday } from '@/lib/clock';
import { remindersCollection, useCompletions, useHome, useTrackers } from '@/lib/collections';
import { removeCompletion } from '@/lib/completions';
import { useLaunchScreenReady } from '@/lib/launchScreen';
import { useLocalRowsReady } from '@/lib/localRows';
import { springs } from '@/lib/motion';
import {
  type PulseCard as Card,
  pendingOnceReminders,
  pulseSections,
  reminderText,
  shortDate,
} from '@/lib/pulse';
import { useAwaitingSync } from '@/lib/syncStatus';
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
 */
export function Pulse({ showHomeFreshness = true, onSelectTracker }: PulseProps) {
  const { home, isLoading: homeLoading } = useHome();
  const { trackers, isLoading } = useTrackers();
  const awaitingHome = useAwaitingSync(homeLoading, home ? 1 : 0);
  const awaitingTrackers = useAwaitingSync(isLoading, trackers.length);
  // With them in place the rest of the page is too.
  useLaunchScreenReady(
    useLocalRowsReady('homes', 'trackers', 'completions', 'reminders') &&
      !awaitingHome &&
      !awaitingTrackers,
  );
  if (!home || awaitingTrackers) {
    return awaitingHome || awaitingTrackers ? (
      <p role="status" className="px-1 text-muted-foreground">
        Loading your home…
      </p>
    ) : null;
  }
  return (
    <PulseContent
      zone={home.timeZone}
      trackers={trackers}
      showHomeFreshness={showHomeFreshness}
      onSelectTracker={onSelectTracker}
    />
  );
}

const noReminders: Reminder[] = [];

function PulseContent({
  zone,
  trackers,
  showHomeFreshness,
  onSelectTracker,
}: Required<Pick<PulseProps, 'showHomeFreshness'>> &
  Pick<PulseProps, 'onSelectTracker'> & { zone: string; trackers: Tracker[] }) {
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
  const reminderLines = useMemo(() => {
    const byId = new Map(trackers.map((tracker) => [tracker.id, tracker]));
    const rings = pendingOnceReminders(reminders, byId, byTracker, zone, new Date(minute));
    const lines = new Map<string, string>();
    for (const [trackerId, at] of rings) {
      lines.set(trackerId, reminderText(dateInZone(at, zone), formatTime(at, zone), today));
    }
    return lines;
  }, [reminders, trackers, byTracker, zone, minute, today]);

  const onBounce = useCallback(
    (tracker: Tracker) => bounce(tracker, { onAddNote: setNoteFor }),
    [],
  );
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

  const { needsBounce, comingUp, fresh, freshness } = sections;
  const count = needsBounce.length + comingUp.length + fresh.length;
  const list = (cards: Card[], section: PulseSection) => (
    <CardList
      cards={cards}
      section={section}
      today={today}
      reminders={reminderLines}
      onBounce={onBounce}
      onSelectTracker={onSelectTracker}
      onLogPast={onLogPast}
    />
  );

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-8 pb-4">
      {count === 0 ? (
        <EmptyState icon={Activity} title="Nothing to bounce yet">
          Add a chore with New tracker, and Pulse will show when it needs doing.
        </EmptyState>
      ) : (
        <>
          {showHomeFreshness && freshness !== null && <HomeFreshness value={freshness} />}
          <Section title="Needs Bounce" count={needsBounce.length}>
            {needsBounce.length === 0 ? (
              <p className="rounded-[1.375rem] border border-border/70 border-dashed px-5 py-4 text-muted-foreground text-sm">
                Nothing needs a bounce right now.
              </p>
            ) : (
              list(needsBounce, 'needsBounce')
            )}
          </Section>
          {comingUp.length > 0 && (
            <Section title="Coming Up" count={comingUp.length}>
              {list(comingUp, 'comingUp')}
            </Section>
          )}
          {fresh.length > 0 && (
            <FreshSection count={fresh.length} open={freshOpen} onOpenChange={setFreshOpen}>
              {list(fresh, 'fresh')}
            </FreshSection>
          )}
        </>
      )}
      <CompletionNote completionId={noteFor} onClose={closeNote} />
      <CompletionSheet request={logging} onClose={closeLog} onLogged={logged} />
    </div>
  );
}

function Count({ value }: { value: number }) {
  return (
    <span className="min-w-6 rounded-full bg-foreground/[0.07] px-2 py-0.5 text-center font-semibold text-muted-foreground text-xs tabular-nums">
      {value}
    </span>
  );
}

function Section({
  title,
  count,
  children,
}: {
  title: string;
  count: number;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <h2
        id={id}
        className="flex items-center gap-2 px-1 font-display font-semibold text-lg tracking-[-0.01em]"
      >
        {title}
        <Count value={count} />
      </h2>
      {children}
    </section>
  );
}

/** Fresh, collapsed behind a calm bar with its count until it is asked for. */
function FreshSection({
  count,
  open,
  onOpenChange,
  children,
}: {
  count: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={`${id}-heading`} className="flex flex-col gap-3">
      <h2 id={`${id}-heading`}>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => onOpenChange(!open)}
          className="flex min-h-12 w-full cursor-pointer items-center gap-2 rounded-[1.375rem] bg-foreground/[0.04] px-4 text-left font-display font-semibold text-base text-muted-foreground outline-none transition-colors hover:bg-foreground/[0.07] hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <span className="flex-1">Fresh</span>
          <Count value={count} />
          <ChevronDown
            className={cn('size-4 transition-transform', open && 'rotate-180')}
            aria-hidden
          />
        </button>
      </h2>
      <div id={id} hidden={!open}>
        {open && children}
      </div>
    </section>
  );
}

function CardList({
  cards,
  section,
  today,
  reminders,
  onBounce,
  onSelectTracker,
  onLogPast,
}: {
  cards: Card[];
  section: PulseSection;
  today: CalendarDate;
  reminders: ReadonlyMap<string, string>;
  onBounce: (tracker: Tracker) => void;
  onSelectTracker?: (trackerId: string) => void;
  onLogPast: (tracker: Tracker) => void;
}) {
  return (
    <ul className={cn('relative flex flex-col', section === 'needsBounce' ? 'gap-3' : 'gap-2.5')}>
      {/* A card that leaves its section springs out, and the rest close up behind it. */}
      <AnimatePresence initial={false} mode="popLayout">
        {cards.map((card) => (
          <motion.li
            key={card.tracker.id}
            layout="position"
            initial={{ opacity: 0, scale: 0.97 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, x: 48, scale: 0.97 }}
            transition={springs.smooth}
          >
            <PulseCard
              card={card}
              section={section}
              today={today}
              reminder={reminders.get(card.tracker.id) ?? null}
              onBounce={onBounce}
              onSelectTracker={onSelectTracker}
              onLogPast={onLogPast}
            />
          </motion.li>
        ))}
      </AnimatePresence>
    </ul>
  );
}
