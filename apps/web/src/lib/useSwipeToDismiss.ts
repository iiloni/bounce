import { animate, type MotionValue } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { haptics } from '@/lib/haptics';
import { springs } from '@/lib/motion';

/** Finger travel past this distance dismisses the surface on release. */
const DISMISS_DISTANCE = 110;
/** The surface stays within this distance of its resting position. */
export const MAX_DRAG = 180;
/** How far a finger moves before the gesture decides what it is. */
const SLOP = 8;
/** A finger held still this long (ms) before it lifts has stopped: its last speed is no fling. */
const FLING_MS = 100;

/**
 * Pull down at the top or up at the bottom; let scrolling work between the edges. Catch's and
 * Throw's: a sideways swipe (the main pages' pager, a slider) and a scroller inside the surface
 * that is not at its edge keep their touches.
 */
export function useSwipeToDismiss({
  dragY,
  onDismiss,
  enabled,
  scrollElement,
  canStart,
}: {
  dragY: MotionValue<number>;
  onDismiss: () => void;
  enabled: boolean;
  /** When touches are on page content but the document owns its scroll. */
  scrollElement?: Element;
  /** Guards touch starts when an overlay or inert layer owns the interaction. */
  canStart?: (event: TouchEvent) => boolean;
}) {
  // A surface can mount after this hook's first effect has run, as a portal's does.
  const [element, setElement] = useState<HTMLElement | null>(null);
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;
  const canStartRef = useRef(canStart);
  canStartRef.current = canStart;

  useEffect(() => {
    if (!element || !enabled) return;
    let startX = 0;
    let startY: number | null = null;
    let target: EventTarget | null = null;
    let dragging = false;
    let armed = false;
    let lastY = 0;
    let lastTime = 0;
    let velocity = 0;
    let direction = 0;

    function onStart(event: TouchEvent) {
      if (!element || event.touches.length !== 1 || canStartRef.current?.(event) === false) {
        startY = null;
        return;
      }
      dragY.stop();
      const touch = event.touches[0];
      startX = touch?.clientX ?? 0;
      startY = touch?.clientY ?? null;
      target = event.target;
      dragging = false;
      armed = false;
      direction = 0;
      lastY = startY ?? 0;
      lastTime = event.timeStamp;
      velocity = 0;
    }

    function onMove(event: TouchEvent) {
      const touch = event.touches[0];
      if (startY === null || !touch || !element || event.touches.length !== 1) return;
      const delta = touch.clientY - startY;
      if (!dragging) {
        const across = Math.abs((touch.clientX ?? startX) - startX);
        if (Math.abs(delta) < SLOP && across < SLOP) return;
        // Sideways first: the pager's swipe or a control's drag, not a pull.
        if (across >= Math.abs(delta)) {
          startY = null;
          return;
        }
        const sign = Math.sign(delta);
        const scrollers = [...nestedScrollers(target, element), scrollElement ?? element];
        if (!scrollers.every((scroller) => atEdge(scroller, sign))) {
          startY = null;
          return;
        }
        direction = sign;
        dragging = true;
        // Typing into a field while pulling it away would be surprising.
        (document.activeElement as HTMLElement | null)?.blur();
      }
      event.preventDefault();
      velocity = (touch.clientY - lastY) / Math.max(1, event.timeStamp - lastTime);
      lastY = touch.clientY;
      lastTime = event.timeStamp;
      // Rubber-band: the surface follows the finger less the further it goes,
      // then stops at the cap instead of sliding off the screen.
      const distance = Math.max(0, delta * direction - SLOP);
      dragY.set(direction * Math.min(distance * 0.75, MAX_DRAG));
      const past = distance > DISMISS_DISTANCE;
      if (past !== armed) {
        armed = past;
        if (past) haptics.threshold();
      }
    }

    function onEnd(event: TouchEvent) {
      const flung =
        event.timeStamp - lastTime < FLING_MS &&
        Math.abs(dragY.get()) >= 24 &&
        velocity * direction > 0.6;
      if (
        dragging &&
        event.type !== 'touchcancel' &&
        event.touches.length === 0 &&
        (armed || flung)
      ) {
        if (!armed) haptics.threshold();
        onDismissRef.current();
      } else if (dragging) {
        animate(dragY, 0, springs.snappy);
      }
      startY = null;
      target = null;
      dragging = false;
    }

    element.addEventListener('touchstart', onStart, { passive: true });
    element.addEventListener('touchmove', onMove, { passive: false });
    element.addEventListener('touchend', onEnd);
    element.addEventListener('touchcancel', onEnd);
    return () => {
      element.removeEventListener('touchstart', onStart);
      element.removeEventListener('touchmove', onMove);
      element.removeEventListener('touchend', onEnd);
      element.removeEventListener('touchcancel', onEnd);
    };
  }, [dragY, element, enabled, scrollElement]);

  return setElement;
}

/** Whether a scroller has nothing further to show in the direction a finger pulls. */
function atEdge(scroller: Element, sign: number) {
  if (sign > 0) return scroller.scrollTop <= 1;
  return scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1;
}

/** The scrollers between a touch and the surface, which scroll before it can be pulled. */
function nestedScrollers(target: EventTarget | null, surface: Element) {
  const found: Element[] = [];
  if (!(target instanceof Element)) return found;
  for (let node: Element | null = target; node && node !== surface; node = node.parentElement) {
    if (node.scrollHeight <= node.clientHeight) continue;
    const { overflowY } = getComputedStyle(node);
    if (overflowY === 'auto' || overflowY === 'scroll') found.push(node);
  }
  return found;
}

/**
 * Something over the surface that takes its touches: a sheet, a menu, a listbox, the Settings
 * picker. Not a tracker's view, which is a surface that pulls away itself.
 */
const OVERLAY =
  '[role="dialog"]:not([data-tracker-view]), [role="alertdialog"], [role="menu"], [role="listbox"], [data-blocks-pull]';

/**
 * Whether a touch belongs to something other than a pull: an overlay open over the surface, a
 * field (a pull blurs it, which would save it), or a control that takes its own drags, as the
 * time dial does (`touch-action: none`).
 */
export function touchOwnedElsewhere(event: TouchEvent) {
  if (document.querySelector(OVERLAY)) return true;
  const target = event.target;
  if (!(target instanceof Element)) return false;
  if (target.closest('[inert], [data-no-pull], input, textarea, select, [contenteditable="true"]'))
    return true;
  for (
    let node: Element | null = target;
    node && node !== event.currentTarget;
    node = node.parentElement
  ) {
    if (getComputedStyle(node).touchAction === 'none') return true;
  }
  return false;
}
