import type { Transition } from 'motion/react';

/**
 * Spring presets, as Catch's. Springs (rather than eased durations) keep animations
 * interruptible: a new target picks up the current velocity instead of snapping.
 */
export const springs = {
  /** Small controls: the tab indicator, press feedback, icon swaps. */
  snappy: { type: 'spring', visualDuration: 0.3, bounce: 0.2 },
  /** Surfaces that change size. */
  smooth: { type: 'spring', visualDuration: 0.4, bounce: 0.15 },
} satisfies Record<string, Transition>;
