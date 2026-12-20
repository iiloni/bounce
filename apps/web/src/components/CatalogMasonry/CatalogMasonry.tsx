import { animate, type MotionValue, motion, motionValue, useReducedMotion } from 'motion/react';
import {
  memo,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from 'react';
import {
  catalogColumnsFor,
  laneColumnWidth,
  laneMasonry,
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
 * `targetWidth` the width it has or is growing to.
 */
type Place = {
  x: MotionValue<number>;
  y: MotionValue<number>;
  width: MotionValue<number>;
  target?: Point;
  targetWidth?: number;
};

const headingId = (key: string) => `heading:${key}`;

/** A heading or card, as the canvas draws it. */
type Item = { id: string; group: string; heading: boolean; node: ReactNode };

const itemsOf = (groups: readonly MasonryGroup[]): Item[] =>
  groups.flatMap((group) => [
    { id: headingId(group.key), group: group.key, heading: true, node: group.heading },
    ...group.cards.map(({ id, card }) => ({ id, group: group.key, heading: false, node: card })),
  ]);

const NOTHING_LEAVING: ReadonlyMap<string, Item> = new Map();

/** The catalog's one lane, as many columns wide as its width allows. */
const catalogLanes = (width: number) => [catalogColumnsFor(width)];

/**
 * The Trackers catalog's gallery, Catch's masonry (its `NoteGrid`): each card goes to the top of
 * the shortest column of its group, so the cards keep their own heights. Every group is laid out
 * in one canvas, positioned absolutely from the cards' measured heights, and cards are keyed by
 * their tracker, so a change of grouping, filter or a tracker's tag springs each card that stays
 * straight to its new slot, across groups too; headings glide as the groups above them change,
 * and what comes or goes fades. Every card stays in the page, in reading order (each heading,
 * then its cards), for the keyboard, a screen reader and the browser's own search.
 *
 * The catalog's groups go one under another across the whole width. `lanesFor` sets lanes side by
 * side instead, as Pulse's are (`laneMasonry`): each group goes to the shortest, its heading as
 * wide as the lane, and a card that changes group springs across lanes too.
 */
export function CatalogMasonry({
  groups,
  lanesFor = catalogLanes,
  page = 'catalog',
}: {
  groups: readonly MasonryGroup[];
  /** Columns per lane at a width. One lane, as wide as the canvas, by default. */
  lanesFor?: (width: number) => readonly number[];
  /** Whose canvas it is, which names it (`data-catalog-canvas`), as both stay in the pager. */
  page?: 'catalog' | 'pulse';
}) {
  const reduced = useReducedMotion() ?? false;
  const container = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [, remeasured] = useReducer((count: number) => count + 1, 0);
  const measured = useRef(new Map<string, Size>());
  const cards = useRef(new Map<string, HTMLElement>());
  const headings = useRef(new Map<string, HTMLElement>());
  const resizes = useRef<ResizeObserver | null>(null);
  const places = useRef(new Map<string, Place>());

  const items = itemsOf(groups);
  const ids = new Set(items.map(({ id }) => id));
  // What has just gone, drawn where it was as it fades, until it has (`left`). Worked out as the
  // groups change, so it never leaves the page for a moment first. It is the canvas's own rather
  // than motion's AnimatePresence, which lets nothing go until everything going has finished:
  // filters changed quickly kept some cards from finishing, and the rest stayed on the page.
  const [seen, setSeen] = useState(() => ({ groups, items }));
  const [leaving, setLeaving] = useState(NOTHING_LEAVING);
  if (seen.groups !== groups) {
    let next: Map<string, Item> | null = null;
    for (const item of seen.items) {
      if (!ids.has(item.id) && !leaving.has(item.id)) {
        next ??= new Map(leaving);
        next.set(item.id, item);
      }
    }
    for (const id of leaving.keys()) {
      if (ids.has(id)) {
        next ??= new Map(leaving);
        next.delete(id);
      }
    }
    setSeen({ groups, items });
    if (next) setLeaving(next);
  }
  const left = useCallback(
    (id: string) =>
      setLeaving((current) => {
        if (!current.has(id)) return current;
        const next = new Map(current);
        next.delete(id);
        return next;
      }),
    [],
  );
  // What comes after the canvas's first drawing fades in; what is there from the start does not.
  const drawn = useRef(false);
  useLayoutEffect(() => {
    drawn.current = true;
  }, []);

  const lanes = lanesFor(width);
  const columnWidth = laneColumnWidth(width, lanes);
  const sizes = useRef({ width, columnWidth });
  // How wide each heading is to be: its lane's width, which measuring needs ahead of the layout.
  const headingWidths = useRef(new Map<string, number>());
  const resized = useRef({ width: columnWidth, at: 0 });
  // Cards waiting to spring to a new width, and the call that will start them.
  const settling = useRef({ places: new Set<Place>(), height: false, cancel: () => {} });
  // The canvas's height, which moves with its cards so that what follows it, as Deleted does,
  // never jumps ahead of them. Unset until the first layout.
  const height = useRef<{ value: MotionValue<number>; target: number | null }>({
    value: motionValue(0),
    target: null,
  });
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
  const layout = width > 0 ? laneMasonry(groupSizes, width, lanes) : null;
  const headingWidthOf = (index: number) => layout?.groups[index]?.width ?? width;
  // What is drawn for the first time (at this width) is measured before anything moves, so
  // nothing springs from a guessed height to its real one.
  const pending = groups.some(
    (group, index) =>
      !isMeasured(headingId(group.key), headingWidthOf(index)) ||
      group.cards.some(({ id }) => !isMeasured(id, columnWidth)),
  );
  // Without a ResizeObserver (as in tests) nothing is measured, and nothing is hidden for it.
  const canMeasure = typeof ResizeObserver !== 'undefined';
  const hidden = (id: string) => canMeasure && !measured.current.has(id);

  function placeOf(id: string, initialWidth = columnWidth) {
    let place = places.current.get(id);
    if (!place) {
      place = { x: motionValue(0), y: motionValue(0), width: motionValue(initialWidth) };
      places.current.set(id, place);
    }
    return place;
  }

  const measure = useCallback(() => {
    const { width, columnWidth } = sizes.current;
    if (width === 0) return;
    // A card or heading still growing or shrinking to its width is measured as it will be, once:
    // its height on the way there says nothing, and it resizes on every frame.
    const settled: [string, HTMLElement, number][] = [];
    const resizing: [string, HTMLElement, number, string][] = [];
    const sort = (id: string, element: HTMLElement, target: number) => {
      const live = places.current.get(id)?.width.get();
      if (live === undefined || live === target) settled.push([id, element, target]);
      else if (measured.current.get(id)?.width !== target) {
        resizing.push([id, element, target, element.style.width]);
      }
    };
    for (const [id, element] of cards.current) sort(id, element, columnWidth);
    for (const [id, element] of headings.current) {
      sort(id, element, headingWidths.current.get(id) ?? width);
    }
    // Written together, then read together, so the browser lays them out once.
    for (const [, element, target] of resizing) element.style.width = `${target}px`;
    let changed = false;
    const record = (id: string, at: number, height: number) => {
      const previous = measured.current.get(id);
      if (previous?.width === at && previous.height === height) return;
      measured.current.set(id, { width: at, height });
      changed = true;
    };
    for (const [id, element, target] of [...settled, ...resizing]) {
      record(id, target, element.offsetHeight);
    }
    for (const [, element, , live] of resizing) element.style.width = live;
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
      // Gone from the page, it appears in its slot if it comes back rather than flying in from
      // its last. One that comes back while still fading out is the same element, which keeps
      // its place: motion would put new values back at the start as it mounts them again.
      places.current.delete(id);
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
    headingWidths.current = new Map(
      groups.map((group, index) => [headingId(group.key), headingWidthOf(index)]),
    );
  });

  // Measure what is new before the first paint, so it appears already in place.
  useLayoutEffect(measure);

  // Send every card and heading to its slot: new ones jump there, moved or resized ones spring.
  // Only what is or will be on screen springs; the rest is out of sight and jumps.
  useLayoutEffect(() => {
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
      send(headingId(group.key), { x: placed.x, y: placed.headingY }, sized.heading, placed.width);
      group.cards.forEach(({ id }, card) => {
        const slot = placed.slots[card];
        if (slot) send(id, slot, sized.heights[card] ?? 0, columnWidth);
      });
    });
    const canvas = height.current;
    const springHeight = () => animate(canvas.value, canvas.target ?? 0, springs.smooth);
    if (canvas.target !== layout.height) {
      const first = canvas.target === null;
      canvas.target = layout.height;
      // A drag still springs its cards to their slots, so the height springs with them.
      if (first || reduced) {
        canvas.value.jump(layout.height);
        // Now, not on motion's next frame, so what follows the canvas is never drawn out of place.
        if (container.current) container.current.style.height = `${layout.height}px`;
      } else if (resizing && !dragging) settling.current.height = true;
      else springHeight();
    }
    if (resizing && (settling.current.places.size > 0 || settling.current.height)) {
      // A resize is a long frame (every card is measured again, and the detail may be mounting
      // beside the page). Springs keep time, so started now they would lose their first
      // moments to it and show up most of the way there. They start once it is painted.
      settling.current.cancel();
      settling.current.cancel = afterPaint(() => {
        for (const place of settling.current.places) spring(place);
        settling.current.places.clear();
        if (settling.current.height) springHeight();
        settling.current.height = false;
      });
    }
  });

  return (
    <motion.div
      ref={container}
      {...{ [`data-${page}-canvas`]: '' }}
      className="relative w-full"
      style={{ height: layout ? height.current.value : undefined }}
    >
      {[...items, ...[...leaving.values()].filter(({ id }) => !ids.has(id))].map((item) => {
        const present = ids.has(item.id);
        return (
          <MasonryItem
            key={item.id}
            id={item.id}
            group={item.group}
            heading={item.heading}
            place={placeOf(
              item.id,
              item.heading
                ? headingWidthOf(groups.findIndex(({ key }) => key === item.group))
                : columnWidth,
            )}
            hidden={hidden(item.id)}
            reduced={reduced}
            register={register}
            present={present}
            drawn={drawn}
            onLeft={left}
          >
            {item.node}
          </MasonryItem>
        );
      })}
    </motion.div>
  );
}

/** What comes in or goes fades, and a card grows into or out of its slot a little as well. */
const SHRUNK = 0.96;
/** Longer than any fade, in case one is never reported finished, as when it had nothing to do. */
const LEAVE_MS = 1000;

// Memoized, so measuring renders only what it changes.
const MasonryItem = memo(function MasonryItem({
  id,
  group,
  heading,
  place,
  hidden,
  reduced,
  register,
  present,
  drawn,
  onLeft,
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
  /** False while it fades out, gone from the groups. */
  present: boolean;
  /** Whether the canvas has drawn once already, when this comes in. */
  drawn: RefObject<boolean>;
  onLeft: (id: string) => void;
  children: ReactNode;
}) {
  const ref = useCallback(
    (element: HTMLDivElement | null) => register(id, element, heading),
    [id, heading, register],
  );
  const [enters] = useState(() => drawn.current);
  useEffect(() => {
    if (present) return;
    const timer = window.setTimeout(() => onLeft(id), LEAVE_MS);
    return () => window.clearTimeout(timer);
  }, [present, id, onLeft]);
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
        x: place.x,
        y: place.y,
        width: place.width,
        // Cards pass over headings on their way to another group, and over what is leaving.
        zIndex: present && !heading ? 1 : 0,
        visibility: hidden ? 'hidden' : undefined,
      }}
      className="absolute top-0 left-0"
    >
      {/*
        The fade is on an element of its own. Motion puts the values of an element with `initial`
        back where they started whenever it mounts it again, as React's development checks do to
        every new one after the canvas has placed it, which left cards in the canvas's corner.
      */}
      <motion.div
        initial={enters ? { opacity: 0, scale } : false}
        animate={present ? { opacity: 1, scale: 1 } : { opacity: 0, scale }}
        transition={reduced ? curves.fade : { opacity: { duration: 0.2 }, scale: springs.smooth }}
        onAnimationComplete={() => {
          if (!present) onLeft(id);
        }}
      >
        {children}
      </motion.div>
    </motion.div>
  );
});
