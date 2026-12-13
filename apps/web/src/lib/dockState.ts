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

/** The main page last open, which a page that is not one (Settings, a tracker's form) returns to. */
export const lastMainPage = createStore<TabPath>('/');
