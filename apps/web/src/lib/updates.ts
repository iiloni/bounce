import { checkCompatibility } from './compatibility';
import { checkForWebUpdates } from './webUpdates';

let lastCheck = 0;

function checkForUpdates() {
  lastCheck = Date.now();
  // Offline, both find out nothing and say nothing.
  void Promise.allSettled([checkCompatibility(true), checkForWebUpdates()]);
}

/** Returning to the app checks again only after this long; switching windows is frequent. */
const RESUME_CHECK_INTERVAL = 60_000;

/** Refresh on launch and resume, so a server upgrade reaches a page that stays open. */
export function watchUpdates() {
  const refresh = () => {
    if (document.visibilityState === 'hidden') return;
    if (Date.now() - lastCheck < RESUME_CHECK_INTERVAL) return;
    checkForUpdates();
  };
  checkForUpdates();
  const interval = window.setInterval(refresh, 5 * 60_000);
  window.addEventListener('online', refresh);
  window.addEventListener('focus', refresh);
  document.addEventListener('visibilitychange', refresh);
  return () => {
    window.clearInterval(interval);
    window.removeEventListener('online', refresh);
    window.removeEventListener('focus', refresh);
    document.removeEventListener('visibilitychange', refresh);
  };
}
