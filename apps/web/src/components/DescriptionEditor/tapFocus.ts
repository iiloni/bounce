import { createExtension } from '@blocknote/core';

/** How long after a touch ProseMirror leaves the caret to the browser. */
const TOUCH_MS = 500;

/**
 * Keeps the caret where a tap puts it when that tap also focuses the editor.
 *
 * ProseMirror places the caret of a mouse click itself, but leaves a tap's to the browser and
 * learns of it from `selectionchange`. Firefox moves the caret before it focuses the editor.
 * ProseMirror then notes the new caret as it gains focus, without taking it over, so the event
 * that follows tells it nothing new, and 20 ms later it puts its own caret back: what was typed
 * went where the caret had been. Announcing the change just before ProseMirror hears of the focus
 * has it take the tapped position first.
 *
 * Only a tap counts: focus by keyboard can reset the browser's caret to the start of the notes,
 * and ProseMirror is then right to restore its own.
 */
export const keepTappedCaret = createExtension({
  key: 'keepTappedCaret',
  mount({ dom, signal }) {
    let touched = Number.NEGATIVE_INFINITY;
    const touch = () => {
      touched = performance.now();
    };
    dom.addEventListener('touchstart', touch, { passive: true, signal });
    dom.addEventListener('touchend', touch, { passive: true, signal });
    dom.addEventListener(
      'focus',
      () => {
        if (performance.now() - touched > TOUCH_MS) return;
        dom.ownerDocument.dispatchEvent(new Event('selectionchange'));
      },
      // Capturing, so it runs before ProseMirror's own handler.
      { capture: true, signal },
    );
  },
});
