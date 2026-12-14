import { Link, useNavigate, useRouterState } from '@tanstack/react-router';
import {
  Activity,
  ChartColumn,
  Check,
  ChevronLeft,
  ChevronRight,
  ListChecks,
  Plus,
  SlidersHorizontal,
} from 'lucide-react';
import {
  AnimatePresence,
  animate,
  type MotionValue,
  motion,
  useMotionValue,
  useReducedMotion,
  useTransform,
} from 'motion/react';
import { type PointerEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Hint } from '@/components/Hint/Hint';
import {
  SettingsTabPicker,
  SettingsTabSelector,
} from '@/components/SettingsTabPicker/SettingsTabPicker';
import { StepDots } from '@/components/StepDots/StepDots';
import { useBackHandler } from '@/lib/backButton';
import { dockScrollProgress, useDockScroll } from '@/lib/dockScroll';
import {
  isTabPath,
  lastMainPage,
  pageSwipePosition,
  TAB_PATHS,
  type TabPath,
} from '@/lib/dockState';
import { FILTER_PANEL_ID, filterPanel, filterPanelOpen } from '@/lib/filterPanel';
import { haptics } from '@/lib/haptics';
import { springs } from '@/lib/motion';
import { isSettingsPath, type SettingsPath, settingsPageFor, useAdminAccess } from '@/lib/settings';
import { useSettingsSwipeY } from '@/lib/settingsSwipe';
import { type TrackerFormDock, trackerFormDock } from '@/lib/trackerFormDock';
import { BOUNCE_WIDTH, DOCK_BUTTON_WIDTH, trackerDockAction } from '@/lib/trackerTransition';
import { closeTracker, openTrackerId } from '@/lib/trackerView';
import { cn } from '@/lib/utils';

const TABS = [
  { path: '/', label: 'Pulse', icon: Activity },
  { path: '/trackers', label: 'Trackers', icon: ListChecks },
  { path: '/insights', label: 'Insights', icon: ChartColumn },
] as const satisfies ReadonlyArray<{ path: TabPath; label: string; icon: unknown }>;

/** The open tab, if a main page is open, and what the detached button does there. */
function useDockState() {
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const tab = isTabPath(pathname) ? pathname : null;
  useEffect(() => {
    if (tab) lastMainPage.set(tab);
  }, [tab]);
  return {
    pathname,
    tab,
    back: () => {
      haptics.selection();
      void navigate({ to: lastMainPage.get() });
    },
    create: () => {
      haptics.toggle();
      void navigate({ to: '/trackers/new' });
    },
  };
}

/**
 * Catch's floating glass tab bar with a detached create button, for phones. Its tabs are the
 * three main pages, and its indicator follows a swipe between them; the button opens the new
 * tracker page. In Settings the tabs become a picker for its pages, as Catch's do. Pages other
 * than the three, such as Settings, have no tab chosen, and the button becomes Back to the page
 * they came from. The new tracker form takes the dock instead: its way back and step dots in place
 * of the tabs, and the button widened into its Next (`lib/trackerFormDock.ts`). It slides away as
 * the page scrolls down, and back as it scrolls up, but for the form's. While a tracker `covered` the screen, its own dock stood in for this
 * one in the same glass; coming back, the tabs spring in again and Bounce narrows back into New
 * tracker, as Catch's dock turns back from a note.
 */
export function Dock({ covered = false }: { covered?: boolean }) {
  const { pathname, tab, back, create } = useDockState();
  const navigate = useNavigate();
  const swipePosition = pageSwipePosition.use();
  const dockRef = useRef<HTMLDivElement>(null);
  const inSettings = isSettingsPath(pathname);
  const settingsPage = settingsPageFor(pathname);
  const admin = useAdminAccess();
  // The picker belongs to the page it was opened on, so it is closed on the next.
  const [pickerOn, setPickerOn] = useState<string | null>(null);
  const picking = inSettings && pickerOn === pathname;
  const [hovered, setHovered] = useState<SettingsPath | null>(null);
  const pickerRoot = useRef<HTMLDivElement>(null);
  // The new tracker form's way back and on, which stay in reach while it scrolls.
  const form = trackerFormDock.use();
  const scrollHidden = useDockScroll(pathname, !swipePosition && !picking && !form, dockRef);

  const closePicker = () => setPickerOn(null);
  useBackHandler(picking, closePicker);
  useEffect(() => {
    if (!picking) return;
    const outside = (event: Event) => {
      if (!(event.target instanceof Node) || !pickerRoot.current?.contains(event.target))
        setPickerOn(null);
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setPickerOn(null);
      pickerRoot.current?.querySelector<HTMLElement>('[data-settings-selector]')?.focus();
    };
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('keydown', onEscape);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('keydown', onEscape);
    };
  }, [picking]);

  function selectSettingsPage(path: SettingsPath) {
    setPickerOn(null);
    setHovered(null);
    if (path === settingsPage?.path) return;
    haptics.selection();
    // Moving between pages of Settings replaces history, so Back leaves it in one step.
    void navigate({ to: path, replace: true });
  }
  // A pull that closes Settings or the new tracker page moves the whole of it, the dock too, as
  // Catch's does (`Page`'s `onPull`).
  const pullY = useSettingsSwipeY();
  const pulled = inSettings || form !== null;
  const dockY = useTransform(() => {
    const y = pulled ? pullY.get() : 0;
    const progress = dockScrollProgress.get();
    return progress === 0
      ? y
      : `calc(${y}px + ${progress} * (var(--dock-height) + var(--dock-bottom) + 1.5rem))`;
  });

  return (
    <motion.div
      ref={dockRef}
      data-dock=""
      data-scroll-hidden={scrollHidden}
      style={{ y: dockY }}
      className="pointer-events-none fixed inset-x-0 bottom-[var(--dock-bottom)] z-[var(--dock-z,40)] flex justify-center overflow-x-clip pr-[calc(var(--detail-pane,0px)+max(0.75rem,var(--safe-right)))] pl-[max(0.75rem,var(--safe-left))]"
    >
      <motion.div
        ref={pickerRoot}
        className="pointer-events-auto relative flex w-full max-w-md items-end"
        initial={{ opacity: 0, y: 24 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ ...springs.smooth, bounce: 0 }}
      >
        <SettingsTabPicker
          open={picking}
          admin={admin}
          current={settingsPage}
          hovered={hovered}
          onSelect={selectSettingsPage}
          onClose={() => {
            closePicker();
            pickerRoot.current?.querySelector<HTMLElement>('[data-settings-selector]')?.focus();
          }}
        />
        <div className="relative isolate min-h-[var(--dock-height)] min-w-0 flex-1 rounded-[var(--dock-radius)] border border-transparent">
          <span
            aria-hidden
            className="glass pointer-events-none absolute -inset-px rounded-[inherit]"
          />
          <AnimatePresence initial={false}>
            {form ? (
              <FormDockBar key="form" form={form} />
            ) : inSettings ? (
              <SettingsTabSelector
                key="settings"
                current={settingsPage}
                open={picking}
                onOpenChange={(open) => setPickerOn(open ? pathname : null)}
                onHover={setHovered}
                onSelect={selectSettingsPage}
                pickerRoot={pickerRoot}
              />
            ) : (
              <motion.div
                key="tabs"
                className="absolute inset-0"
                initial={{ opacity: 0, scale: 0.92 }}
                animate={covered ? { opacity: 0, scale: 0.92 } : { opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.92, transition: { duration: 0.16 } }}
                transition={covered ? { duration: 0 } : springs.smooth}
              >
                <Tabs active={tab} swipePosition={swipePosition} />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        {form ? (
          <FormDockButton form={form} />
        ) : (
          <DockActionButton
            back={tab === null}
            onBack={back}
            onCreate={create}
            standIn={covered ? trackerDockAction.get() : null}
          />
        )}
      </motion.div>
    </motion.div>
  );
}

/**
 * The new tracker form's way back in place of the tabs, as a tracker's dock stands in for them:
 * Cancel on its first step, Back a step after it, and how far through the steps it is.
 */
function FormDockBar({ form }: { form: TrackerFormDock }) {
  return (
    <motion.div
      className="absolute inset-0 flex items-center gap-2 p-1 pr-5"
      initial={{ opacity: 0, scale: 0.92 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.92, transition: { duration: 0.16 } }}
      transition={springs.smooth}
    >
      <motion.button
        type="button"
        onClick={() => {
          haptics.selection();
          form.back();
        }}
        whileTap={{ scale: 0.94 }}
        transition={springs.snappy}
        className="flex h-full items-center gap-1 rounded-[calc(var(--dock-radius)-0.25rem)] pr-4 pl-3 font-medium outline-none transition-colors hover:bg-foreground/[0.05] focus-visible:ring-2 focus-visible:ring-ring/70"
      >
        {!form.first && <ChevronLeft className="size-5" aria-hidden />}
        {form.first ? 'Cancel' : 'Back'}
      </motion.button>
      <StepDots step={form.step} steps={form.needed} className="ml-auto" />
    </motion.div>
  );
}

/**
 * New tracker widened into the form's Next, then Create, as it widens into Bounce for a tracker:
 * the form's submit button, though it stands in the dock (`lib/trackerFormDock.ts`).
 */
function FormDockButton({ form }: { form: TrackerFormDock }) {
  const reduced = useReducedMotion();
  return (
    <motion.button
      type="submit"
      form={form.form}
      disabled={form.waiting}
      initial={reduced ? false : { width: DOCK_BUTTON_WIDTH }}
      animate={{ width: BOUNCE_WIDTH }}
      whileTap={{ scale: 0.88 }}
      transition={{ default: springs.smooth, scale: springs.snappy }}
      className="relative ml-3 flex h-[var(--dock-height)] shrink-0 items-center justify-center rounded-[var(--dock-radius)] bg-brand font-semibold text-brand-foreground shadow-[0_8px_24px_-6px_var(--glass-shadow),inset_0_1px_0_rgb(255_255_255/0.25)] outline-none transition-opacity focus-visible:ring-2 focus-visible:ring-ring/70 disabled:opacity-80"
    >
      <AnimatePresence initial={false} mode="popLayout">
        <motion.span
          key={form.creates ? 'create' : 'next'}
          className="flex items-center gap-1 whitespace-nowrap"
          initial={reduced ? { opacity: 0 } : { scale: 0.4, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={reduced ? { opacity: 0 } : { scale: 0.4, opacity: 0 }}
          transition={springs.bouncy}
        >
          {form.creates ? (
            <>
              <Check className="size-5" strokeWidth={2.5} aria-hidden />
              <span>
                Create<span className="sr-only"> tracker</span>
              </span>
            </>
          ) : (
            <>
              <span>Next</span>
              <ChevronRight className="size-5" strokeWidth={2.5} aria-hidden />
            </>
          )}
        </motion.span>
      </AnimatePresence>
    </motion.button>
  );
}

/**
 * The same dock for a desktop, stood on its side at the left edge: the tabs one above another,
 * each named under its icon, and the button below them. A desktop has width to spare and height
 * to keep, so it stays where it is while the page scrolls. A page with a search and filter panel
 * (`lib/filterPanel.ts`) adds a button for it below.
 */
export function SideDock() {
  const { tab, back, create } = useDockState();
  const panel = filterPanel.use();
  return (
    <div
      data-side-dock=""
      className="pointer-events-none fixed inset-y-0 left-[var(--side-dock-left)] z-40 flex w-[var(--side-dock-width)] flex-col justify-center pt-[var(--safe-top)] pb-[var(--safe-bottom)]"
    >
      <motion.div
        className="pointer-events-auto relative flex flex-col"
        initial={{ opacity: 0, x: -24 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ ...springs.smooth, bounce: 0 }}
      >
        <div className="relative isolate h-[calc(3*var(--side-dock-tab)+0.5rem)] rounded-[var(--dock-radius)] border border-transparent">
          <span
            aria-hidden
            className="glass pointer-events-none absolute -inset-px rounded-[inherit]"
          />
          <Tabs active={tab} swipePosition={null} vertical />
        </div>
        <DockActionButton back={tab === null} onBack={back} onCreate={create} vertical />
        <AnimatePresence initial={false}>
          {panel && panel.page === tab && <DockFilterButton key="filters" count={panel.count} />}
        </AnimatePresence>
      </motion.div>
    </div>
  );
}

/** Opens and closes the page's search and filter panel, with how many filters are on. */
function DockFilterButton({ count }: { count: number }) {
  const open = filterPanelOpen.use();
  const label = 'Search and filter';
  return (
    // Hangs below New tracker outside the dock's layout: the dock stays centred where it was, so
    // its tabs never move under the pointer as a page offers or takes away its panel.
    <motion.div
      className="absolute top-full left-0 mt-3 origin-top"
      initial={{ opacity: 0, scale: 0.4 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.4 }}
      transition={springs.smooth}
    >
      <Hint label={count ? `${label} (${count} on)` : label} side="right">
        <motion.button
          type="button"
          aria-label={count ? `${label}, ${count} on` : label}
          aria-expanded={open}
          aria-controls={open ? FILTER_PANEL_ID : undefined}
          data-filter-panel-trigger=""
          onClick={() => {
            haptics.toggle();
            filterPanelOpen.set(!open);
          }}
          whileTap={{ scale: 0.88 }}
          transition={springs.snappy}
          className={cn(
            'glass relative flex size-[var(--side-dock-width)] items-center justify-center rounded-[var(--dock-radius)] outline-none transition-colors duration-300 focus-visible:ring-2 focus-visible:ring-ring/70',
            open || count ? 'text-brand' : 'text-foreground',
          )}
        >
          <SlidersHorizontal className="size-7" strokeWidth={2.25} aria-hidden />
          {count > 0 && (
            <span
              aria-hidden
              className="absolute top-2 right-2 flex h-4 min-w-4 items-center justify-center rounded-full bg-brand px-1 font-semibold text-[0.625rem] text-brand-foreground tabular-nums"
            >
              {count}
            </span>
          )}
        </motion.button>
      </Hint>
    </motion.div>
  );
}

function Tabs({
  active,
  swipePosition,
  vertical = false,
}: {
  active: TabPath | null;
  swipePosition: MotionValue<number> | null;
  vertical?: boolean;
}) {
  const navigate = useNavigate();
  const ref = useRef<HTMLElement>(null);
  // While a finger is down the indicator follows it (scrubbing).
  const [pressed, setPressed] = useState<TabPath | null>(null);
  const shown = pressed ?? active;
  const slot = shown ? TAB_PATHS.indexOf(shown) : -1;
  const position = useMotionValue(Math.max(slot, 0));
  const indicatorOffset = useTransform(position, (value) => `${value * 100}%`);
  const reducedMotion = useReducedMotion();
  useLayoutEffect(() => {
    if (swipePosition && !reducedMotion) {
      const update = () => position.set(swipePosition.get());
      update();
      return swipePosition.on('change', update);
    }
    if (slot < 0) return;
    if (reducedMotion) {
      position.set(slot);
      return;
    }
    if (position.get() === slot) return;
    const animation = animate(position, slot, springs.snappy);
    return () => animation.stop();
  }, [slot, position, swipePosition, reducedMotion]);

  function tabAt(event: PointerEvent<HTMLElement>): TabPath | null {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return active;
    const along = vertical
      ? (event.clientY - box.top) / box.height
      : (event.clientX - box.left) / box.width;
    const index = Math.floor(along * TABS.length);
    return TABS[Math.min(TABS.length - 1, Math.max(0, index))]?.path ?? active;
  }

  function go(path: TabPath) {
    // The open page's own tab closes a tracker open over it, as Back would.
    if (path === active) {
      if (openTrackerId.get() !== null) {
        haptics.selection();
        closeTracker();
      }
      return;
    }
    haptics.selection();
    // Tabs replace history, so the back gesture leaves the app instead of cycling tabs. From
    // Settings a tab is a way back, which Back should undo. A tracker open in the pane beside
    // the page stays open beside the next one.
    void navigate({
      to: path,
      replace: active !== null,
      search: (previous) => ({ tracker: previous.tracker }),
    });
  }

  function onPointerDown(event: PointerEvent<HTMLElement>) {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    setPressed(tabAt(event));
  }

  function onPointerMove(event: PointerEvent<HTMLElement>) {
    if (!pressed) return;
    const next = tabAt(event);
    if (next && next !== pressed) {
      haptics.selection();
      setPressed(next);
    }
  }

  function onPointerUp() {
    if (!pressed) return;
    const target = pressed;
    setPressed(null);
    go(target);
  }

  return (
    <nav
      ref={ref}
      aria-label="Main"
      className={cn(
        'absolute inset-0 grid touch-none select-none p-1 [-webkit-touch-callout:none]',
        vertical ? 'grid-rows-3' : 'grid-cols-3',
      )}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => setPressed(null)}
      onContextMenu={(event) => event.preventDefault()}
    >
      {/* One indicator keeps its painted position when a swipe commits to a new route. */}
      <AnimatePresence initial={false}>
        {(shown !== null || swipePosition) && (
          <motion.span
            key="indicator"
            data-dock-indicator=""
            aria-hidden
            className={cn(
              'pointer-events-none absolute top-1 left-1 rounded-[calc(var(--dock-radius)-0.25rem)] bg-foreground/[0.08] shadow-[inset_0_1px_0_var(--glass-highlight)]',
              vertical
                ? 'right-1 h-[calc((100%_-_0.5rem)/3)]'
                : 'bottom-1 w-[calc((100%_-_0.5rem)/3)]',
            )}
            style={vertical ? { y: indicatorOffset } : { x: indicatorOffset }}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, scale: pressed ? 1.06 : 1 }}
            exit={{ opacity: 0 }}
            transition={springs.snappy}
          />
        )}
      </AnimatePresence>
      {TABS.map((tab, index) => (
        <Link
          key={tab.path}
          to={tab.path}
          aria-label={tab.label}
          aria-current={active === tab.path ? 'page' : undefined}
          draggable={false}
          onDragStart={(event) => event.preventDefault()}
          // The nav handles pointer taps so scrubbing works; the keyboard and other synthesized
          // activations still work without a pointer.
          onClick={(event) => {
            event.preventDefault();
            if (event.detail === 0) go(tab.path);
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            // Firefox gives Enter's native click detail=1, like a pointer click.
            event.preventDefault();
            go(tab.path);
          }}
          className="relative z-0 flex items-center justify-center rounded-[calc(var(--dock-radius)-0.25rem)] text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/70"
        >
          <TabIcon
            icon={tab.icon}
            label={vertical ? tab.label : undefined}
            index={index}
            position={position}
            chosen={shown !== null || swipePosition !== null}
            pressed={pressed === tab.path}
          />
        </Link>
      ))}
    </nav>
  );
}

function TabIcon({
  icon: Icon,
  label,
  index,
  position,
  chosen,
  pressed,
}: {
  icon: typeof Activity;
  /** Shown under the icon where there is room for it: the desktop's dock. */
  label?: string;
  index: number;
  position: MotionValue<number>;
  /** Whether a tab is chosen at all: on Settings none is. */
  chosen: boolean;
  pressed: boolean;
}) {
  const color = useTransform(() => {
    const weight = chosen ? Math.max(0, 1 - Math.abs(index - position.get())) * 100 : 0;
    return `color-mix(in oklab, var(--foreground) ${weight}%, var(--muted-foreground))`;
  });
  return (
    <motion.span
      className="flex flex-col items-center gap-1"
      style={{ color }}
      animate={{ scale: pressed ? 1.12 : 1 }}
      transition={springs.snappy}
    >
      <Icon className="size-6" aria-hidden />
      {label && (
        <span aria-hidden className="font-medium text-[0.6875rem] leading-none">
          {label}
        </span>
      )}
    </motion.span>
  );
}

/** The detached button: New tracker on the main pages, Back elsewhere. One surface for both. */
function DockActionButton({
  back,
  onBack,
  onCreate,
  standIn = null,
  vertical = false,
}: {
  back: boolean;
  onBack: () => void;
  onCreate: () => void;
  /**
   * What a tracker's dock keeps in its place while it stands in for this one: Bounce, which this
   * narrows back from, or nothing, which it grows back out of.
   */
  standIn?: 'bounce' | 'none' | null;
  vertical?: boolean;
}) {
  const folded = standIn === 'none';
  const shown = standIn === 'bounce' ? 'bounce' : back ? 'back' : 'plus';
  return (
    <motion.div
      className={cn('shrink-0', vertical && 'mt-3')}
      initial={
        vertical
          ? { opacity: 0, scale: 0.4 }
          : { opacity: 0, scale: 0.4, width: DOCK_BUTTON_WIDTH, marginLeft: '0.75rem' }
      }
      animate={
        vertical
          ? { opacity: 1, scale: 1 }
          : {
              opacity: folded ? 0 : 1,
              scale: folded ? 0.4 : 1,
              width: folded ? '0rem' : standIn === 'bounce' ? BOUNCE_WIDTH : DOCK_BUTTON_WIDTH,
              marginLeft: folded ? '0rem' : '0.75rem',
            }
      }
      // Hidden meanwhile, it takes the tracker's shape at once, then springs back from it.
      transition={standIn ? { duration: 0 } : springs.smooth}
    >
      <motion.button
        type="button"
        aria-label={back ? 'Back' : 'New tracker'}
        onClick={back ? onBack : onCreate}
        whileTap={{ scale: 0.88 }}
        transition={springs.snappy}
        className={cn(
          'relative flex items-center justify-center rounded-[var(--dock-radius)] outline-none focus-visible:ring-2 focus-visible:ring-ring/70',
          vertical ? 'size-[var(--side-dock-width)]' : 'h-[var(--dock-height)] w-full',
        )}
      >
        <span aria-hidden className="glass absolute inset-0 rounded-[var(--dock-radius)]" />
        <motion.span
          aria-hidden
          className="absolute inset-0 rounded-[var(--dock-radius)] bg-brand shadow-[0_8px_24px_-6px_var(--glass-shadow),inset_0_1px_0_rgb(255_255_255/0.25)]"
          initial={false}
          animate={{ opacity: shown === 'back' ? 0 : 1 }}
          transition={springs.smooth}
        />
        <AnimatePresence initial={false} mode="popLayout">
          {shown === 'bounce' ? (
            <motion.span
              key="bounce"
              aria-hidden
              className="relative flex items-center gap-1.5 whitespace-nowrap font-semibold text-brand-foreground"
              initial={{ scale: 0.4, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.4, opacity: 0 }}
              transition={springs.bouncy}
            >
              <Check className="size-6" strokeWidth={2.5} />
              Bounce
            </motion.span>
          ) : shown === 'back' ? (
            <motion.span
              key="back"
              className="relative text-foreground"
              initial={{ scale: 0.4, opacity: 0, x: 8 }}
              animate={{ scale: 1, opacity: 1, x: 0 }}
              exit={{ scale: 0.4, opacity: 0 }}
              transition={springs.bouncy}
            >
              <ChevronLeft className="size-7" strokeWidth={2.25} aria-hidden />
            </motion.span>
          ) : (
            <motion.span
              key="plus"
              className="relative text-brand-foreground"
              initial={{ scale: 0.4, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.4, opacity: 0 }}
              transition={springs.bouncy}
            >
              <Plus className="size-7" strokeWidth={2.25} aria-hidden />
            </motion.span>
          )}
        </AnimatePresence>
      </motion.button>
    </motion.div>
  );
}
