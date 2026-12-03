import { Capacitor, registerPlugin } from '@capacitor/core';

type Effect = 'tick' | 'light' | 'medium' | 'success' | 'warning' | 'threshold';

// A local plugin in the Android project (HapticFeedbackPlugin.java).
const HapticFeedback = registerPlugin<{ perform(options: { effect: Effect }): Promise<void> }>(
  'HapticFeedback',
);

const native = Capacitor.isNativePlatform();

function perform(effect: Effect, vibration?: number | number[]) {
  try {
    if (native) void HapticFeedback.perform({ effect }).catch(() => {});
    // A browser has only raw vibration, which Android Chrome honours only once the page has been
    // tapped; before that it blocks each call with a console warning.
    else if (navigator.userActivation?.hasBeenActive ?? true)
      navigator.vibrate?.(vibration ?? (effect === 'medium' ? 12 : effect === 'success' ? 14 : 8));
  } catch {
    // Feedback is polish: a browser that refuses it must not stop what the tap did.
  }
}

/**
 * Haptics named by what happened, so components never choose raw strengths. Native ones use
 * the device's tuned effects and respect its touch feedback setting.
 */
export const haptics = {
  /** A choice among several: a page, a tab, a picker's option. */
  selection: () => perform('tick'),
  /** A control changes state: a switch flips, a sheet or form opens. */
  toggle: () => perform('light'),
  /** A press picks something up to drag it. */
  longPress: () => perform('medium'),
  /** Something was made or put in place. */
  success: () => perform('success'),
  /** A drag crossed the point where letting go commits. */
  threshold: () => perform('threshold'),
  /** Something destructive, such as removing for good. */
  warning: () => perform('warning'),
  /** A Bounce that satisfies an occurrence: the device's confirmation. */
  bounce: () => perform('success'),
  /** A tap that is logged but satisfies nothing, such as one before a calendar window. */
  logged: () => perform('light'),
  /** An Undo takes a Bounce back: the lightest tick, twice on the web to tell it apart. */
  undo: () => perform('tick', [4, 50, 4]),
};
