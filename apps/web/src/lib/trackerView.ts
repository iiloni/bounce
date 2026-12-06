import type { AnyRouter, ParsedLocation } from '@tanstack/react-router';
import { z } from 'zod';
import { TRACKER_PARAM } from './notificationLink';
import { createStore } from './store';
import { rememberOrigin } from './trackerTransition';

/**
 * The open tracker lives in the address's `tracker` search parameter, over whatever page it was
 * opened from, as Catch's open note does (its `useOpenNote`). The browser's and Android's Back
 * close it, the page below keeps its place, a reload opens it again, and a notification's link
 * (`notificationLink.ts`) is already one.
 */

export const trackerSearchSchema = z.object({
  [TRACKER_PARAM]: z.uuid().optional().catch(undefined),
});
export type TrackerSearch = z.infer<typeof trackerSearchSchema>;

/** The `_app` route's search: everything else on it as it was, and the tracker if it is one. */
export function validateTrackerSearch(search: Record<string, unknown>): TrackerSearch {
  const { tracker } = trackerSearchSchema.parse(search);
  return tracker === undefined ? {} : { tracker };
}

const trackerOf = (location: Pick<ParsedLocation, 'search'>) =>
  (location.search as TrackerSearch).tracker;

/** The open tracker's id, mirrored from the address for code outside the router. */
export const openTrackerId = createStore<string | null>(null);

type Navigate = (
  tracker: string | undefined,
  options: { replace: boolean; resetScroll: false },
) => void;

let navigateTo: Navigate | null = null;
let goBack: (() => void) | null = null;
/** Asked for before the shell could open it, as a notification can be. */
let waiting: string | null = null;
/** The tracker whose view this page pushed a history entry for, which Back then closes. */
let pushed: string | null = null;
/**
 * What had the focus when a tracker opened, which takes it back when the view closes. Taken as it
 * opens: the page below turns inert in the same frame and loses its focus.
 */
let opener: HTMLElement | null = null;

/** What opened the open tracker, to take the focus back when it closes. */
export const trackerOpener = () => opener;

/**
 * Lets the shell open and close trackers, through the router's own navigation. Returns what
 * stops it.
 */
export function connectTrackerView(navigate: Navigate, back: () => void) {
  navigateTo = navigate;
  goBack = back;
  const asked = waiting;
  waiting = null;
  if (asked !== null) openTracker(asked);
  return () => {
    if (navigateTo === navigate) {
      navigateTo = null;
      goBack = null;
    }
  };
}

/**
 * Opens a tracker over the page. Opening another while one is open swaps the entry, so Back
 * still closes the view in one step rather than walking through every tracker opened on the
 * way.
 */
export function openTracker(id: string) {
  if (!navigateTo) {
    waiting = id;
    return;
  }
  const current = openTrackerId.get();
  if (current === id) return;
  if (current !== null) {
    if (current === pushed) pushed = id;
    openTrackerId.set(id);
    navigateTo(id, { replace: true, resetScroll: false });
    return;
  }
  pushed = id;
  opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  rememberOrigin(id);
  openTrackerId.set(id);
  navigateTo(id, { replace: false, resetScroll: false });
}

/**
 * Closes the open tracker. Going back, when this page pushed its entry, keeps history free of
 * closed trackers, so the back gesture never opens one again.
 */
export function closeTracker() {
  const current = openTrackerId.get();
  if (current === null) return;
  openTrackerId.set(null);
  if (current === pushed && goBack) {
    pushed = null;
    goBack();
    return;
  }
  navigateTo?.(undefined, { replace: true, resetScroll: false });
}

/** Whether Back in history closes the open tracker; when it does not, Android's Back must. */
export const trackerPushed = () => openTrackerId.get() !== null && openTrackerId.get() === pushed;

/**
 * Going back is a navigation that cannot be told to leave the scroll alone: the router scrolls
 * the page to the top, and the browser only puts it back some frames later. This holds the page
 * still across any navigation that only opens, swaps or closes a tracker. Catch's
 * `keepScrollAcrossNotes`.
 */
export function keepScrollAcrossTrackers(router: AnyRouter) {
  let held: { left: number; top: number } | null = null;
  router.subscribe('onBeforeLoad', ({ fromLocation, toLocation, pathChanged }) => {
    const sameTracker = !fromLocation || trackerOf(fromLocation) === trackerOf(toLocation);
    held = pathChanged || sameTracker ? null : { left: window.scrollX, top: window.scrollY };
  });
  router.subscribe('onRendered', () => {
    const position = held;
    held = null;
    // In a microtask, so it follows the router's own scrolling whichever listener runs first.
    if (position) queueMicrotask(() => window.scrollTo({ ...position, behavior: 'instant' }));
  });
}

/** A dialog over the view, such as a sheet, which takes Escape and taps before the view does. */
export const otherDialogOpen = () =>
  document.querySelector('[role="dialog"]:not([data-tracker-view])') !== null;
