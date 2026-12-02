import type { MotionValue } from 'motion/react';
import { createStore } from './store';

/** The three main pages, in dock order. The pager moves between them side by side. */
export const TAB_PATHS = ['/', '/trackers', '/insights'] as const;
export type TabPath = (typeof TAB_PATHS)[number];

export function isTabPath(path: string | undefined): path is TabPath {
  return TAB_PATHS.some((tab) => tab === path);
}

/** Present through a page drag and its spring, so the dock shares the same timeline. */
export const pageSwipePosition = createStore<MotionValue<number> | null>(null);

/**
 * Whether the new tracker form is open. The dock's and the rail's create buttons open it; the
 * shell draws it, so it opens over any page.
 */
export const newTrackerOpen = createStore(false);
