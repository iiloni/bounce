/**
 * A reminder's notification opens its tracker's detail, with Bounce one tap away (ADR 0007). The
 * service worker opens `/?account=<id>&tracker=<id>` in a new window, or asks a window already
 * showing the account to open the tracker. The service worker imports this file, so it
 * imports nothing.
 */

export const TRACKER_PARAM = 'tracker';
export const OPEN_TRACKER = 'OPEN_TRACKER';

/** Where a notification opens the app: as its account, on its tracker. */
export function notificationPath(userId: string | null, trackerId: string | null) {
  const query = new URLSearchParams();
  if (userId !== null) query.set('account', userId);
  if (trackerId !== null) query.set(TRACKER_PARAM, trackerId);
  const search = query.toString();
  return search ? `/?${search}` : '/';
}

/** What the service worker tells a window showing the account. */
export function openTrackerMessage(trackerId: string) {
  return { type: OPEN_TRACKER, trackerId } as const;
}
