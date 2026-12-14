import { type MotionValue, motionValue, useMotionValue, useReducedMotion } from 'motion/react';
import { createContext, use, useEffect, useLayoutEffect, useState } from 'react';
import { afterPaint, animateSteadySpring, springs, stopSteady } from './motion';
import { createStore } from './store';
import { openTrackerId } from './trackerView';

/**
 * On tablets, unfolded foldables and desktops a tracker's view opens in a pane beside the page
 * instead of covering it (ADR 0008). Landscape phones are wide enough but too short for two
 * panes, and a tracker covers the screen there. Catch's split view, without its note-specific
 * expansion.
 */
const MIN_WIDTH = 672;
const MIN_HEIGHT = 480;
/** The page keeps room for a column of rows, the detail for comfortable lines. */
export const LIST_MIN = 280;
export const DETAIL_MIN = 340;
/** Space between the page and the detail. */
export const GUTTER = 24;
/** The widest a page gets (`max-w-7xl`), which its header's corners keep to. */
export const PAGE_MAX = 1280;
const DEFAULT_RATIO = 0.5;
const STORAGE_KEY = 'bounce-split';

export type Viewport = { width: number; height: number };

/**
 * A screen too small for two panes, as a folded foldable's is. The size decides because a
 * page cannot see a hinge, and a phone on its side or a narrow window suits the same layout.
 */
export function isFolded({ width, height }: Viewport) {
  return width < MIN_WIDTH || height < MIN_HEIGHT;
}

/** How wide the page may be beside a detail, in CSS pixels, out of the `space` beside the dock. */
export function listWidthLimits(space: number) {
  const max = Math.max(LIST_MIN, Math.min(space * 0.7, space - GUTTER - DETAIL_MIN));
  const min = Math.min(max, Math.max(LIST_MIN, space * 0.25));
  return { min, max };
}

export function listWidthFor(ratio: number, space: number) {
  const { min, max } = listWidthLimits(space);
  return Math.round(Math.min(max, Math.max(min, ratio * space)));
}

function storedRatio() {
  try {
    const value = Number(localStorage.getItem(STORAGE_KEY));
    return value > 0 && value < 1 ? value : DEFAULT_RATIO;
  } catch {
    return DEFAULT_RATIO;
  }
}

/**
 * The page's share of the space beside the dock while a detail is open. A share rather than
 * pixels, so the split survives rotating or unfolding the device.
 */
export const listRatio = createStore(storedRatio());

const TRACKER = 'tracker:';

/**
 * What the detail pane shows, named as the catalog marks its card: the open tracker
 * (`lib/trackerView.ts`), whose address is the one source of what is open.
 */
export const detailPane = {
  use() {
    const id = openTrackerId.use();
    return id === null ? null : { key: `${TRACKER}${id}` };
  },
};

/** Marks a tracker as open, as opening its view does, for tests of a page beside it. */
export function showDetail({ key }: { key: string; title?: string; content?: unknown }) {
  if (key.startsWith(TRACKER)) openTrackerId.set(key.slice(TRACKER.length));
}

export function closeDetail() {
  openTrackerId.set(null);
}

/**
 * How far the pane has slid in from the right edge: 0 off screen, 1 in place. Fixed UI over
 * the page follows it through `--detail-pane`.
 */
export const paneReveal = motionValue(0);

function viewportSize(): Viewport {
  return {
    width: document.documentElement.clientWidth || window.innerWidth,
    height: document.documentElement.clientHeight || window.innerHeight,
  };
}

export function useViewport(): Viewport {
  const [viewport, setViewport] = useState(viewportSize);
  useEffect(() => {
    let frame = 0;
    const update = () =>
      setViewport((previous) => {
        const next = viewportSize();
        return previous.width === next.width && previous.height === next.height ? previous : next;
      });
    const resize = () => {
      update();
      // The root's client size stays within the screen while mobile innerWidth can briefly
      // include content from before a fold. Recheck after that content paints too.
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    };
    window.addEventListener('resize', resize);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(resize);
    observer?.observe(document.documentElement);
    return () => {
      window.removeEventListener('resize', resize);
      observer?.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);
  return viewport;
}

export type DetailLayout = {
  /** The screen is wide enough to show a detail beside the page. */
  split: boolean;
  /** A tracker is open beside the page, which is narrowed for it. */
  shown: boolean;
  /** The page's width beside the detail. */
  listWidth: number;
  /** The pane's width, gutter included. */
  detailWidth: number;
  /** The page column's width with no pane beside it. */
  space: number;
};

/**
 * Where the page and the detail pane sit, beside a dock that takes `dock` pixels on the left.
 * Publishes the pane's width as `--detail-pane`, which fixed UI over the page (the header, the dock) leaves
 * free on the right, following the pane as it slides. Called once, by the shell.
 */
export function useDetailLayout(dock: number): DetailLayout {
  const viewport = useViewport();
  const ratio = listRatio.use();
  const open = openTrackerId.use() !== null;
  const split = !isFolded(viewport);
  const space = viewport.width - dock;
  const listWidth = listWidthFor(ratio, space);
  const detailWidth = space - listWidth;
  const shown = split && open;
  const reducedMotion = useReducedMotion();
  useLayoutEffect(() => {
    const target = shown ? 1 : 0;
    if (reducedMotion || paneReveal.get() === target) {
      stopSteady(paneReveal);
      paneReveal.jump(target);
      return;
    }
    // Mounting the pane takes the first frame; keep that work out of the spring's time.
    const cancel = afterPaint(() => {
      void animateSteadySpring(paneReveal, target, springs.pane);
    });
    return () => {
      cancel();
      stopSteady(paneReveal);
    };
  }, [shown, reducedMotion]);
  const width = split ? detailWidth : 0;
  useLayoutEffect(() => {
    const root = document.documentElement;
    const update = () =>
      root.style.setProperty('--detail-pane', `${Math.round(width * paneReveal.get())}px`);
    update();
    const stop = paneReveal.on('change', update);
    return () => {
      stop();
      root.style.removeProperty('--detail-pane');
    };
  }, [width]);
  return { split, shown, listWidth, detailWidth, space };
}

/**
 * The page column as the shell lays it out: `space` wide with the pane out, `covered` narrower
 * with it in, and whether it is in (`shown`), when the column has taken that width.
 */
export type PaneGeometry = { space: number; covered: number; shown: boolean };

export const PaneGeometryContext = createContext<PaneGeometry | null>(null);

/** The shell's page column, or null outside the shell (as in tests). */
export function usePaneGeometry() {
  return use(PaneGeometryContext);
}

/** The column's width as the shell has laid it out. */
export function restWidth({ space, covered, shown }: PaneGeometry) {
  return shown ? space - covered : space;
}

/**
 * Where a page's box starts in a column `width` wide, and how wide it is. `follows` is anything
 * besides the pane that moves it, as the Trackers search and filter panel does.
 */
export type PageBox = {
  at: (width: number) => { left: number; width: number };
  follows?: MotionValue<number>;
};

/** A page up to `maxWidth` wide, centred in the column. */
export function centeredBox(maxWidth: number): PageBox {
  return {
    at: (width) => {
      const box = Math.min(maxWidth, width);
      return { left: Math.max(0, (width - box) / 2), width: box };
    },
  };
}

/**
 * The page column takes its new width at once as the pane opens or closes, so the page lays out
 * once (Catch's split view). That alone would move a centred page to its new gutter in one step,
 * and narrow it in one step where the column gets narrower than the page. This is how far the
 * page's box is drawn from where it is laid out while the pane is `reveal` of the way in: it
 * crosses evenly from where it rests with the pane out to where it rests with it in, over the
 * whole of the pane's slide, `width` wide on the way. Null at rest, where nothing is moved.
 *
 * It is a function of the pane's reveal alone, so a reversal half way turns back without a jump,
 * and its right edge never passes the pane's, which is just as linear between two places where
 * it does not. Centering in what the pane leaves would run out of gutter while the pane is still
 * coming, packing the page's whole move into the fastest stretch of an opening slide.
 */
export function pageGlideAt(geometry: PaneGeometry, box: PageBox, reveal: number) {
  const { space, covered, shown } = geometry;
  if (covered <= 0 || reveal === (shown ? 1 : 0)) return null;
  const out = box.at(space);
  const inside = box.at(space - covered);
  const rest = shown ? inside : out;
  const left = out.left + (inside.left - out.left) * reveal;
  const width = out.width + (inside.width - out.width) * reveal;
  return { x: left - rest.left, width, extra: width - rest.width };
}

/**
 * The inset from the left at which a box up to `PAGE_MAX` wide, centred in what is left of a
 * column `width` wide, starts at `left`. Until its gutters are gone it moves half as far as the
 * inset.
 */
export function insetForLeft(width: number, left: number) {
  const gutters = width - PAGE_MAX;
  return left >= Math.max(0, gutters) ? left : 2 * left - gutters;
}

/**
 * The same for what sits at the left of the page's fixed header, whose `PAGE_MAX` row centres
 * itself in what the pane leaves of the column frame by frame (`--detail-pane`): the offset from
 * there to where the page's own `PAGE_MAX` box is drawn (`box`).
 */
export function headerGlideAt(geometry: PaneGeometry, box: PageBox, reveal: number) {
  const { space, covered } = geometry;
  if (covered <= 0) return 0;
  const width = restWidth(geometry);
  // The header's own inset beside a page's side panel, as the page's box puts it at rest.
  const inset = insetForLeft(width, box.at(width).left);
  const column = space - Math.round(covered * reveal);
  const natural = inset + Math.max(0, (column - inset - PAGE_MAX) / 2);
  const out = box.at(space).left;
  const sliding = out + (box.at(space - covered).left - out) * reveal;
  return sliding - natural;
}

const PAGE_MAX_BOX = centeredBox(PAGE_MAX);

/**
 * Catch's `useHeaderGutterShift`: the offset that keeps what sits at the left of the page's
 * fixed header over the page's edge while the pane slides. Zero at rest.
 */
export function useHeaderGutterShift(box: PageBox = PAGE_MAX_BOX): MotionValue<number> {
  const geometry = usePaneGeometry();
  const shift = useMotionValue(0);
  useLayoutEffect(() => {
    const update = () => shift.set(geometry ? headerGlideAt(geometry, box, paneReveal.get()) : 0);
    update();
    const stop = paneReveal.on('change', update);
    const stopFollowing = box.follows?.on('change', update);
    return () => {
      stop();
      stopFollowing?.();
    };
  }, [geometry, box, shift]);
  return shift;
}
