import { type RefObject, useLayoutEffect } from 'react';
import type { TabPath } from './dockState';
import { useDesktop, useElementWidth } from './media';
import { usePageSurface } from './pageSurface';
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
/** `Page`'s widest content, `md:max-w-7xl`. */
const PAGE_MAX = 1280;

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
 * How far the page whose content `page` wraps moves aside for its open panel, published for its
 * header. Only the page on screen moves, so the one a swipe or tab is leaving for does not.
 */
export function useFilterPanelShift(page: RefObject<HTMLElement | null>) {
  const desktop = useDesktop();
  const open = filterPanelOpen.use();
  const surface = usePageSurface();
  const active = surface?.active ?? true;
  // On the page's own header host, so only its header follows, not one the pager brings in.
  const host = surface?.headerHost ?? null;
  const width = useElementWidth(page);
  const shift = desktop && open && active ? filterPanelShift(width) : 0;
  useLayoutEffect(() => {
    const target = host ?? document.documentElement;
    target.style.setProperty('--filter-panel-shift', `${shift}px`);
    return () => {
      target.style.removeProperty('--filter-panel-shift');
    };
  }, [shift, host]);
  return shift;
}
