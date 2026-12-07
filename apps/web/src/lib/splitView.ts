import { motionValue, useReducedMotion } from 'motion/react';
import { useEffect, useLayoutEffect, useState } from 'react';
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
  return { split, shown, listWidth, detailWidth };
}
