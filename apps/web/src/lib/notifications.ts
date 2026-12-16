/**
 * The app icon a reminder's Web Push notification wears (ADR 0007). Shared with `sw.ts`, so it
 * imports nothing the worker cannot load.
 */

import { type AppIcon, appIconBase, appIconChoices, isAppIcon } from './appIconChannels';

// The page's app icon choice lives in local storage, which a service worker cannot read, so
// the page keeps a copy where the worker can find it.
const NOTIFICATION_ICON_CACHE = 'bounce-notification-icon';
const NOTIFICATION_ICON_KEY = '/__bounce/notification-icon';

/** Tells the service worker which app icon this device chose for its notifications. */
export async function rememberNotificationIcon(icon: AppIcon) {
  try {
    const cache = await caches.open(NOTIFICATION_ICON_CACHE);
    await cache.put(NOTIFICATION_ICON_KEY, new Response(icon));
  } catch {
    // No Cache API (an insecure origin, a private window): notifications keep the build's icon.
  }
}

/** The app icon the page last chose, as `rememberNotificationIcon` kept it; null if none. */
export async function rememberedNotificationIcon(): Promise<AppIcon | null> {
  try {
    const cache = await caches.open(NOTIFICATION_ICON_CACHE);
    const icon = await (await cache.match(NOTIFICATION_ICON_KEY))?.text();
    return isAppIcon(icon) ? icon : null;
  } catch {
    return null;
  }
}

/**
 * The precached artwork a notification shows for a chosen icon: the build's own when none was
 * chosen or the build may not wear it, as the page's own choices go (`appIconChoices`).
 */
export function notificationIconUrl(
  precachedUrls: readonly string[],
  chosen: AppIcon | null,
  channel: AppIcon,
) {
  const icon = chosen && appIconChoices(channel).includes(chosen) ? chosen : channel;
  // The precache lists paths relative to the worker, which sits at the root.
  const find = (wanted: AppIcon) => {
    const path = `${appIconBase(wanted)}/pwa-192x192.png`.slice(1);
    return precachedUrls.find((url) => url.replace(/^\//, '') === path);
  };
  return find(icon) ?? find(channel);
}
