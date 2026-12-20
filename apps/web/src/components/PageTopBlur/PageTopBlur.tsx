import { type MotionValue, motion, useMotionValue } from 'motion/react';
import { useLayoutEffect } from 'react';
import { createStore } from '@/lib/store';

type TopBlurState = {
  /** Whether the page has scrolled its title into the corner, which brings the blur in. */
  collapsed: boolean;
  /** How far a pull that closes the page has moved its header, which the blur rides. */
  offsetY?: MotionValue<number>;
};

/** What the header of the page on screen asks of the top blur, or null without one. */
export const pageTopBlur = createStore<TopBlurState | null>(null);

/**
 * Hands the page's state to the top blur while `owns` says its header is the one on screen: a page
 * the pager is bringing in or taking away leaves it to the active one.
 */
export function usePageTopBlur(
  owns: boolean,
  collapsed: boolean,
  offsetY: MotionValue<number> | undefined,
) {
  useLayoutEffect(() => {
    if (!owns) return;
    const state = { collapsed, offsetY };
    pageTopBlur.set(state);
    return () => {
      if (pageTopBlur.get() === state) pageTopBlur.set(null);
    };
  }, [owns, collapsed, offsetY]);
}

/**
 * The glass that pages scroll under at the top of the screen, Catch's, across the whole viewport:
 * behind a desktop's side dock, the filter panel and a tracker's pane, so no seam shows where the
 * page column ends. It is one for the shell, not one per page, so it stands still while the pager
 * slides pages under it rather than carrying an edge across the screen. Before the page column in
 * the document, at the header's z-index, so the header's controls, the filter panel and the pane
 * sit over it, and the page under it.
 */
export function PageTopBlur() {
  const state = pageTopBlur.use();
  const still = useMotionValue(0);
  return (
    <motion.div
      aria-hidden
      data-page-top-blur=""
      className="page-top-blur pointer-events-none fixed inset-x-0 top-0 z-30 h-[calc(var(--safe-top)+8rem)]"
      initial={false}
      animate={{ opacity: state?.collapsed ? 1 : 0 }}
      transition={{ duration: 0.2 }}
      style={{ y: state?.offsetY ?? still }}
    />
  );
}
