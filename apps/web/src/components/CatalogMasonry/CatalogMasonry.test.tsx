import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CatalogMasonry, type MasonryGroup } from './CatalogMasonry';

/** The canvas's width, and each card's and heading's height by its `data-height`. */
let canvasWidth = 600;
const observers: ResizeObserverCallback[] = [];

beforeEach(() => {
  canvasWidth = 600;
  observers.length = 0;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: ResizeObserverCallback) {
        observers.push(callback);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.hasAttribute('data-catalog-canvas') ? canvasWidth : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return Number(this.querySelector('[data-height]')?.getAttribute('data-height') ?? 0);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const card = (id: string, height: number) => ({
  id,
  card: (
    <article aria-label={id} data-height={height}>
      {id}
    </article>
  ),
});
const group = (key: string, cards: MasonryGroup['cards']): MasonryGroup => ({
  key,
  heading: <h2 data-height={28}>{key}</h2>,
  cards,
});

/** Lets motion draw what its values were set to. */
const frame = () => act(() => new Promise((resolve) => requestAnimationFrame(resolve)));

/** The element that places a card in the canvas. */
const cell = (name: string) =>
  screen.getByRole('article', { name }).closest<HTMLElement>('[data-masonry]');

/** Where a card is drawn, from its cell's transform, which leaves out an axis at 0. */
function position(name: string) {
  const transform = cell(name)?.style.transform ?? '';
  const axis = (name: string) =>
    Number(transform.match(new RegExp(`${name}\\((-?[\\d.]+)px\\)`))?.[1] ?? 0);
  return [axis('translateX'), axis('translateY')];
}

it('lays every group out in one canvas, in reading order, from what it measured', async () => {
  const groups = [
    group('Kitchen', [card('Oven', 100), card('Hob', 40), card('Sink', 30)]),
    group('Car', [card('Tyres', 50)]),
  ];
  const { container } = render(<CatalogMasonry groups={groups} />);
  await frame();
  const canvas = container.querySelector<HTMLElement>('[data-catalog-canvas]');
  // Each heading, then its cards, as the keyboard and a screen reader meet them.
  expect(
    [...(canvas?.children ?? [])].map((item) => [
      item.getAttribute('data-masonry'),
      item.getAttribute('data-group'),
      item.textContent,
    ]),
  ).toEqual([
    ['heading', 'Kitchen', 'Kitchen'],
    ['card', 'Kitchen', 'Oven'],
    ['card', 'Kitchen', 'Hob'],
    ['card', 'Kitchen', 'Sink'],
    ['heading', 'Car', 'Car'],
    ['card', 'Car', 'Tyres'],
  ]);
  // Two columns of 294px at 600px wide, the cards 12px under their heading.
  expect(position('Oven')).toEqual([0, 40]);
  expect(position('Hob')).toEqual([306, 40]);
  expect(position('Sink')).toEqual([306, 92]);
  // The next group starts 24px under the tallest column of the last.
  expect(position('Tyres')).toEqual([0, 204]);
  expect(canvas?.style.height).toBe('254px');
  expect(cell('Oven')?.style.width).toBe('294px');
  expect(cell('Oven')?.style.visibility).toBe('');
});

it('stacks one column where it is narrow', async () => {
  canvasWidth = 390;
  render(<CatalogMasonry groups={[group('Kitchen', [card('Oven', 100), card('Hob', 40)])]} />);
  await frame();
  expect(position('Oven')).toEqual([0, 40]);
  expect(position('Hob')).toEqual([0, 152]);
});

it('keeps a card that changes group, and lets what is gone leave', async () => {
  const { rerender, container } = render(
    <CatalogMasonry
      groups={[
        group('Kitchen', [card('Oven', 100), card('Hob', 40)]),
        group('Car', [card('Tyres', 50)]),
      ]}
    />,
  );
  await frame();
  const oven = screen.getByRole('article', { name: 'Oven' });
  rerender(<CatalogMasonry groups={[group('High', [card('Tyres', 50), card('Oven', 100)])]} />);
  // The same element, moved, not a new one.
  expect(screen.getByRole('article', { name: 'Oven' })).toBe(oven);
  expect(oven.closest('[data-masonry]')?.getAttribute('data-group')).toBe('High');
  const leaving = container.querySelectorAll('[data-exiting]');
  expect([...leaving].map((item) => item.textContent).sort()).toEqual(['Car', 'Hob', 'Kitchen']);
  for (const item of leaving) expect(item).toHaveAttribute('inert');
  expect(screen.queryByRole('article', { name: 'Hob' })).toBeNull();
});

it('hides what it has not measured, until the canvas has a width', async () => {
  canvasWidth = 0;
  render(<CatalogMasonry groups={[group('Kitchen', [card('Oven', 100)])]} />);
  await frame();
  const cell = document.querySelector<HTMLElement>('[data-masonry="card"]');
  expect(cell?.style.visibility).toBe('hidden');
});

it('lets everything that left go, however quickly it comes and goes', async () => {
  const both = [
    group('Kitchen', [card('Oven', 100), card('Hob', 40)]),
    group('Car', [card('Tyres', 50)]),
  ];
  const car = [group('Car', [card('Tyres', 50)])];
  const { rerender, container } = render(<CatalogMasonry groups={both} />);
  await frame();
  const oven = screen.getByRole('article', { name: 'Oven' });
  rerender(<CatalogMasonry groups={car} />);
  rerender(<CatalogMasonry groups={both} />);
  // Back before it had faded: the same card, in the page again.
  expect(screen.getByRole('article', { name: 'Oven' })).toBe(oven);
  expect(container.querySelectorAll('[data-exiting]')).toHaveLength(0);
  rerender(<CatalogMasonry groups={car} />);
  expect(container.querySelectorAll('[data-exiting]')).toHaveLength(3);
  await waitFor(() => expect(container.querySelectorAll('[data-masonry]')).toHaveLength(2), {
    timeout: 2000,
  });
});
