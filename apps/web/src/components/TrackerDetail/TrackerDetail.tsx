import { type Completion, type Tracker, trackerState } from '@bounce/shared';
import { useNavigate, useRouter, useSearch } from '@tanstack/react-router';
import { ChevronLeft, Trash2 } from 'lucide-react';
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from 'motion/react';
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { CompletionHistory } from '@/components/CompletionHistory/CompletionHistory';
import { DueLineMeter } from '@/components/DueLineMeter/DueLineMeter';
import { IconButton } from '@/components/IconButton/IconButton';
import { TrackerNotes } from '@/components/TrackerNotes/TrackerNotes';
import { TrackerReminders } from '@/components/TrackerReminders/TrackerReminders';
import { useBackHandler } from '@/lib/backButton';
import { useCompletions, useTrackers } from '@/lib/collections';
import { haptics } from '@/lib/haptics';
import { springs } from '@/lib/motion';
import { deleteTracker, restoreTracker } from '@/lib/trackers';
import { missedText, statusText, timingText } from '@/lib/trackerText';
import {
  closeTracker,
  connectTrackerView,
  openTracker,
  openTrackerId,
  otherDialogOpen,
  trackerOpener,
  trackerPushed,
} from '@/lib/trackerView';
import { useToday } from '@/lib/useToday';
import { cn } from '@/lib/utils';
import { type DockPanel, TrackerDock } from './TrackerDock';
import { TrackerFacts } from './TrackerFacts';
import { TrackerTitle } from './TrackerTitle';
import { VIEW_CARD } from './viewSection';

/**
 * Opens a tracker's view over the page it is opened from (`lib/trackerView.ts`). Opening another
 * replaces it.
 */
export function openTrackerDetail(trackerId: string) {
  openTracker(trackerId);
}

/**
 * Where a tracker opens: a view of its own over the page, full screen on a phone and beside the
 * side dock on a desktop, as a Catch note or a Throw task opens (ADR 0008). It is in the address,
 * so Back closes it, a reload keeps it and a notification's link opens it. Rendered once, by the
 * shell.
 */
export function TrackerDetailHost() {
  const navigate = useNavigate();
  const router = useRouter();
  const { tracker: trackerId } = useSearch({ from: '/_app' });
  useLayoutEffect(() => openTrackerId.set(trackerId ?? null), [trackerId]);
  // Before the view's own effects, which close a tracker that is gone through it.
  useLayoutEffect(
    () =>
      connectTrackerView(
        (tracker, { replace, resetScroll }) =>
          void navigate({
            to: '.',
            search: (previous) => ({ ...previous, tracker }),
            replace,
            resetScroll,
          }),
        () => router.history.back(),
      ),
    [navigate, router],
  );
  return (
    <AnimatePresence>
      {trackerId && <TrackerSurface key={trackerId} trackerId={trackerId} />}
    </AnimatePresence>
  );
}

function TrackerSurface({ trackerId }: { trackerId: string }) {
  const { trackers, isLoading } = useTrackers();
  const tracker = trackers.find(({ id }) => id === trackerId);
  const isPresent = useIsPresent();
  const reduced = useReducedMotion();
  const surface = useRef<HTMLDivElement>(null);
  const [panel, setPanel] = useState<DockPanel | null>(null);

  // Removed for good, here or elsewhere, or never here: there is nothing to show.
  const gone = !isLoading && !tracker;
  useEffect(() => {
    if (gone && isPresent && openTrackerId.get() === trackerId) closeTracker();
  }, [gone, isPresent, trackerId]);

  // Focus moves into the view, and back to what opened it when it closes.
  useEffect(() => {
    const opener = trackerOpener();
    surface.current?.focus({ preventScroll: true });
    return () => {
      // Not when another tracker took its place, whose view keeps the focus.
      if (openTrackerId.get() !== null || !opener?.isConnected) return;
      // The page below is live again a frame after the view lets go of it.
      requestAnimationFrame(() => opener.focus({ preventScroll: true }));
    };
  }, []);

  // Escape closes the view, unless something in it or over it took the key first: a sheet, a
  // menu, the notes' editor, a group of fields being changed, or a panel of the dock.
  useEffect(() => {
    if (!isPresent) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      if (otherDialogOpen()) return;
      closeTracker();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isPresent]);

  // Opened without an entry in history, by a reload or a notification: Android's Back closes it
  // rather than leaving the app.
  useBackHandler(isPresent && !trackerPushed(), closeTracker);

  const remove = useCallback((target: Tracker) => {
    haptics.warning();
    deleteTracker(target.id);
    closeTracker();
    toast(`${target.name} deleted.`, {
      action: { label: 'Undo', onClick: () => restoreTracker(target.id) },
    });
  }, []);

  return (
    <motion.div
      ref={surface}
      role="dialog"
      aria-label={tracker?.name ?? 'Tracker'}
      data-tracker-view=""
      tabIndex={-1}
      className="fixed inset-0 z-40 flex flex-col bg-background outline-none"
      style={{ pointerEvents: isPresent ? undefined : 'none' }}
      inert={!isPresent}
      initial={{ opacity: 0, y: reduced ? 0 : 24 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: reduced ? 0 : 24, transition: { duration: reduced ? 0.15 : 0.18 } }}
      transition={reduced ? { duration: 0.15 } : { ...springs.smooth, bounce: 0 }}
    >
      <ViewHeader tracker={tracker} onDelete={remove} />
      <div
        data-tracker-scroll=""
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain pt-[calc(var(--safe-top)+4.5rem)] pr-[max(1rem,var(--safe-right))] pb-[calc(var(--dock-space)+1rem)] pl-[max(1rem,var(--safe-left))] md:pr-8 md:pl-[calc(var(--dock-inline-space)+1rem)]"
      >
        {tracker && <TrackerBody tracker={tracker} onPanel={setPanel} />}
      </div>
      {tracker && isPresent && <TrackerDock tracker={tracker} panel={panel} onPanel={setPanel} />}
    </motion.div>
  );
}

/** Close at the top left and Delete at the top right, on glass over the scrolling view. */
function ViewHeader({
  tracker,
  onDelete,
}: {
  tracker: Tracker | undefined;
  onDelete: (tracker: Tracker) => void;
}) {
  return (
    <header className="pointer-events-none absolute inset-x-0 top-0 z-10 pt-[calc(var(--safe-top)+0.5rem)] pr-[max(0.75rem,var(--safe-right))] pl-[max(0.75rem,var(--safe-left))] md:pr-6 md:pl-[calc(var(--dock-inline-space)+0.25rem)]">
      <div
        aria-hidden
        className="page-top-blur absolute inset-x-0 top-0 h-[calc(var(--safe-top)+5rem)]"
      />
      <div className="relative mx-auto flex max-w-5xl items-center justify-between gap-2">
        <div className="glass pointer-events-auto flex rounded-[var(--dock-radius)] p-1">
          <IconButton
            label="Close"
            onClick={() => {
              haptics.selection();
              closeTracker();
            }}
            className="size-11 rounded-[calc(var(--dock-radius)-0.25rem)] [&_svg]:size-6"
          >
            <ChevronLeft />
          </IconButton>
        </div>
        {tracker && tracker.deletedAt === null && (
          <div className="glass pointer-events-auto flex rounded-[var(--dock-radius)] p-1">
            <IconButton
              label="Delete tracker"
              onClick={() => onDelete(tracker)}
              className="size-11 rounded-[calc(var(--dock-radius)-0.25rem)] text-destructive hover:text-destructive [&_svg]:size-6"
            >
              <Trash2 />
            </IconButton>
          </div>
        )}
      </div>
    </header>
  );
}

const none: Completion[] = [];

/**
 * What the view shows of a tracker, read and changed in place: its name, where it stands and
 * its meter; its details, tags and reminders; its notes; and its history. On a wide screen the
 * details and reminders stand in a column beside the rest.
 */
function TrackerBody({
  tracker,
  onPanel,
}: {
  tracker: Tracker;
  onPanel: (panel: DockPanel | null) => void;
}) {
  const today = useToday();
  const completions = useCompletions().byTracker.get(tracker.id) ?? none;
  const state = trackerState(tracker, completions, today);
  const missed = missedText(state, today);
  const deleted = tracker.deletedAt !== null;

  return (
    <div className="mx-auto grid w-full max-w-5xl content-start items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem] lg:gap-x-8 lg:gap-y-5">
      <div className="flex flex-col gap-3 pb-4 lg:col-start-1 lg:pb-3">
        <TrackerTitle tracker={tracker} />
        {deleted ? (
          <p role="status" className="rounded-xl bg-foreground/[0.05] px-3 py-2 text-sm">
            Deleted. It keeps its history and counts nowhere until it is restored.
          </p>
        ) : (
          <div className="flex flex-col gap-1">
            <p className="font-display font-semibold text-xl tracking-[-0.01em]">
              {statusText(state, today)}
            </p>
            <p className="text-muted-foreground text-sm tabular-nums">
              {timingText(tracker, state, today)}
            </p>
            {missed && <p className="text-sm">{missed}</p>}
            <DueLineMeter
              className="mt-3"
              status={state.status}
              lead={state.lead}
              severity={state.severity}
              priority={tracker.priority}
            />
          </div>
        )}
      </div>

      <div className="flex flex-col gap-4 lg:col-start-2 lg:row-span-3 lg:row-start-1 lg:gap-5">
        <TrackerFacts
          tracker={tracker}
          state={state}
          today={today}
          onEditTags={() => onPanel({ kind: 'tags' })}
        />
        {!deleted && (
          <TrackerReminders
            tracker={tracker}
            completions={completions}
            dueOn={state.dueOn}
            onOpen={(reminderId) =>
              onPanel({ kind: 'reminders', request: { kind: 'edit', reminderId } })
            }
          />
        )}
      </div>

      <Section className="lg:col-start-1">
        <TrackerNotes key={tracker.id} tracker={tracker} />
      </Section>

      <Section className={cn(VIEW_CARD, 'lg:col-start-1')}>
        <CompletionHistory
          completions={completions}
          today={today}
          dueOn={deleted ? null : state.dueOn}
          onEdit={(completionId) =>
            onPanel({ kind: 'entry', request: { kind: 'edit', completionId } })
          }
        />
      </Section>
    </div>
  );
}

function Section({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn('flex min-w-0 flex-col', className)}>{children}</div>;
}
