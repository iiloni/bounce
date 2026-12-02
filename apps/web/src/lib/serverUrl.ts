import { Capacitor } from '@capacitor/core';

const SERVER_URL_KEY = 'bounce-server-url';

/**
 * The web app is served by the Bounce server, so it uses its own origin. The
 * Android app has no server of its own: the user enters their instance URL.
 * In development (including Android live reload) the page comes from Vite,
 * which proxies `/api`, so its origin is always right.
 * Static Android dev builds bundle the page and pin API requests to the worktree URL.
 */
function usesOwnOrigin(): boolean {
  return !Capacitor.isNativePlatform() || import.meta.env.DEV;
}

export function getServerUrl(): string {
  if (Capacitor.isNativePlatform() && import.meta.env.BOUNCE_DEV_SERVER_URL) {
    return import.meta.env.BOUNCE_DEV_SERVER_URL;
  }
  if (usesOwnOrigin()) return window.location.origin;
  return localStorage.getItem(SERVER_URL_KEY) ?? '';
}

export function setServerUrl(url: string) {
  localStorage.setItem(SERVER_URL_KEY, new URL(url).origin);
}

/** Whether the server is this app's user's to choose. */
export function choosesServer(): boolean {
  return !usesOwnOrigin() && !import.meta.env.BOUNCE_DEV_SERVER_URL;
}

export function needsServerUrl(): boolean {
  return !getServerUrl();
}
