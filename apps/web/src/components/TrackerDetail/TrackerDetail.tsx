import { type Completion, type Tracker, tagPath, trackerState } from '@bounce/shared';
import { useNavigate, useRouter, useSearch } from '@tanstack/react-router';
import { ChevronLeft, Trash2 } from 'lucide-react';
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from 'motion/react';
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { CompletionHistory } from '@/components/CompletionHistory/CompletionHistory';
import { DetailPane } from '@/components/DetailPane/DetailPane';
import { DueLineMeter } from '@/components/DueLineMeter/DueLineMeter';
import { IconButton } from '@/components/IconButton/IconButton';
import type { TrackerSection } from '@/components/TrackerForm/TrackerSectionForm';
import { TrackerNotes } from '@/components/TrackerNotes/TrackerNotes';
import { TrackerReminders } from '@/components/TrackerReminders/TrackerReminders';
import { useBackHandler } from '@/lib/backButton';
import { useCompletions, useHome, useTrackers } from '@/lib/collections';
import { haptics } from '@/lib/haptics';
import { springs } from '@/lib/motion';
import type { DetailLayout } from '@/lib/splitView';
import { useTags } from '@/lib/tags';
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
 * Where a tracker opens (ADR 0008): in the pane beside the page where the screen splits
 * (`DetailPane`, `lib/splitView.ts`), with the page still usable beside it, and over the whole
 * screen where it cannot, as a Catch note opens on a phone. Either way it is the same view, in
 * the address, so Back closes it, a reload keeps it and a notification's link opens it. Rendered
 * once, by the shell.
 */
export function TrackerDetailHost({
  layout,
}: {
  layout: Pick<DetailLayout, 'split' | 'detailWidth'>;
}) {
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
  if (layout.split) {
    return (
      <DetailPane openKey={trackerId ?? null} width={layout.detailWidth}>
        {(id, open) => (
          // Another tracker takes the pane's place with a crossfade, not a slide.
          <AnimatePresence initial={false}>
            <TrackerSurface key={id} trackerId={id} placement="pane" open={open} />
          </AnimatePresence>
        )}
      </DetailPane>
    );
  }
  return (
    <AnimatePresence>
      {trackerId && (
        <TrackerSurface key={trackerId} trackerId={trackerId} placement="screen" open />
      )}
    </AnimatePresence>
  );
}

/** Over the whole screen, or in the pane beside the page. */
type Placement = 'screen' | 'pane';

function TrackerSurface({
  trackerId,
  placement,
  open,
}: {
  trackerId: string;
  placement: Placement;
  /** False while the pane slides away with it. */
  open: boolean;
}) {
  const { trackers, isLoading } = useTrackers();
  const tracker = trackers.find(({ id }) => id === trackerId);
  // What it shows and does is in the home's zone, and Bounce writes to the home, as on Pulse: on
  // a fresh load the tracker can arrive before its home does.
  const { home } = useHome();
  const ready = home ? tracker : undefined;
  const isPresent = useIsPresent();
  const active = isPresent && open;
  const reduced = useReducedMotion();
  const surface = useRef<HTMLDivElement>(null);
  const [panel, setPanel] = useState<DockPanel | null>(null);
  const pane = placement === 'pane';

  // Removed for good, here or elsewhere, or never here: there is nothing to show.
  const gone = !isLoading && !tracker;
  useEffect(() => {
    if (gone && active && openTrackerId.get() === trackerId) closeTracker();
  }, [gone, active, trackerId]);

  // Focus moves into the view, and back to what opened it when it closes. Also when the pane
  // opens again on the same tracker before it had finished sliding away.
  useEffect(() => {
    if (!active) return;
    const opener = trackerOpener();
    surface.current?.focus({ preventScroll: true });
    return () => {
      // Not when another tracker took its place, whose view keeps the focus.
      if (openTrackerId.get() !== null || !opener?.isConnected) return;
      // The page below is live again a frame after the view lets go of it.
      requestAnimationFrame(() => opener.focus({ preventScroll: true }));
    };
  }, [active]);

  // Escape closes the view, unless something in it or over it took the key first: a sheet, a
  // menu, the notes' editor, a group of fields being changed, or a panel of the dock. Beside the
  // page, only from within the pane or with nothing focused: the page keeps its own Escape.
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      if (otherDialogOpen()) return;
      const target = event.target;
      const inPane =
        target === document.body ||
        (target instanceof Node && surface.current?.contains(target) === true);
      if (pane && !inPane) return;
      closeTracker();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [active, pane]);

  // Opened without an entry in history, by a reload or a notification: Android's Back closes it
  // rather than leaving the app.
  useBackHandler(active && !trackerPushed(), closeTracker);

  const remove = useCallback((target: Tracker) => {
    haptics.warning();
    deleteTracker(target.id);
    closeTracker();
    toast(`${target.name} deleted.`, {
      action: { label: 'Undo', onClick: () => restoreTracker(target.id) },
    });
  }, []);

  const name = tracker?.name ?? 'Tracker';
  // The view wears its primary tag's color, as the tracker's card does.
  const { tags } = useTags();
  const color =
    tracker?.primaryTagId != null ? (tagPath(tags, tracker.primaryTagId)[0]?.color ?? null) : null;
  const edges = useScrollEdges();
  const body = ready && (
    <TrackerBody
      tracker={ready}
      editing={panel?.kind === 'section' ? panel.section : null}
      onPanel={setPanel}
    />
  );
  const dock = ready && active && (
    <TrackerDock tracker={ready} placement={placement} panel={panel} onPanel={setPanel} />
  );

  if (pane) {
    return (
      <motion.aside
        ref={surface}
        aria-label={name}
        data-tracker-view=""
        tabIndex={-1}
        className="absolute inset-0 flex flex-col outline-none"
        style={{ pointerEvents: isPresent ? undefined : 'none' }}
        inert={!isPresent}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0, transition: { duration: reduced ? 0.15 : 0.18 } }}
        transition={{ duration: reduced ? 0.15 : 0.2 }}
      >
        <ViewHeader tracker={tracker} onDelete={remove} className="pb-3" />
        {/* The tracker's card opened up, between its toolbar and its dock. */}
        <div
          data-color={color ?? undefined}
          className={cn(
            'relative mb-[calc(var(--dock-height)+0.75rem)] min-h-0 flex-1 overflow-hidden rounded-3xl border shadow-[0_1px_2px_oklch(0_0_0/0.06),0_12px_32px_-16px_oklch(0_0_0/0.18)]',
            color ? 'border-transparent bg-tint' : 'border-border/70 bg-background',
          )}
        >
          <div
            data-tracker-scroll=""
            className="@container h-full overflow-y-auto overscroll-contain px-5 pt-5 pb-8"
          >
            {body}
          </div>
        </div>
        {dock}
      </motion.aside>
    );
  }
  return (
    <motion.div
      ref={surface}
      role="dialog"
      aria-label={name}
      data-tracker-view=""
      data-color={color ?? undefined}
      tabIndex={-1}
      className={cn(
        'fixed inset-0 z-40 flex flex-col outline-none',
        color ? 'bg-tint' : 'bg-background',
      )}
      style={{ pointerEvents: isPresent ? undefined : 'none' }}
      inert={!isPresent}
      initial={{ opacity: 0, y: reduced ? 0 : 16, scale: reduced ? 1 : 0.985 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{
        opacity: 0,
        y: reduced ? 0 : 16,
        scale: reduced ? 1 : 0.985,
        transition: { duration: reduced ? 0.15 : 0.18 },
      }}
      transition={reduced ? { duration: 0.15 } : { ...springs.smooth, bounce: 0 }}
    >
      {/* Glass under the toolbar and over the dock only while something scrolls beneath it. */}
      <div
        aria-hidden
        className="page-top-blur pointer-events-none absolute inset-x-0 top-0 z-10 h-[calc(var(--safe-top)+6rem)] transition-opacity duration-200"
        style={{ opacity: edges.top ? 1 : 0 }}
      />
      <div
        aria-hidden
        className="page-bottom-blur pointer-events-none absolute inset-x-0 bottom-0 z-10 h-[calc(var(--dock-height)+var(--dock-bottom)+2.5rem)] transition-opacity duration-200"
        style={{ opacity: edges.bottom ? 1 : 0 }}
      />
      <ViewHeader
        tracker={tracker}
        onDelete={remove}
        className="absolute inset-x-0 top-0 z-20 px-3 pt-[calc(var(--safe-top)+0.5rem)] pr-[max(0.75rem,var(--safe-right))] pl-[max(0.75rem,var(--safe-left))] md:pr-6 md:pl-[calc(var(--dock-inline-space)+0.25rem)]"
      />
      <div
        ref={edges.ref}
        onScroll={edges.update}
        data-tracker-scroll=""
        className="@container min-h-0 flex-1 overflow-y-auto overscroll-contain pt-[calc(var(--safe-top)+4.25rem)] pr-[max(1rem,var(--safe-right))] pb-[calc(var(--dock-space)+1rem)] pl-[max(1rem,var(--safe-left))] md:pr-8 md:pl-[calc(var(--dock-inline-space)+1rem)]"
      >
        {body}
      </div>
      {dock}
    </motion.div>
  );
}

/** Whether the view has more above or below what shows, for the glass at its edges. */
function useScrollEdges() {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ top: false, bottom: false });
  const update = useCallback(() => {
    const element = ref.current;
    if (!element) return;
    const top = element.scrollTop > 1;
    const bottom = element.scrollTop + element.clientHeight < element.scrollHeight - 1;
    setEdges((previous) =>
      previous.top === top && previous.bottom === bottom ? previous : { top, bottom },
    );
  }, []);
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    if (element.firstElementChild) observer.observe(element.firstElementChild);
    return () => observer.disconnect();
  }, [update]);
  return { ref, update, ...edges };
}

/** Catch's note toolbars: Close at the top left and Delete at the top right, each on glass. */
function ViewHeader({
  tracker,
  onDelete,
  className,
}: {
  tracker: Tracker | undefined;
  onDelete: (tracker: Tracker) => void;
  className?: string;
}) {
  return (
    <header className={cn('flex shrink-0 items-center justify-between gap-2', className)}>
      <div className="glass flex rounded-[var(--dock-radius)] p-1">
        <IconButton
          label="Close"
          onClick={() => {
            haptics.selection();
            closeTracker();
          }}
          className="size-10 rounded-[calc(var(--dock-radius)-0.25rem)] [&_svg]:size-6"
        >
          <ChevronLeft />
        </IconButton>
      </div>
      {tracker && tracker.deletedAt === null && (
        <div className="glass flex rounded-[var(--dock-radius)] p-1">
          <IconButton
            label="Delete tracker"
            onClick={() => onDelete(tracker)}
            className="size-10 rounded-[calc(var(--dock-radius)-0.25rem)] text-destructive hover:text-destructive [&_svg]:size-6"
          >
            <Trash2 />
          </IconButton>
        </div>
      )}
    </header>
  );
}

const none: Completion[] = [];

/**
 * What the view shows of a tracker, read and changed in place: its name, where it stands and
 * its meter; its details, tags and reminders; its notes; and its history. Where the view is wide
 * enough, the details and reminders stand in a column beside the rest.
 */
function TrackerBody({
  tracker,
  editing,
  onPanel,
}: {
  tracker: Tracker;
  editing: TrackerSection | null;
  onPanel: (panel: DockPanel | null) => void;
}) {
  const today = useToday();
  const completions = useCompletions().byTracker.get(tracker.id) ?? none;
  const state = trackerState(tracker, completions, today);
  const missed = missedText(state, today);
  const deleted = tracker.deletedAt !== null;

  return (
    <div className="mx-auto grid w-full max-w-5xl content-start items-start gap-4 @3xl:grid-cols-[minmax(0,1fr)_22rem] @3xl:gap-x-8 @3xl:gap-y-5">
      <div className="flex flex-col gap-3 pb-4 @3xl:col-start-1 @3xl:pb-3">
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

      <div className="flex flex-col gap-4 @3xl:col-start-2 @3xl:row-span-3 @3xl:row-start-1 @3xl:gap-5">
        <TrackerFacts
          tracker={tracker}
          state={state}
          today={today}
          editing={editing}
          onEdit={(section) => onPanel({ kind: 'section', section })}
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

      <Section className="@3xl:col-start-1">
        <TrackerNotes key={tracker.id} tracker={tracker} />
      </Section>

      <Section className={cn(VIEW_CARD, '@3xl:col-start-1')}>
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
