/** A touch that moves less than this is still a press, not a slide. */
export const LONG_PRESS_TOLERANCE = 8;

/** Holding a dock button this long opens its menu under the finger. */
export const HOLD_MS = 380;

/** Stops the click that ends a press that already did something from doing it again. */
export function swallowNextClick() {
  const swallow = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
  };
  window.addEventListener('click', swallow, { capture: true, once: true });
  window.setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 300);
}
