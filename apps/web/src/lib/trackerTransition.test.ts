import { afterEach, expect, it } from 'vitest';
import {
  CARD_FACE_FADE_END,
  cardFace,
  findCard,
  forgetOrigin,
  morphOpacity,
  rememberOrigin,
} from './trackerTransition';

function card(name: string) {
  const article = document.createElement('article');
  article.setAttribute('aria-label', name);
  article.id = 'card';
  const button = document.createElement('button');
  button.id = 'open';
  button.textContent = name;
  article.append(button);
  document.body.append(article);
  // jsdom lays nothing out; a card on screen has a box.
  article.getClientRects = () => [new DOMRect(0, 0, 100, 50)] as unknown as DOMRectList;
  return { article, button };
}

afterEach(() => {
  document.body.replaceChildren();
  forgetOrigin('t1');
});

it('fades the card’s face out before the view’s content comes in', () => {
  expect(morphOpacity(0)).toEqual({ face: 1, content: 0 });
  expect(morphOpacity(CARD_FACE_FADE_END).face).toBe(0);
  expect(morphOpacity(0.25).content).toBe(0);
  expect(morphOpacity(1)).toEqual({ face: 0, content: 1 });
});

it('remembers the card a tracker opened from, by the press or by focus', () => {
  const { article, button } = card('Water filter');
  button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  rememberOrigin('t1');
  expect(findCard('t1')).toBe(article);

  forgetOrigin('t1');
  expect(findCard('t1')).toBeNull();
});

it('finds the card again when the page drew it anew', () => {
  const { article, button } = card('Water filter');
  button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  rememberOrigin('t1');
  article.remove();
  const again = card('Water filter').article;
  expect(findCard('t1')).toBe(again);
});

it('draws a card’s face with nothing in it to reach', () => {
  const { article } = card('Water filter');
  const face = cardFace(article);
  expect(face.hasAttribute('aria-label')).toBe(false);
  expect(face.querySelector('[id]')).toBeNull();
  expect(face.id).toBe('');
});
