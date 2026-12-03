import { type MouseEvent, type PointerEvent, useEffect, useRef } from 'react';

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

/** Presses that start inside an element with this attribute are its own, never a long-press. */
export const OWN_PRESS = 'data-own-press';

interface Hold {
  pointerId: number;
  x: number;
  y: number;
  timer: number;
  fired: boolean;
}

/**
 * Handlers that call `onLongPress` when an element is held still for `HOLD_MS`, or opened with
 * the context menu (a right click, or Android's own long-press). A slide, a scroll the browser
 * takes over, or a press that starts on an element marked `OWN_PRESS`, such as a button that has
 * a tap of its own, is not one; and the click that ends a long-press does nothing.
 */
export function useLongPress(onLongPress: () => void) {
  const hold = useRef<Hold | null>(null);
  const callback = useRef(onLongPress);
  callback.current = onLongPress;
  useEffect(() => () => window.clearTimeout(hold.current?.timer), []);

  const ownPress = (target: EventTarget) =>
    target instanceof Element && target.closest(`[${OWN_PRESS}]`) !== null;

  function cancel() {
    window.clearTimeout(hold.current?.timer);
    hold.current = null;
  }

  function fire(state: Hold) {
    window.clearTimeout(state.timer);
    state.fired = true;
    callback.current();
  }

  return {
    onPointerDown(event: PointerEvent) {
      cancel();
      if (event.button !== 0 || ownPress(event.target)) return;
      const state: Hold = {
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        timer: 0,
        fired: false,
      };
      state.timer = window.setTimeout(() => fire(state), HOLD_MS);
      hold.current = state;
    },
    onPointerMove(event: PointerEvent) {
      const state = hold.current;
      if (state?.pointerId !== event.pointerId || state.fired) return;
      const distance = Math.hypot(event.clientX - state.x, event.clientY - state.y);
      if (distance > LONG_PRESS_TOLERANCE) cancel();
    },
    onPointerUp(event: PointerEvent) {
      const state = hold.current;
      if (state?.pointerId !== event.pointerId) return;
      cancel();
      if (state.fired) swallowNextClick();
    },
    onPointerCancel: cancel,
    onContextMenu(event: MouseEvent) {
      if (ownPress(event.target)) return;
      event.preventDefault();
      const state = hold.current;
      if (state?.fired) return;
      cancel();
      callback.current();
    },
  };
}
