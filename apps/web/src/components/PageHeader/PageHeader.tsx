import { Link } from '@tanstack/react-router';
import { Settings } from 'lucide-react';
import {
  animate,
  motion,
  useMotionValueEvent,
  useReducedMotion,
  useScroll,
  useTransform,
} from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AccountSwitcher } from '@/components/AccountSwitcher/AccountSwitcher';
import { BrandLockup } from '@/components/BrandLockup/BrandLockup';
import { Hint } from '@/components/Hint/Hint';
import { SyncIndicator } from '@/components/SyncIndicator/SyncIndicator';
import { springs } from '@/lib/motion';
import { usePageSurface } from '@/lib/pageSurface';
import { pageBounceY } from '@/lib/scrollBounce';
import { cn } from '@/lib/utils';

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
/** The smallest a long title shrinks to before it is cut off. */
const MIN_TITLE_FONT_SIZE = 24;
/** The room the title leaves at the header's sides (`max-w-[calc(100%-1.5rem)]`). */
const TITLE_INSET = 24;

/**
 * The large title's size: its full size, or smaller where a long title such as "Categories &
 * tags" would not fit a narrow screen's row. Both widths are watched, so the title fits again
 * as the window turns or its font loads.
 */
function useTitleFontSize() {
  const row = useRef<HTMLDivElement>(null);
  const measure = useRef<HTMLSpanElement>(null);
  const [size, setSize] = useState(TITLE_FONT_SIZE);
  useEffect(() => {
    const rowElement = row.current;
    const measureElement = measure.current;
    if (!rowElement || !measureElement || typeof ResizeObserver === 'undefined') return;
    const fitTitle = () => {
      const natural = measureElement.getBoundingClientRect().width;
      const room = rowElement.getBoundingClientRect().width - TITLE_INSET;
      if (natural <= 0 || room <= 0) return;
      setSize(
        Math.max(
          MIN_TITLE_FONT_SIZE,
          Math.min(TITLE_FONT_SIZE, Math.floor((TITLE_FONT_SIZE * room) / natural)),
        ),
      );
    };
    const observer = new ResizeObserver(fitTitle);
    observer.observe(rowElement);
    observer.observe(measureElement);
    fitTitle();
    return () => observer.disconnect();
  }, []);
  return { row, measure, size };
}

/**
 * The header of every page, Catch's: a fixed header whose large centred title moves into the
 * top left corner as a glass pill once the page has scrolled a little, taking the brand's
 * place there, with the page's controls in a toolbar at the top right.
 */
export function PageHeader({ title }: { title: string }) {
  const pageSurface = usePageSurface();
  const { scrollY: windowScrollY } = useScroll();
  const scrollY = pageSurface?.scrollY ?? windowScrollY;
  const reducedMotion = useReducedMotion();
  const titleSize = useTitleFontSize();
  const scrollAnimation = useRef<ReturnType<typeof animate> | null>(null);
  // Not `window.scrollY`: on mount it still holds the previous page's scroll until the router
  // resets it, and `scrollY` would never report a change to correct it.
  const [collapsed, setCollapsed] = useState(() => scrollY.get() >= TITLE_COLLAPSE_AT);
  useMotionValueEvent(scrollY, 'change', (latest) => setCollapsed(latest >= TITLE_COLLAPSE_AT));
  // The expanded title follows the page, its bounce off the top included; only the move into
  // the corner is animated.
  const titleScrollY = useTransform(
    () =>
      TITLE_REST_Y -
      Math.min(Math.max(scrollY.get(), 0), TITLE_COLLAPSE_AT) +
      Math.max(pageBounceY.get(), 0),
  );
  const slide = { ...springs.smooth, visualDuration: 0.3 };
  // The title turns the corner instead of cutting it: it moves aside before it rises into the
  // row, and drops out of the row before it moves back.
  const lead = { ...slide, delay: 0 };
  const follow = { ...slide, delay: 0.1 };
  const across = collapsed ? lead : follow;
  const titleSlide = {
    ...slide,
    y: collapsed ? follow : lead,
    left: across,
    x: across,
    fontSize: across,
    paddingInline: across,
  };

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
    <motion.header
      data-page-header=""
      className="fixed top-0 right-[var(--detail-pane,0px)] left-[var(--dock-inline-space)] z-30 pt-[var(--safe-top)]"
      style={{ x: pageSurface?.x }}
    >
      <motion.div
        aria-hidden
        className="page-top-blur pointer-events-none absolute inset-x-0 top-0 h-[calc(var(--safe-top)+8rem)]"
        initial={false}
        animate={{ opacity: collapsed ? 1 : 0 }}
        transition={{ duration: 0.2 }}
      />
      <div
        ref={titleSize.row}
        className="relative mx-auto h-[var(--header-height)] max-w-7xl pr-[var(--safe-right)] pl-[var(--safe-left)]"
      >
        {/* The title at its full size, unseen, to measure whether it fits the row. */}
        <span
          ref={titleSize.measure}
          aria-hidden
          className="invisible pointer-events-none absolute top-0 left-0 whitespace-nowrap font-display font-extrabold leading-none tracking-[-0.03em]"
          style={{ fontSize: TITLE_FONT_SIZE }}
        >
          {title}
        </span>
        {/* Fixed, not in the page: scrolling would carry it under the system status bar. */}
        <motion.div
          className="pointer-events-none absolute top-1 left-3 flex h-[50px] origin-left items-center"
          initial={false}
          animate={{ opacity: collapsed ? 0 : 1, scale: collapsed ? 0.85 : 1 }}
          transition={collapsed ? { duration: 0.16 } : slide}
          aria-hidden={collapsed}
        >
          <BrandLockup orientation="horizontal" iconSize={28} />
        </motion.div>
        <motion.div
          className="pointer-events-none absolute inset-x-0 top-1 h-[50px]"
          style={{ y: titleScrollY }}
        >
          <motion.div
            className="absolute flex h-full max-w-[calc(100%-1.5rem)] items-center rounded-[var(--dock-radius)]"
            initial={false}
            animate={{
              left: collapsed ? '0%' : '50%',
              x: collapsed ? 12 : '-50%',
              y: collapsed ? TITLE_COLLAPSE_AT - TITLE_REST_Y : 0,
              fontSize: collapsed ? PILL_FONT_SIZE : titleSize.size,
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
              disabled={!collapsed}
              className="pointer-events-auto absolute inset-0 rounded-[var(--dock-radius)] outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none"
              onClick={scrollToTop}
            />
          </motion.div>
        </motion.div>
        <HeaderToolbar glass={collapsed} />
      </div>
    </motion.header>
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
function HeaderToolbar({ glass }: { glass: boolean }) {
  return (
    <div className="absolute top-1 right-3 flex h-[50px] items-center gap-1 rounded-[var(--dock-radius)] p-1">
      <motion.span
        aria-hidden
        className="glass absolute inset-0 rounded-[var(--dock-radius)]"
        initial={false}
        animate={{ opacity: glass ? 1 : 0 }}
        transition={{ ...springs.smooth, visualDuration: 0.3 }}
      />
      <span className="relative flex items-center">
        <SyncIndicator />
      </span>
      <Hint label="Settings" side="bottom">
        <Link
          to="/settings/appearance"
          aria-label="Settings"
          className={cn(
            'relative flex size-11 items-center justify-center rounded-full outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring',
            'aria-[current=page]:bg-foreground/[0.07]',
          )}
        >
          <Settings className="size-5" aria-hidden />
        </Link>
      </Hint>
      <span className="relative">
        <AccountSwitcher />
      </span>
    </div>
  );
}
