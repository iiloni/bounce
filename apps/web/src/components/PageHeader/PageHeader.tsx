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
import { useDesktop } from '@/lib/media';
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

/**
 * The header of every page. A phone gets Catch's: a fixed header whose large centred title
 * moves into the top left corner as a glass pill once the page has scrolled a little, taking
 * the brand's place there, with the page's controls in a toolbar at the top right. A desktop
 * gets Throw's: a large title at the top of the page, beside the rail that carries the brand
 * and the controls.
 */
export function PageHeader({ title }: { title: string }) {
  return useDesktop() ? <DesktopHeader title={title} /> : <PhoneHeader title={title} />;
}

function DesktopHeader({ title }: { title: string }) {
  return (
    <header
      data-page-header=""
      className="px-8 pt-[calc(var(--safe-top)+2rem)] pb-6 pl-[max(2rem,var(--safe-left))]"
    >
      <h1 className="truncate font-display font-extrabold text-[clamp(1.75rem,3vw,2.625rem)] leading-tight tracking-[-0.03em]">
        {title}
      </h1>
    </header>
  );
}

function PhoneHeader({ title }: { title: string }) {
  const pageSurface = usePageSurface();
  const { scrollY: windowScrollY } = useScroll();
  const scrollY = pageSurface?.scrollY ?? windowScrollY;
  const reducedMotion = useReducedMotion();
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
      className="fixed top-0 right-[var(--detail-pane,0px)] left-0 z-30 pt-[var(--safe-top)]"
      style={{ x: pageSurface?.x }}
    >
      <motion.div
        aria-hidden
        className="page-top-blur pointer-events-none absolute inset-x-0 top-0 h-[calc(var(--safe-top)+8rem)]"
        initial={false}
        animate={{ opacity: collapsed ? 1 : 0 }}
        transition={{ duration: 0.2 }}
      />
      <div className="relative mx-auto h-[var(--header-height)] max-w-7xl pr-[var(--safe-right)] pl-[var(--safe-left)]">
        {/* Fixed, not in the page: scrolling would carry it under the system status bar. */}
        <motion.div
          className="pointer-events-none absolute top-1 left-3 flex h-[50px] origin-left items-center"
          initial={false}
          animate={{ opacity: collapsed ? 0 : 1, scale: collapsed ? 0.85 : 1 }}
          transition={collapsed ? { duration: 0.16 } : slide}
          aria-hidden={collapsed}
        >
          <BrandLockup size="small" />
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
 * The phone's page controls in the header's top right corner: why changes are not syncing,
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
          to="/settings/account"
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
