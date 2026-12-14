import { type Completion, type Tracker, tagPath, trackerState } from '@bounce/shared';
import { useNavigate, useRouter, useSearch } from '@tanstack/react-router';
import { ChevronLeft, Trash2 } from 'lucide-react';
import {
  AnimatePresence,
  animate,
  type MotionValue,
  motion,
  useIsPresent,
  useMotionValue,
  useMotionValueEvent,
  usePresence,
  useReducedMotion,
  useTransform,
} from 'motion/react';
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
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
import { afterPaint, animateSteady, curves, springs } from '@/lib/motion';
import { type DetailLayout, useViewport } from '@/lib/splitView';
import { useTags } from '@/lib/tags';
import { deleteTracker, restoreTracker } from '@/lib/trackers';
import { missedText, statusText, timingText } from '@/lib/trackerText';
import {
  cardFace,
  findCard,
  forgetOrigin,
  measureCard,
  morphOpacity,
  type Rect,
  viewProgress,
} from '@/lib/trackerTransition';
import {
  closeTracker,
  connectTrackerView,
  openTracker,
  openTrackerId,
  otherDialogOpen,
  trackerOpener,
  trackerPushed,
} from '@/lib/trackerView';
import { MAX_DRAG, touchOwnedElsewhere, useSwipeToDismiss } from '@/lib/useSwipeToDismiss';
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
  // Over the whole screen it pulls away, down from its top or up from its bottom, as Catch's note
  // does; beside the page it is part of the layout and stays. Not while the dock has a panel open
  // or the notes are being edited: the pull would close what is being changed.
  const dragY = useMotionValue(0);
  const swipes = !pane && active && panel === null;
  // A press that folds a panel away (`TrackerDock`) still belongs to the panel, though the view
  // can pull again by the time its touch starts. Heard on the window, before the dock hears it.
  const panelOpen = useRef(false);
  panelOpen.current = panel !== null;
  const pressOnPanel = useRef(false);
  useEffect(() => {
    if (pane) return;
    const onPress = () => {
      pressOnPanel.current = panelOpen.current;
    };
    window.addEventListener('pointerdown', onPress, true);
    return () => window.removeEventListener('pointerdown', onPress, true);
  }, [pane]);
  const swipeRef = useSwipeToDismiss({
    dragY,
    onDismiss: closeTracker,
    enabled: swipes,
    canStart: (event) =>
      !pressOnPanel.current &&
      !touchOwnedElsewhere(event) &&
      !surface.current?.querySelector('[contenteditable="true"]'),
  });
  // A panel opened mid-pull lets the view settle back; one that is closing keeps its pull.
  useEffect(() => {
    if (!swipes && isPresent && dragY.get() !== 0) animate(dragY, 0, springs.snappy);
  }, [swipes, isPresent, dragY]);
  const scrollRef = useCallback(
    (element: HTMLDivElement | null) => {
      edges.ref.current = element;
      swipeRef(element);
    },
    [edges.ref, swipeRef],
  );
  const body = ready && (
    <TrackerBody
      tracker={ready}
      editing={panel?.kind === 'section' ? panel.section : null}
      onPanel={setPanel}
    />
  );
  // Drawn while the view leaves too, under the next tracker's or shrinking with the view, but
  // with nothing of its own open, so it takes no keys meanwhile.
  const dock = ready && (
    <TrackerDock
      tracker={ready}
      color={color}
      placement={placement}
      panel={active ? panel : null}
      onPanel={setPanel}
    />
  );

  if (pane) {
    return (
      <motion.aside
        ref={surface}
        aria-label={name}
        data-tracker-view=""
        tabIndex={-1}
        className="absolute inset-0 flex flex-col outline-none"
        // Another tracker taking the pane fades in over this one, as a note replaces another in
        // Catch's pane: this one stays beneath, its text fading, until the new one is in.
        style={{ pointerEvents: isPresent ? undefined : 'none', zIndex: isPresent ? 1 : 0 }}
        inert={!isPresent}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0, transition: { duration: 0, delay: SWAP_S } }}
        transition={{ duration: SWAP_S, ease: 'easeOut' }}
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
            <motion.div
              initial={{ y: reduced ? 0 : 12 }}
              animate={{ y: 0 }}
              exit={{ opacity: 0, transition: { duration: SWAP_S / 2, ease: 'easeOut' } }}
              transition={{ duration: SWAP_S, ease: 'easeOut' }}
            >
              {body}
            </motion.div>
          </div>
        </div>
        {dock}
      </motion.aside>
    );
  }
  return (
    <MorphFrame
      trackerId={trackerId}
      surfaceRef={surface}
      name={name}
      color={color}
      dock={dock}
      dragY={dragY}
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
        ref={scrollRef}
        onScroll={edges.update}
        data-tracker-scroll=""
        className="@container min-h-0 flex-1 overflow-y-auto overscroll-contain pt-[calc(var(--safe-top)+4.25rem)] pr-[max(1rem,var(--safe-right))] pb-[calc(var(--dock-space)+1rem)] pl-[max(1rem,var(--safe-left))] md:pr-8 md:pl-[calc(var(--dock-inline-space)+1rem)]"
      >
        {body}
      </div>
    </MorphFrame>
  );
}

/** How long a tracker takes to fade in over the one it replaces in the pane (Catch's). */
const SWAP_S = 0.25;

const lerp = (from: number, to: number, progress: number) => from + (to - from) * progress;

/**
 * The view over the whole screen, opening as a Catch note does on a phone: it grows out of the
 * card it was opened from, the card's face fading as the view's content comes in, and shrinks
 * back into wherever that card is by then (`lib/trackerTransition.ts`). Without a card on
 * screen it settles in, or sinks away, where it is. Its content keeps the screen's size and is
 * cut off at the surface's edge, so text is never scaled. The main dock gives way to the view's
 * own as it opens (`viewProgress`). A pull (`dragY`) carries it with the finger, shrinking a little
 * and rounding its corners over the page dimmed below, and lets go into the same close.
 */
function MorphFrame({
  trackerId,
  surfaceRef,
  name,
  color,
  dock,
  dragY,
  children,
}: {
  trackerId: string;
  surfaceRef: RefObject<HTMLDivElement | null>;
  name: string;
  color: string | null;
  dock: ReactNode;
  /** How far a pull has moved the view, from `useSwipeToDismiss`. */
  dragY: MotionValue<number>;
  children: ReactNode;
}) {
  const [isPresent, safeToRemove] = usePresence();
  const reduced = useReducedMotion();
  const viewport = useViewport();
  const screen = useRef(viewport);
  screen.current = viewport;
  // Read once: where the view grows from. Reduced motion fades instead.
  const [origin] = useState(() => (reduced ? null : measureCard(trackerId)));
  const card = useRef<Rect | null>(origin);
  const faceHost = useRef<HTMLDivElement>(null);
  const progress = useMotionValue(0);
  const fade = useMotionValue(origin ? 1 : 0);
  // Bumped when the card or the screen is measured again, so the transforms recompute at rest.
  const tick = useMotionValue(0);

  const showFace = (element: HTMLElement | null) => {
    const host = faceHost.current;
    if (!host) return;
    host.replaceChildren(...(element ? [cardFace(element)] : []));
  };

  const x = useTransform(() => {
    tick.get();
    const from = card.current;
    return from ? (1 - progress.get()) * from.x : 0;
  });
  // Reduced motion keeps the view still under a pull, as Settings stays (`lib/settingsSwipe.ts`).
  const pull = useTransform(() => (reduced ? 0 : dragY.get()));
  const y = useTransform(() => {
    tick.get();
    const from = card.current;
    const drag = pull.get();
    // Sinking away where it is, it carries on the way it was pulled.
    const sink = (1 - fade.get()) * (reduced ? 0 : drag < 0 ? -48 : 48);
    return (from ? (1 - progress.get()) * from.y : 0) + drag + sink;
  });
  // The surface's own box does the cutting, not a clip path, which a phone would draw again with
  // everything under it on every frame.
  const width = useTransform(() => {
    tick.get();
    const from = card.current;
    const to = screen.current.width;
    return from ? lerp(from.width, to, progress.get()) : to;
  });
  const height = useTransform(() => {
    tick.get();
    const from = card.current;
    const to = screen.current.height;
    return from ? lerp(from.height, to, progress.get()) : to;
  });
  const borderRadius = useTransform(() => {
    tick.get();
    const from = card.current;
    const pulled = 28 * Math.min(1, Math.abs(pull.get()) / 80);
    return from ? lerp(from.radius, pulled, progress.get()) : pulled;
  });
  const scale = useTransform(() => {
    tick.get();
    const pulled = 1 - (Math.abs(pull.get()) / MAX_DRAG) * 0.08;
    return pulled * (card.current || reduced ? 1 : 0.94 + 0.06 * fade.get());
  });
  // The page shows around the view only while it is pulled, dimmed as Catch's is under a note.
  const scrimOpacity = useTransform(
    () => Math.min(1, Math.abs(pull.get()) / MAX_DRAG) * 0.35 * progress.get() * fade.get(),
  );
  const surfaceOpacity = useTransform(() => {
    tick.get();
    return card.current ? 1 : fade.get();
  });
  const faceOpacity = useTransform(() => {
    tick.get();
    return card.current ? morphOpacity(progress.get()).face : 0;
  });
  const contentOpacity = useTransform(() => {
    tick.get();
    return card.current ? morphOpacity(progress.get()).content : 1;
  });
  // The card's copy stays under the view's dock as it grows, as the card was under the main dock.
  const dockTop = useRef(Number.POSITIVE_INFINITY);
  const faceClip = useTransform(() => {
    tick.get();
    const cut = y.get() + height.get() - dockTop.current;
    return cut > 0 ? `inset(0 0 ${cut}px 0)` : 'none';
  });
  useMotionValueEvent(progress, 'change', (value) => {
    if (card.current) viewProgress.set(value);
  });
  useMotionValueEvent(fade, 'change', (value) => {
    if (!card.current) viewProgress.set(value);
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: the screen's size is read through a ref
  useLayoutEffect(() => {
    tick.set(tick.get() + 1);
  }, [tick, viewport.width, viewport.height]);

  // Open: wait out the first frame looking like the card it covers, then grow.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once; the key fixes the tracker
  useLayoutEffect(() => {
    if (origin) {
      const dockBar = surfaceRef.current?.querySelector('[data-tracker-dock]');
      if (dockBar) dockTop.current = dockBar.getBoundingClientRect().top;
      showFace(findCard(trackerId));
      // Its copy of the card goes once the view is open: it is only the card's look in motion.
      return afterPaint(
        () => void animateSteady(progress, 1, curves.expand).then(() => showFace(null)),
      );
    }
    progress.set(1);
    return afterPaint(() => void animateSteady(fade, 1, reduced ? curves.fade : curves.expand));
  }, []);

  // Close: shrink into the card, measured a frame later in case what closed the view takes the
  // card away, or sink away where it is.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs as the view leaves
  useEffect(() => {
    if (isPresent) return;
    let done = false;
    const frame = requestAnimationFrame(() => {
      dockTop.current = Number.POSITIVE_INFINITY;
      const element = reduced ? null : findCard(trackerId);
      card.current = element ? measureCard(trackerId) : null;
      showFace(card.current ? element : null);
      if (!card.current) {
        // Whatever it grew from, it now fades from where it is.
        fade.jump(1);
        progress.jump(1);
      }
      tick.set(tick.get() + 1);
      // Into a card, the pull lands with the rest; sinking away, the view keeps it.
      void (
        card.current
          ? Promise.all([
              animateSteady(progress, 0, curves.collapse),
              animateSteady(dragY, 0, curves.collapse),
            ])
          : animateSteady(fade, 0, reduced ? curves.fade : curves.collapse)
      ).then(() => {
        if (done) return;
        forgetOrigin(trackerId);
        viewProgress.set(0);
        safeToRemove();
      });
    });
    return () => {
      done = true;
      cancelAnimationFrame(frame);
    };
  }, [isPresent]);

  useEffect(() => () => viewProgress.set(0), []);

  return (
    <>
      {/* The view and its dock, one dialog, which the editor's menus open in too. It covers the
          screen while open, and lets the page have it back as it shrinks away. */}
      <div
        ref={surfaceRef}
        role="dialog"
        aria-label={name}
        data-tracker-view=""
        tabIndex={-1}
        className="fixed inset-0 z-40 outline-none"
        style={{ pointerEvents: isPresent ? undefined : 'none' }}
        inert={!isPresent}
      >
        <motion.div
          aria-hidden
          className="absolute inset-0 bg-black"
          style={{ opacity: scrimOpacity }}
        />
        <motion.div
          data-color={color ?? undefined}
          className={cn(
            'absolute top-0 left-0 overflow-hidden',
            color ? 'bg-tint' : 'bg-background',
          )}
          style={{
            x,
            y,
            width,
            height,
            borderRadius,
            scale,
            opacity: surfaceOpacity,
          }}
        >
          <motion.div
            className="absolute top-0 left-0 flex flex-col"
            style={{ width: viewport.width, height: viewport.height, opacity: contentOpacity }}
          >
            {children}
          </motion.div>
        </motion.div>
        {/* Leaving, the main dock takes its place again at once, over the view as it shrinks. */}
        <div style={{ visibility: isPresent ? undefined : 'hidden' }}>{dock}</div>
      </div>
      {/* The card's face, over the surface and cut off at its edge with it, but outside the
        dialog: it is only the card's look in motion, not more of the view to read. */}
      <motion.div
        aria-hidden
        inert
        className="pointer-events-none fixed top-0 left-0 z-40 overflow-hidden"
        style={{
          x,
          y,
          width,
          height,
          borderRadius,
          scale,
          opacity: faceOpacity,
          clipPath: faceClip,
        }}
      >
        <div ref={faceHost} className="absolute top-0 left-0" />
      </motion.div>
    </>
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
            {/* Never due, so with no due line to stand against. */}
            {tracker.scheduleType !== 'none' && (
              <DueLineMeter
                className="mt-3"
                status={state.status}
                lead={state.lead}
                severity={state.severity}
                priority={tracker.priority}
              />
            )}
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
          counted={tracker.scheduleType === 'usage'}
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
