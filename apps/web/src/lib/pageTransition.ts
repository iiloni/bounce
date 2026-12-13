import { isTabPath } from './dockState';
import { DESKTOP_QUERY } from './media';

/**
 * The view transition types a navigation can take (styles.css draws them): `forward` and
 * `back` slide the page a short way in the direction of travel while cross-fading, as Catch's
 * and Throw's do.
 */
export type PageTransition = 'forward' | 'back';

type Location = { pathname: string };

/** Where each page sits left to right, so moving between pages slides the right way. */
const PAGE_ORDER: Record<string, number> = {
  '/': 0,
  '/trackers': 1,
  '/insights': 2,
  // Settings' pages in the order they are listed (`SETTINGS_PAGES`).
  '/settings/appearance': 3,
  '/settings/account': 3.1,
  '/settings/update': 3.15,
  '/settings/home': 3.2,
  '/settings/tags': 3.25,
  '/settings/admin/users': 3.3,
  '/settings/admin/backups': 3.4,
};

const inSettings = (pathname: string) => pathname.startsWith('/settings/');

/** The new tracker form opens from the main pages and comes before Settings. */
const TRACKER_FORM = /^\/trackers\/new$/;

function orderOf(pathname: string) {
  const path = pathname.length > 1 ? pathname.replace(/\/$/, '') : pathname;
  return TRACKER_FORM.test(path) ? 2.5 : PAGE_ORDER[path];
}

function matches(query: string) {
  return typeof window.matchMedia === 'function' && window.matchMedia(query).matches;
}

const reducedMotion = () => matches('(prefers-reduced-motion: reduce)');

/**
 * The view transition for a navigation, or false for none. The three main pages slide side
 * by side on the pager's own spring (`MainPagePager`), as a swipe moves them, except with
 * reduced motion, where the pager jumps and the transition's short cross-fade stands in. On a
 * desktop, Settings' list of pages stays put while the page beside it changes in place, as do a
 * redirect (`/settings`) and a page with no place in the order.
 */
export function pageTransition(from: Location | undefined, to: Location): [PageTransition] | false {
  const before = from && orderOf(from.pathname);
  const after = orderOf(to.pathname);
  if (before === undefined || after === undefined || before === after) return false;
  if (from && isTabPath(from.pathname) && isTabPath(to.pathname) && !reducedMotion()) return false;
  if (from && inSettings(from.pathname) && inSettings(to.pathname) && matches(DESKTOP_QUERY))
    return false;
  return [after > before ? 'forward' : 'back'];
}
