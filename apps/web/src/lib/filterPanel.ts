import { motionValue, useMotionValue, useReducedMotion } from 'motion/react';
import { type RefObject, useLayoutEffect, useMemo } from 'react';
import type { TabPath } from './dockState';
import { useDesktop, useElementWidth } from './media';
import {
  afterPaint,
  animateSteady,
  animateSteadySpring,
  curves,
  springs,
  stopSteady,
} from './motion';
import { usePageSurface } from './pageSurface';
import { insetForLeft, PAGE_MAX, type PageBox, restWidth, usePaneGeometry } from './splitView';
import { createStore } from './store';

/**
 * A desktop page's search and filter panel. The page offers one while it is open, with how many
 * filters are on; the side dock then shows a button below New tracker that opens it, and the
 * panel stands as a glass card beside the dock.
 */
export const filterPanel = createStore<{ page: TabPath; count: number } | null>(null);
export const filterPanelOpen = createStore(false);

/** The panel's width, in CSS pixels. */
export const FILTER_PANEL_WIDTH = 320;
/** The panel's `id`, which the dock's button controls. */
export const FILTER_PANEL_ID = 'filter-panel';

/**
 * How far into the page column the page's content must start to clear the panel. The panel stands
 * 0.75rem from the dock, where the column starts 1rem from it, so its right edge is
 * `FILTER_PANEL_WIDTH - 4` into the column. The content keeps 2rem from it, which the page's
 * `md:px-8` already pads; so does the header's corner, 1.25rem left of the content.
 */
const REACH = FILTER_PANEL_WIDTH - 4;

/**
 * How far the panel has come in: 0 gone, 1 in place. The panel, and the page and header it moves
 * aside, all follow this one value, so they travel together on the same spring.
 */
export const filterPanelReveal = motionValue(0);

/**
 * Brings the panel in while `open`, and takes it away. Called once, by the panel. Opening waits
 * until the panel's sections have been drawn, so mounting them does not eat the first frames;
 * the spring runs by frames, so a slow one is followed by the next step rather than a jump.
 * Reduced motion fades it in place.
 */
export function useFilterPanelReveal(open: boolean) {
  const reduced = useReducedMotion();
  useLayoutEffect(() => {
    const target = open ? 1 : 0;
    if (filterPanelReveal.get() === target) return;
    const run = () =>
      void (reduced
        ? animateSteady(filterPanelReveal, target, curves.fade)
        : animateSteadySpring(filterPanelReveal, target, springs.pane));
    // A panel already partly in is mounted, and closing mounts nothing: either turns at once.
    const cancel = open && filterPanelReveal.get() === 0 ? afterPaint(run) : (run(), () => {});
    return () => {
      cancel();
      stopSteady(filterPanelReveal);
    };
  }, [open, reduced]);
  useLayoutEffect(
    () => () => {
      stopSteady(filterPanelReveal);
      filterPanelReveal.jump(0);
    },
    [],
  );
}

/** Where a page `width` wide starts its content, `shift` from its left: centred, up to `PAGE_MAX`. */
export function filterPanelContentLeft(width: number, shift: number) {
  return shift + Math.max(0, (width - shift - PAGE_MAX) / 2);
}

/** The shift at which a page `width` wide starts its content at `left`: `filterPanelContentLeft`'s inverse. */
export function filterPanelShiftAt(width: number, left: number) {
  return insetForLeft(width, left);
}

/**
 * How far a page `width` wide moves its content aside for the open panel. A page with room in its
 * gutter for the panel leaves its content where it is; one without gives up only as much width as
 * the panel needs, and its content then centres in what is left. Published as
 * `--filter-panel-shift` on the page's header host, which its fixed header follows.
 */
export function filterPanelShift(width: number) {
  return Math.round(Math.max(0, Math.min(REACH, 2 * REACH + PAGE_MAX - width)));
}

/**
 * How the page whose content `page` wraps moves aside for its open panel: `shift`, the padding
 * that lays its content out beside the panel, and `x`, which draws it at where the panel's reveal
 * has got to. The content takes its new width at once and slides there with the panel, so a
 * gallery re-lays its cards out once rather than on every frame. The page's header, which holds
 * little, follows frame by frame through `--filter-panel-shift`, so its corners keep to the
 * screen's edges while its middle stays over the content. Only the page on screen moves, so the
 * one a swipe or tab is leaving for does not. Reduced motion moves both at once.
 */
export function useFilterPanelShift(page: RefObject<HTMLElement | null>) {
  const desktop = useDesktop();
  const open = filterPanelOpen.use();
  const reduced = useReducedMotion();
  const surface = usePageSurface();
  const active = surface?.active ?? true;
  // On the page's own header host, so only its header follows, not one the pager brings in.
  const host = surface?.headerHost ?? null;
  const measured = useElementWidth(page);
  // The shell's column, which takes its width beside a tracker's pane in the same commit as the
  // page does: measured, the page would be laid out a frame at its old shift.
  const geometry = usePaneGeometry();
  const width = desktop && geometry ? restWidth(geometry) : measured;
  const reaches = desktop && active;
  const reach = reaches ? filterPanelShift(width) : 0;
  const shift = open ? reach : 0;
  const x = useMotionValue(0);
  useLayoutEffect(() => {
    const target = host ?? document.documentElement;
    const from = filterPanelContentLeft(width, 0);
    const to = filterPanelContentLeft(width, reach);
    const laidOut = filterPanelContentLeft(width, shift);
    const update = () => {
      const reveal = reduced ? Number(shift > 0) : filterPanelReveal.get();
      const left = from + (to - from) * reveal;
      x.set(left - laidOut);
      target.style.setProperty('--filter-panel-shift', `${filterPanelShiftAt(width, left)}px`);
    };
    update();
    const stop = filterPanelReveal.on('change', update);
    return () => {
      stop();
      target.style.removeProperty('--filter-panel-shift');
    };
  }, [width, reach, shift, reduced, host, x]);
  // Where the page's content is drawn in a column of any width, as the panel has it now, which
  // a tracker's pane glides it between (`Page`). Only a desktop has the panel, and only there is
  // the page as wide as `PAGE_MAX`: narrower, the page finds its own box.
  const box = useMemo<PageBox | undefined>(
    () =>
      desktop
        ? {
            at: (column) => {
              const reachAt = reaches ? filterPanelShift(column) : 0;
              const from = filterPanelContentLeft(column, 0);
              const to = filterPanelContentLeft(column, reachAt);
              const reveal = reduced ? Number(open && reachAt > 0) : filterPanelReveal.get();
              const laidOut = open ? reachAt : 0;
              return {
                left: from + (to - from) * reveal,
                width: Math.min(PAGE_MAX, column - laidOut),
              };
            },
            follows: filterPanelReveal,
          }
        : undefined,
    [desktop, reaches, open, reduced],
  );
  return { shift, x, box };
}
