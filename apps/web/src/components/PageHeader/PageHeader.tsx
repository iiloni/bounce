import { Link } from '@tanstack/react-router';
import { Settings, X } from 'lucide-react';
import {
  AnimatePresence,
  animate,
  type MotionValue,
  motion,
  useMotionValue,
  useMotionValueEvent,
  useReducedMotion,
  useScroll,
  useTransform,
} from 'motion/react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AccountSwitcher } from '@/components/AccountSwitcher/AccountSwitcher';
import { BrandLockup } from '@/components/BrandLockup/BrandLockup';
import { Hint } from '@/components/Hint/Hint';
import { PageColumnLayer } from '@/components/PageColumnLayer/PageColumnLayer';
import { usePageTopBlur } from '@/components/PageTopBlur/PageTopBlur';
import { SyncIndicator } from '@/components/SyncIndicator/SyncIndicator';
import { UpdateDot } from '@/components/UpdateDot/UpdateDot';
import { springs } from '@/lib/motion';
import { usePageSurface } from '@/lib/pageSurface';
import { pageBounceY } from '@/lib/scrollBounce';
import { type PageBox, useHeaderGutterShift } from '@/lib/splitView';
import { UPDATE_READY_DESCRIPTION, useUpdateReady } from '@/lib/updateReady';
import { cn } from '@/lib/utils';

/**
 * Catch's: while trackers are selected, a close button and the count take the top left, and the
 * top right toolbar turns into the selection's actions.
 */
export type HeaderSelection = {
  count: number;
  /** How many of them a search or filter hides. */
  hidden?: number;
  onClose: () => void;
  actions: ReactNode;
};

/** How far below the header's row the large title rests. */
const TITLE_REST_Y = 66;
/**
 * The scroll at which the title leaves for its corner. Until then it rides the page, so the
 * content below keeps its place under it and a nudge (or the start of a system swipe) leaves
 * the header as it is.
 */
const TITLE_COLLAPSE_AT = 20;
/** The title pill's text size and side padding. */
const PILL_FONT_SIZE = 17;
const PILL_PADDING = 14;
const TITLE_FONT_SIZE = 42;

const slide = { ...springs.smooth, visualDuration: 0.3 };
// The title turns the corner instead of cutting it: it moves aside before it rises into the
// row, and drops out of the row before it moves back.
const lead = { ...slide, delay: 0 };
const follow = { ...slide, delay: 0.1 };

/**
 * The header of every page, Catch's: a fixed header whose large centred title moves into the
 * top left corner as a glass pill once the page has scrolled a little, taking the brand's
 * place there, with the page's controls in a toolbar at the top right. The controls keep to the
 * page column; the blur behind them spans the screen (`PageTopBlur`).
 */
export function PageHeader({
  title,
  selection = null,
  offsetY,
  box,
}: {
  title: string;
  selection?: HeaderSelection | null;
  /** How far a pull that closes the page has moved it, which the header rides (`Page`). */
  offsetY?: MotionValue<number>;
  /** Where the page's widest box sits, for a page that moves it aside for a panel (`Page`). */
  box?: PageBox;
}) {
  const pageSurface = usePageSurface();
  const { scrollY: windowScrollY } = useScroll();
  const scrollY = pageSurface?.scrollY ?? windowScrollY;
  const reducedMotion = useReducedMotion();
  const scrollAnimation = useRef<ReturnType<typeof animate> | null>(null);
  // Not `window.scrollY`: on mount it still holds the previous page's scroll until the router
  // resets it, and `scrollY` would never report a change to correct it.
  const [collapsed, setCollapsed] = useState(() => scrollY.get() >= TITLE_COLLAPSE_AT);
  useMotionValueEvent(scrollY, 'change', (latest) => setCollapsed(latest >= TITLE_COLLAPSE_AT));
  const across = collapsed ? lead : follow;
  const titleSlide = {
    ...slide,
    left: across,
    x: across,
    marginLeft: across,
    fontSize: across,
    paddingInline: across,
  };
  // How far the title has risen into its corner, from 0 riding the page to 1 in the row.
  const rise = useMotionValue(collapsed ? 1 : 0);
  useEffect(() => {
    const target = collapsed ? 1 : 0;
    if (reducedMotion) return rise.jump(target);
    const animation = animate(rise, target, { ...(collapsed ? follow : lead), restDelta: 0.001 });
    return () => animation.stop();
  }, [collapsed, reducedMotion, rise]);
  // The expanded title follows the page, its bounce off the top included; only the move into
  // the corner is animated. It is a mix of the two places rather than an offset added to the
  // page's: a fling that leaves the top 20 px in a frame would otherwise drop the title as far
  // at once, as it turns back from a pill.
  const titleY = useTransform(() => {
    const riding = TITLE_REST_Y - Math.min(Math.max(scrollY.get(), 0), TITLE_COLLAPSE_AT);
    return riding * (1 - rise.get()) + Math.max(pageBounceY.get(), 0);
  });
  // What sits in the left corner stays over the page's edge while a tracker's pane slides, as
  // the title's pill does once it is there; the centred title keeps to the middle.
  const cornerShift = useHeaderGutterShift(box);
  const titleShift = useTransform(() => (collapsed ? cornerShift.get() : 0));
  // The blur under the header spans the screen beside the column (`PageTopBlur`), so only the page
  // on screen drives it.
  usePageTopBlur(pageSurface?.active ?? true, collapsed, offsetY);

  useEffect(() => {
    const stop = () => scrollAnimation.current?.stop();
    const events = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;
    for (const event of events) window.addEventListener(event, stop, { passive: true });
    return () => {
      stop();
      for (const event of events) window.removeEventListener(event, stop);
    };
  }, []);

  function scrollToTop() {
    scrollAnimation.current?.stop();
    if (reducedMotion) {
      window.scrollTo({ top: 0, behavior: 'instant' });
      return;
    }
    // Native smooth scrolling takes longer the further down the page is.
    scrollAnimation.current = animate(window.scrollY, 0, {
      duration: 0.18,
      ease: 'easeOut',
      onUpdate: (top) => window.scrollTo({ top, behavior: 'instant' }),
    });
  }

  const header = (
    <PageColumnLayer>
      <motion.header
        data-page-header=""
        // A page's search and filter panel moves its header aside with it, frame by frame, as it
        // comes and goes (`lib/filterPanel.ts`).
        className="pointer-events-auto absolute top-0 right-0 left-[var(--filter-panel-shift,0px)] pt-[var(--safe-top)]"
        style={{ x: pageSurface?.x, y: offsetY }}
      >
        <div className="relative mx-auto h-[var(--header-height)] max-w-7xl pr-[var(--safe-right)] pl-[var(--safe-left)]">
          {/* Fixed, not in the page: scrolling would carry it under the system status bar. */}
          <motion.div
            // A sync indicator with a button would cover the wordmark on a phone: only the icon fits.
            className="pointer-events-none absolute top-1 left-3 flex h-[50px] origin-left items-center max-sm:in-[header:has([data-sync-indicator]_button)]:w-12"
            style={{ x: cornerShift }}
            initial={false}
            animate={{
              opacity: collapsed || selection ? 0 : 1,
              scale: collapsed || selection ? 0.85 : 1,
            }}
            transition={collapsed || selection ? { duration: 0.16 } : slide}
            aria-hidden={collapsed || Boolean(selection)}
          >
            <BrandLockup orientation="horizontal" iconSize={28} />
          </motion.div>
          <motion.div
            className="pointer-events-none absolute inset-x-0 top-1 h-[50px]"
            style={{ x: titleShift, y: titleY }}
            // The selection's count takes the corner the title's pill would.
            initial={false}
            animate={{ opacity: selection && collapsed ? 0 : 1 }}
            transition={{ duration: 0.16 }}
          >
            <motion.div
              className="absolute flex h-full max-w-[calc(100%-1.5rem)] items-center rounded-[var(--dock-radius)]"
              initial={false}
              // `x` stays in percent and the corner's inset is a margin: Motion cannot interpolate
              // between pixels and percent, and the title shot past the centre on its way back.
              animate={{
                left: collapsed ? '0%' : '50%',
                x: collapsed ? '0%' : '-50%',
                marginLeft: collapsed ? 12 : 0,
                fontSize: collapsed ? PILL_FONT_SIZE : TITLE_FONT_SIZE,
                paddingInline: collapsed ? PILL_PADDING : 0,
              }}
              transition={titleSlide}
            >
              <motion.span
                aria-hidden
                className="glass absolute inset-0 rounded-[var(--dock-radius)]"
                initial={false}
                animate={{ opacity: collapsed ? 1 : 0 }}
                transition={slide}
              />
              <h1 className="relative min-w-0 overflow-hidden whitespace-nowrap font-display font-extrabold leading-none tracking-[-0.03em]">
                {title}
              </h1>
              <button
                type="button"
                aria-label="Scroll to top"
                disabled={!collapsed || Boolean(selection)}
                className="pointer-events-auto absolute inset-0 rounded-[var(--dock-radius)] outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none"
                onClick={scrollToTop}
              />
            </motion.div>
          </motion.div>
          <AnimatePresence initial={false}>
            {selection && (
              <motion.div
                key="selection"
                className="absolute top-1 left-3 flex h-[50px] items-center rounded-[var(--dock-radius)] p-1"
                initial={{ opacity: 0, scale: 0.92 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.92, transition: { duration: 0.16 } }}
                transition={springs.smooth}
                style={{ originX: 0, x: cornerShift }}
              >
                <span aria-hidden className="glass absolute inset-0 rounded-[var(--dock-radius)]" />
                <SelectionCount selection={selection} />
              </motion.div>
            )}
          </AnimatePresence>
          <HeaderToolbar glass={collapsed || Boolean(selection)} actions={selection?.actions} />
        </div>
      </motion.header>
    </PageColumnLayer>
  );
  return (
    <>
      {pageSurface
        ? pageSurface.headerHost && createPortal(header, pageSurface.headerHost)
        : header}
      <div aria-hidden className="h-[calc(var(--safe-top)+var(--header-height)+4rem)]" />
    </>
  );
}

/**
 * The page's controls in the header's top right corner: why changes are not syncing,
 * Settings and the account. Flat on the page at rest, they gain glass with the title's pill.
 */
function HeaderToolbar({ glass, actions }: { glass: boolean; actions?: ReactNode }) {
  const updateReady = useUpdateReady();
  return (
    <div className="absolute top-1 right-3 flex h-[50px] items-center gap-1 rounded-[var(--dock-radius)] p-1">
      <motion.span
        aria-hidden
        className="glass absolute inset-0 rounded-[var(--dock-radius)]"
        initial={false}
        animate={{ opacity: glass ? 1 : 0 }}
        transition={{ ...springs.smooth, visualDuration: 0.3 }}
      />
      <AnimatePresence initial={false} mode="popLayout">
        <motion.div
          key={actions ? 'selection' : 'page'}
          className="relative flex items-center gap-1"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.12 } }}
          transition={{ duration: 0.2 }}
        >
          {actions ?? (
            <>
              <span className="relative flex items-center">
                <SyncIndicator />
              </span>
              <Hint label="Settings" side="bottom">
                <Link
                  to="/settings/appearance"
                  aria-label="Settings"
                  aria-description={updateReady ? UPDATE_READY_DESCRIPTION : undefined}
                  className={cn(
                    'relative flex size-11 items-center justify-center rounded-full outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring',
                    'aria-[current=page]:bg-foreground/[0.07]',
                  )}
                >
                  <Settings className="size-5" aria-hidden />
                  <UpdateDot className="absolute top-2 right-2" />
                </Link>
              </Hint>
              <span className="relative">
                <AccountSwitcher />
              </span>
            </>
          )}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

/** Catch's close button and count of what is selected, which rolls as it changes. */
function SelectionCount({
  selection: { count, hidden = 0, onClose },
}: {
  selection: HeaderSelection;
}) {
  const label = `${count} selected${hidden > 0 ? `, ${hidden} hidden by search or filters` : ''}`;
  return (
    <>
      <motion.button
        type="button"
        aria-label="Clear selection"
        onClick={onClose}
        whileTap={{ scale: 0.9 }}
        transition={springs.snappy}
        className="relative flex size-11 cursor-pointer items-center justify-center rounded-full outline-none hover:bg-foreground/[0.06] focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <X className="size-[22px]" aria-hidden />
      </motion.button>
      <span
        role="status"
        aria-label={label}
        className="relative flex items-baseline gap-1.5 overflow-hidden pr-3 pl-1 font-semibold text-[1.0625rem] tabular-nums"
      >
        <AnimatePresence initial={false} mode="popLayout">
          <motion.span
            key={count}
            aria-hidden
            initial={{ y: '100%', opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: '-100%', opacity: 0 }}
            transition={springs.snappy}
          >
            {count}
          </motion.span>
        </AnimatePresence>
        {hidden > 0 && (
          <span aria-hidden className="font-normal text-muted-foreground text-sm">
            {hidden} hidden
          </span>
        )}
      </span>
    </>
  );
}
