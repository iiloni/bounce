import {
  AnimatePresence,
  animate,
  type MotionValue,
  motion,
  motionValue,
  useIsPresent,
  useReducedMotion,
} from 'motion/react';
import {
  memo,
  type ReactNode,
  useCallback,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from 'react';
import {
  catalogColumnsFor,
  GAP,
  gridFor,
  groupedMasonry,
  type MasonryGroupSizes,
  type Point,
} from '@/lib/masonry';
import { afterPaint, curves, springs } from '@/lib/motion';

/**
 * Width changes closer together than this are one continuous resize (the window or the
 * split handle being dragged), which cards follow exactly instead of springing behind.
 */
const RESIZE_SETTLE_MS = 150;

/** Guesses for what has not been measured yet, which is measured before anything is drawn. */
const CARD_ESTIMATE = 160;
const HEADING_ESTIMATE = 28;

export type MasonryCard = { id: string; card: ReactNode };
export type MasonryGroup = { key: string; heading: ReactNode; cards: readonly MasonryCard[] };

type Size = { width: number; height: number };

/**
 * Where a card or heading is drawn and how wide. `target` is the slot it is at or moving to, and
 * `targetWidth` the width it has or is growing to; a heading spans the canvas and has none.
 */
type Place = {
  x: MotionValue<number>;
  y: MotionValue<number>;
  width: MotionValue<number>;
  target?: Point;
  targetWidth?: number;
};

const headingId = (key: string) => `heading:${key}`;

/**
 * The Trackers catalog's gallery, Catch's masonry (its `NoteGrid`): each card goes to the top of
 * the shortest column of its group, so the cards keep their own heights. Every group is laid out
 * in one canvas, positioned absolutely from the cards' measured heights, and cards are keyed by
 * their tracker, so a change of grouping, filter or a tracker's tag springs each card that stays
 * straight to its new slot, across groups too; headings glide as the groups above them change,
 * and what comes or goes fades. Every card stays in the page, in reading order (each heading,
 * then its cards), for the keyboard, a screen reader and the browser's own search.
 */
export function CatalogMasonry({ groups }: { groups: readonly MasonryGroup[] }) {
  const reduced = useReducedMotion() ?? false;
  const container = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [, remeasured] = useReducer((count: number) => count + 1, 0);
  const measured = useRef(new Map<string, Size>());
  const cards = useRef(new Map<string, HTMLElement>());
  const headings = useRef(new Map<string, HTMLElement>());
  const resizes = useRef<ResizeObserver | null>(null);
  const places = useRef(new Map<string, Place>());

  const grid = gridFor(width, catalogColumnsFor(width), GAP);
  const { columnWidth } = grid;
  const sizes = useRef({ width, columnWidth });
  const resized = useRef({ width: columnWidth, at: 0 });
  // Cards waiting to spring to a new width, and the call that will start them.
  const settling = useRef({ places: new Set<Place>(), cancel: () => {} });
  useLayoutEffect(() => () => settling.current.cancel(), []);

  const isMeasured = (id: string, at: number) => measured.current.get(id)?.width === at;
  // Measured at another width, as during a resize, a card is near its old height.
  const heightOf = (id: string, at: number, estimate: number) =>
    measured.current.get(id)?.height ?? (at > 0 ? estimate : 0);

  const groupSizes: MasonryGroupSizes[] = groups.map((group) => ({
    heading: heightOf(headingId(group.key), width, HEADING_ESTIMATE),
    heights: group.cards.map(({ id }) => heightOf(id, columnWidth, CARD_ESTIMATE)),
  }));
  // Unmeasured, the canvas has no width to lay out: anything placed then would spring from there.
  const layout = width > 0 ? groupedMasonry(groupSizes, grid) : null;
  // What is drawn for the first time (at this width) is measured before anything moves, so
  // nothing springs from a guessed height to its real one.
  const pending = groups.some(
    (group) =>
      !isMeasured(headingId(group.key), width) ||
      group.cards.some(({ id }) => !isMeasured(id, columnWidth)),
  );
  // Without a ResizeObserver (as in tests) nothing is measured, and nothing is hidden for it.
  const canMeasure = typeof ResizeObserver !== 'undefined';
  const hidden = (id: string) => canMeasure && !measured.current.has(id);

  function placeOf(id: string) {
    let place = places.current.get(id);
    if (!place) {
      place = { x: motionValue(0), y: motionValue(0), width: motionValue(columnWidth) };
      places.current.set(id, place);
    }
    return place;
  }

  const measure = useCallback(() => {
    const { width, columnWidth } = sizes.current;
    if (width === 0) return;
    // A card still growing or shrinking to this width is measured as it will be, once: its
    // height on the way there says nothing, and it resizes on every frame.
    const settled: [string, HTMLElement][] = [];
    const resizing: [string, HTMLElement, string][] = [];
    for (const [id, element] of cards.current) {
      const live = places.current.get(id)?.width.get();
      if (live === undefined || live === columnWidth) settled.push([id, element]);
      else if (measured.current.get(id)?.width !== columnWidth) {
        resizing.push([id, element, element.style.width]);
      }
    }
    // Written together, then read together, so the browser lays the cards out once.
    for (const [, element] of resizing) element.style.width = `${columnWidth}px`;
    let changed = false;
    const record = (id: string, at: number, height: number) => {
      const previous = measured.current.get(id);
      if (previous?.width === at && previous.height === height) return;
      measured.current.set(id, { width: at, height });
      changed = true;
    };
    for (const [id, element] of [...settled, ...resizing]) {
      record(id, columnWidth, element.offsetHeight);
    }
    // Headings span the canvas, so they are already as wide as they will be.
    for (const [id, element] of headings.current) record(id, width, element.offsetHeight);
    for (const [, element, live] of resizing) element.style.width = live;
    if (changed) remeasured();
  }, []);

  const register = useCallback((id: string, element: HTMLElement | null, heading: boolean) => {
    const elements = heading ? headings.current : cards.current;
    const previous = elements.get(id);
    if (previous === element) return;
    if (previous) resizes.current?.unobserve(previous);
    if (element) {
      elements.set(id, element);
      resizes.current?.observe(element);
    } else {
      elements.delete(id);
    }
  }, []);

  useLayoutEffect(() => {
    const element = container.current;
    if (!element) return;
    setWidth(element.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const widths = new ResizeObserver(() => setWidth(element.clientWidth));
    widths.observe(element);
    // A card changes height by itself too, as when a Bounce changes its status.
    resizes.current = new ResizeObserver(measure);
    for (const item of [...cards.current.values(), ...headings.current.values()]) {
      resizes.current.observe(item);
    }
    return () => {
      widths.disconnect();
      resizes.current?.disconnect();
      resizes.current = null;
    };
  }, [measure]);

  useLayoutEffect(() => {
    sizes.current = { width, columnWidth };
  });

  // Measure what is new before the first paint, so it appears already in place.
  useLayoutEffect(measure);

  // Send every card and heading to its slot: new ones jump there, moved or resized ones spring.
  // Only what is or will be on screen springs; the rest is out of sight and jumps.
  useLayoutEffect(() => {
    const shown = new Set<string>();
    for (const group of groups) {
      shown.add(headingId(group.key));
      for (const { id } of group.cards) shown.add(id);
    }
    // Something that comes back later appears in its slot rather than flying in from its last.
    for (const id of places.current.keys()) {
      if (!shown.has(id)) places.current.delete(id);
    }
    if (!layout || pending) return;
    let resizing = false;
    let dragging = false;
    if (resized.current.width !== columnWidth) {
      const now = performance.now();
      resizing = true;
      dragging = now - resized.current.at < RESIZE_SETTLE_MS;
      resized.current = { width: columnWidth, at: now };
    }
    const spring = (place: Place) => {
      if (!place.target) return;
      animate(place.x, place.target.x, springs.smooth);
      animate(place.y, place.target.y, springs.smooth);
      // The width is animated itself rather than scaled, so text reflows and stays crisp.
      if (place.targetWidth !== undefined) animate(place.width, place.targetWidth, springs.smooth);
    };
    const jump = (place: Place) => {
      if (!place.target) return;
      place.x.jump(place.target.x);
      place.y.jump(place.target.y);
      if (place.targetWidth !== undefined) place.width.jump(place.targetWidth);
    };
    let visible: { top: number; bottom: number } | undefined;
    const onScreen = (y: number, height: number) => {
      if (!visible) {
        // A margin, so what scrolls into view while the canvas settles is already moving.
        const margin = window.innerHeight / 2;
        const top = -(container.current?.getBoundingClientRect().top ?? 0) - margin;
        visible = { top, bottom: top + window.innerHeight + 2 * margin };
      }
      return y + height >= visible.top && y <= visible.bottom;
    };
    const send = (id: string, slot: Point, height: number, targetWidth?: number) => {
      const place = placeOf(id);
      const visiblyMoves =
        place.target && (onScreen(place.y.get(), height) || onScreen(slot.y, height));
      if (!place.target) {
        place.target = slot;
        place.targetWidth = targetWidth;
        jump(place);
        return;
      }
      const moved = place.target.x !== slot.x || place.target.y !== slot.y;
      const changedWidth = place.targetWidth !== targetWidth;
      place.target = slot;
      place.targetWidth = targetWidth;
      if (!moved && !changedWidth) return;
      if (!visiblyMoves || reduced) {
        jump(place);
      } else if (dragging) {
        if (targetWidth !== undefined) place.width.jump(targetWidth);
        if (moved) spring(place);
      } else if (resizing) {
        settling.current.places.add(place);
      } else {
        spring(place);
      }
    };
    groups.forEach((group, index) => {
      const placed = layout.groups[index];
      const sized = groupSizes[index];
      if (!placed || !sized) return;
      send(headingId(group.key), { x: 0, y: placed.headingY }, sized.heading);
      group.cards.forEach(({ id }, card) => {
        const slot = placed.slots[card];
        if (slot) send(id, slot, sized.heights[card] ?? 0, columnWidth);
      });
    });
    if (resizing && settling.current.places.size > 0) {
      // A resize is a long frame (every card is measured again, and the detail may be mounting
      // beside the page). Springs keep time, so started now they would lose their first
      // moments to it and show up most of the way there. They start once it is painted.
      settling.current.cancel();
      settling.current.cancel = afterPaint(() => {
        for (const place of settling.current.places) spring(place);
        settling.current.places.clear();
      });
    }
  });

  return (
    <div
      ref={container}
      data-catalog-canvas
      className="relative w-full"
      style={{ height: layout?.height }}
    >
      <AnimatePresence initial={false}>
        {groups.flatMap((group) => [
          <MasonryItem
            key={headingId(group.key)}
            id={headingId(group.key)}
            group={group.key}
            heading
            place={placeOf(headingId(group.key))}
            hidden={hidden(headingId(group.key))}
            reduced={reduced}
            register={register}
          >
            {group.heading}
          </MasonryItem>,
          ...group.cards.map(({ id, card }) => (
            <MasonryItem
              key={id}
              id={id}
              group={group.key}
              heading={false}
              place={placeOf(id)}
              hidden={hidden(id)}
              reduced={reduced}
              register={register}
            >
              {card}
            </MasonryItem>
          )),
        ])}
      </AnimatePresence>
    </div>
  );
}

/** What comes in or goes fades, and a card grows into or out of its slot a little as well. */
const SHRUNK = 0.96;

// Memoized, so measuring renders only what it changes.
const MasonryItem = memo(function MasonryItem({
  id,
  group,
  heading,
  place,
  hidden,
  reduced,
  register,
  children,
}: {
  id: string;
  group: string;
  heading: boolean;
  place: Place;
  /** Until it has been measured, so it never shows where it does not belong. */
  hidden: boolean;
  reduced: boolean;
  register: (id: string, element: HTMLElement | null, heading: boolean) => void;
  children: ReactNode;
}) {
  const present = useIsPresent();
  const ref = useCallback(
    (element: HTMLDivElement | null) => register(id, element, heading),
    [id, heading, register],
  );
  const scale = heading || reduced ? 1 : SHRUNK;
  return (
    <motion.div
      ref={ref}
      data-group={group}
      data-masonry={heading ? 'heading' : 'card'}
      data-exiting={present ? undefined : ''}
      // On its way out it is no longer part of the page.
      inert={!present}
      aria-hidden={present ? undefined : true}
      style={{
        x: heading ? 0 : place.x,
        y: place.y,
        width: heading ? undefined : place.width,
        // Cards pass over headings on their way to another group, and over what is leaving.
        zIndex: present && !heading ? 1 : 0,
        visibility: hidden ? 'hidden' : undefined,
      }}
      initial={{ opacity: 0, scale }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale }}
      transition={reduced ? curves.fade : { opacity: { duration: 0.2 }, scale: springs.smooth }}
      className={heading ? 'absolute inset-x-0 top-0' : 'absolute top-0 left-0'}
    >
      {children}
    </motion.div>
  );
});
