import { motionValue } from 'motion/react';

/**
 * The card ⇄ view transition on a phone, Catch's note (its `lib/noteTransition.ts`): a
 * "container transform". The card a tracker opened from is remembered as it opens; the view
 * grows out of its rectangle and, on close, shrinks back into wherever that card is by then.
 * The pane beside the page never morphs: it slides.
 */
/** 0 while no tracker covers the screen, 1 while one does. The dock stays over it as it moves. */
export const viewProgress = motionValue(0);

export type Rect = { x: number; y: number; width: number; height: number; radius: number };

/** The card's face fades out by this progress, as the view's content starts to show. */
export const CARD_FACE_FADE_END = 0.35;

const clamp = (value: number) => Math.min(1, Math.max(0, value));

/**
 * The card's face and the view's content during the morph. The content waits for the face to
 * have mostly gone, since two layers of text read as a double exposure.
 */
export function morphOpacity(progress: number) {
  return {
    face: clamp(1 - progress / CARD_FACE_FADE_END),
    content: clamp((progress - 0.25) / 0.45),
  };
}

/**
 * The phone's one dock, as Catch's over a note: the view's dock takes the main dock's place in
 * the same glass, at once, and only what is in it moves. New tracker's button widens into Bounce
 * as the view opens and narrows back as it closes, or folds away for a deleted tracker, whose dock
 * has no Bounce.
 */
export const DOCK_BUTTON_WIDTH = '4rem';
export const BOUNCE_WIDTH = '8rem';

/** What the view's dock keeps where the main dock keeps New tracker, for the main dock to grow from. */
export const trackerDockAction = motionValue<'bounce' | 'none'>('bounce');

export function rectOf(element: Element): Rect {
  const box = element.getBoundingClientRect();
  const radius = Number.parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0;
  return { x: box.left, y: box.top, width: box.width, height: box.height, radius };
}

type Origin = { card: HTMLElement; name: string | null };
const origins = new Map<string, Origin>();

// A tap on a card, such as Pulse's or the catalog's, opens its tracker without focusing
// anything, so the press itself says where the tracker opened from.
let pressed: { target: Element; at: number } | null = null;
const PRESS_MS = 1000;
if (typeof document !== 'undefined') {
  document.addEventListener(
    'pointerdown',
    (event) => {
      if (event.target instanceof Element) pressed = { target: event.target, at: Date.now() };
    },
    { capture: true, passive: true },
  );
}

/** A tracker's card: the article it is drawn in, as on Pulse and in the catalog. */
const cardOf = (element: Element | null) =>
  element?.closest<HTMLElement>('article[aria-label]') ?? null;

/** Remembers the card a tracker is opening from, if it opened from one. */
export function rememberOrigin(trackerId: string) {
  const press = pressed && Date.now() - pressed.at < PRESS_MS ? pressed.target : null;
  const card = cardOf(press) ?? cardOf(document.activeElement);
  if (card) origins.set(trackerId, { card, name: card.getAttribute('aria-label') });
  else origins.delete(trackerId);
}

/** The card a tracker opened from, if one is on screen. */
export function findCard(trackerId: string): HTMLElement | null {
  const origin = origins.get(trackerId);
  if (!origin) return null;
  if (origin.card.isConnected && origin.card.getClientRects().length > 0) return origin.card;
  // The page drew it again, as a list re-rendered: the same tracker's card by its name.
  if (!origin.name) return null;
  for (const card of document.querySelectorAll<HTMLElement>(
    `article[aria-label="${CSS.escape(origin.name)}"]`,
  )) {
    if (card.getClientRects().length > 0) {
      origin.card = card;
      return card;
    }
  }
  return null;
}

/**
 * Where the view grows from or shrinks back to: its card, while any of it is on screen. Null
 * otherwise, such as a tracker opened from a notification, or one deleted from its view; the
 * view then fades in or out where it is.
 */
export function measureCard(trackerId: string): Rect | null {
  const card = findCard(trackerId);
  if (!card) return null;
  const box = card.getBoundingClientRect();
  if (box.bottom < 0 || box.top > window.innerHeight) return null;
  return rectOf(card);
}

/** Forgets a tracker's card once its view has closed. */
export function forgetOrigin(trackerId: string) {
  origins.delete(trackerId);
}

/**
 * A still copy of a card, drawn on the view while it grows out of the card or shrinks back into
 * it. Nothing in it can be reached: it is the card's look alone.
 */
export function cardFace(card: HTMLElement): HTMLElement {
  const face = card.cloneNode(true) as HTMLElement;
  face.removeAttribute('aria-label');
  face.removeAttribute('id');
  for (const element of face.querySelectorAll('[id]')) element.removeAttribute('id');
  // As big as the card was: the face is cut off by the surface growing past it, never stretched.
  const box = card.getBoundingClientRect();
  face.style.margin = '0';
  face.style.width = `${box.width}px`;
  face.style.height = `${box.height}px`;
  face.style.transform = 'none';
  face.style.opacity = '1';
  return face;
}
