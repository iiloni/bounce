import { z } from 'zod';
import { OPEN_TRACKER, TRACKER_PARAM } from './notificationLink';

/** The page's side of a notification's link (`notificationLink.ts`). */

const trackerIdSchema = z.uuid();
const openTrackerSchema = z.object({ type: z.literal(OPEN_TRACKER), trackerId: trackerIdSchema });

let pending: string | null = null;

/**
 * Takes the tracker a notification opened the page on out of its address, before the router
 * reads it: the link is a moment's, and a reload must not open the tracker again.
 */
export function takeTrackerLink(location: Location = window.location) {
  const url = new URL(location.href);
  const linked = url.searchParams.get(TRACKER_PARAM);
  if (linked === null) return;
  url.searchParams.delete(TRACKER_PARAM);
  window.history.replaceState(window.history.state, '', url);
  const parsed = trackerIdSchema.safeParse(linked);
  pending = parsed.success ? parsed.data : null;
}

/**
 * Opens the tracker the page was opened on, and each one a notification asks this window for
 * after. Returns what stops listening.
 */
export function followTrackerLinks(open: (trackerId: string) => void) {
  const linked = pending;
  pending = null;
  if (linked !== null) open(linked);
  if (!('serviceWorker' in navigator)) return () => {};
  const listener = (event: MessageEvent) => {
    const parsed = openTrackerSchema.safeParse(event.data);
    if (parsed.success) open(parsed.data.trackerId);
  };
  navigator.serviceWorker.addEventListener('message', listener);
  return () => navigator.serviceWorker.removeEventListener('message', listener);
}
