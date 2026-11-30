type Effect = 'tick' | 'light' | 'medium' | 'success' | 'warning' | 'threshold';

function perform(effect: Effect) {
  // A browser has only raw vibration, which Android Chrome honours only once the page has been
  // tapped; before that it blocks each call with a console warning.
  if (navigator.userActivation?.hasBeenActive ?? true)
    navigator.vibrate?.(effect === 'medium' ? 12 : effect === 'success' ? 14 : 8);
}

/** Haptics named by what happened, so components never choose raw strengths. */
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
};
