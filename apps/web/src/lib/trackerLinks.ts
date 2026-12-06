import { z } from 'zod';
import { OPEN_TRACKER } from './notificationLink';

/**
 * The page's side of a notification's link (`notificationLink.ts`). A link that opens a new
 * window names the tracker in its address, which the router reads as the open tracker
 * (`lib/trackerView.ts`); a window already showing the account is asked by a message instead.
 */

const openTrackerSchema = z.object({ type: z.literal(OPEN_TRACKER), trackerId: z.uuid() });

/** Opens each tracker a notification asks this window for. Returns what stops listening. */
export function followTrackerLinks(open: (trackerId: string) => void) {
  if (!('serviceWorker' in navigator)) return () => {};
  const listener = (event: MessageEvent) => {
    const parsed = openTrackerSchema.safeParse(event.data);
    if (parsed.success) open(parsed.data.trackerId);
  };
  navigator.serviceWorker.addEventListener('message', listener);
  return () => navigator.serviceWorker.removeEventListener('message', listener);
}
