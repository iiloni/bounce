/// <reference lib="webworker" />
import { clientsClaim } from 'workbox-core';
import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
} from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { notificationPath, openTrackerMessage } from './lib/notificationLink';
import { notificationIconUrl, rememberedNotificationIcon } from './lib/notifications';

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: { url: string; revision: string | null }[];
};

// Activate only after a page has saved its work and the user accepts its update.
self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') void self.skipWaiting();
});

/** Not in TypeScript's types, nor in every browser. */
type RoutingEvent = ExtendableEvent & {
  addRoutes?: (rules: { condition: { urlPattern: string }; source: 'network' }[]) => Promise<void>;
};

// What the page asks of the server goes past the worker, which has no answer to it. To let a new
// build take over, Chromium stops the old worker. A request that reaches it in that moment starts
// it again, and the new one then waits for good (`reloadForWebUpdate`).
self.addEventListener('install', (event: RoutingEvent) => {
  const routes = event.addRoutes?.(
    ['/api/*', '/build.json'].map((urlPattern) => ({
      condition: { urlPattern },
      source: 'network' as const,
    })),
  );
  // Without them the app still opens offline, so a browser that turns them down installs it too.
  if (routes) event.waitUntil(routes.catch(() => {}));
});
clientsClaim();
cleanupOutdatedCaches();
const precached = self.__WB_MANIFEST;
// Every build precaches each channel's artwork, for the app icon switcher.
const precachedUrls = precached.map((entry) => (typeof entry === 'string' ? entry : entry.url));
precacheAndRoute(precached);
registerRoute(
  new NavigationRoute(createHandlerBoundToURL('/index.html'), { denylist: [/^\/api\//] }),
);

// Reminders arrive as Web Push messages from the Bounce server (ADR 0007).
function pushMessage(event: PushEvent) {
  let data: unknown = null;
  try {
    data = event.data?.json();
  } catch {
    // Not ours, or not JSON. iOS withdraws push from an app that shows nothing for a message.
  }
  const field = (name: string) => {
    const value =
      data && typeof data === 'object' ? (data as Record<string, unknown>)[name] : undefined;
    return typeof value === 'string' ? value : null;
  };
  return {
    title: field('title') ?? 'Bounce',
    body: field('body') ?? '',
    trackerId: field('trackerId'),
    userId: field('userId'),
  };
}

self.addEventListener('push', (event) => {
  event.waitUntil(showReminder(pushMessage(event)));
});

async function showReminder({ title, body, trackerId, userId }: ReturnType<typeof pushMessage>) {
  // The icon the device chose in Settings › Appearance, read at each push so a change applies
  // to the next reminder without updating the worker.
  const chosen = await rememberedNotificationIcon();
  // `renotify` is in browsers but not yet in TypeScript's types.
  const options: NotificationOptions & { renotify: boolean } = {
    body,
    icon: notificationIconUrl(precachedUrls, chosen, import.meta.env.BOUNCE_CHANNEL),
    // A reminder that rings again replaces its last notification instead of stacking. Each
    // account's test replaces only its own, which opens that account.
    tag: trackerId ?? `bounce:${userId ?? ''}`,
    // And alerts again when it does, which a replaced notification otherwise would not.
    renotify: true,
    // Whose it is: the browser may be signed in to several accounts.
    data: { trackerId, userId },
  };
  await self.registration.showNotification(title, options);
}

/**
 * The window showing an account: tabs can show different accounts, and a notification is
 * best opened where its account already is.
 */
async function windowShowing(windows: WindowClient[], userId: string) {
  const answers = await Promise.all(
    windows.map(
      (client) =>
        new Promise<WindowClient | null>((resolve) => {
          const channel = new MessageChannel();
          // A page that is still loading, or from before it could answer, says nothing.
          const timer = setTimeout(() => resolve(null), 300);
          channel.port1.onmessage = (message) => {
            clearTimeout(timer);
            resolve(message.data === userId ? client : null);
          };
          client.postMessage({ type: 'WHICH_ACCOUNT' }, [channel.port2]);
        }),
    ),
  );
  return answers.find((client) => client !== null) ?? null;
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const userId: unknown = event.notification.data?.userId;
  const linked: unknown = event.notification.data?.trackerId;
  const trackerId = typeof linked === 'string' ? linked : null;
  // The service worker does not know the device's account numbers; a page that loads with
  // `account` opens as that account, at its own `/u/<n>`, and with `tracker` on its detail.
  const path = notificationPath(typeof userId === 'string' ? userId : null, trackerId);
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      // Only the signed-in app answers; the sign-in page does not.
      const outside = (client: WindowClient) =>
        /^(\/u\/\d+)?\/login\b/.test(new URL(client.url).pathname);
      const inside = windows.filter((client) => !outside(client));
      if (typeof userId !== 'string') {
        const open = inside[0] ?? windows[0];
        await (open ? open.focus() : self.clients.openWindow(path));
        return;
      }
      const showing = await windowShowing(inside, userId).catch(() => null);
      if (showing) {
        // It opens the tracker where it is, keeping the page it shows behind the detail.
        if (trackerId !== null) showing.postMessage(openTrackerMessage(trackerId));
        await showing.focus();
        return;
      }
      // A window showing another account keeps what it shows; one at sign-in has nothing to
      // lose.
      const signIn = windows.find(outside);
      if (signIn) {
        await signIn.focus();
        await signIn.navigate(path).catch(() => self.clients.openWindow(path));
        return;
      }
      await self.clients.openWindow(path);
    })(),
  );
});
