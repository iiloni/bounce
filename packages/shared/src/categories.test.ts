import { describe, expect, it } from 'vitest';
import { categorySchema, compareCategories, updateCategorySchema } from './categories';

const category = {
  id: '01980000-0000-7000-8000-000000000001',
  name: 'Kitchen',
  icon: null,
  color: null,
  position: 'a0',
  createdAt: '2026-10-14T09:30:00.000Z',
  updatedAt: '2026-10-14T09:30:00.000Z',
};

describe('category names', () => {
  it.each([
    ['  Kitchen ', 'Kitchen'],
    ['Kit\u0000chen\u0000', 'Kitchen'],
    ['\u0000 Car \u0000', 'Car'],
    ['x'.repeat(100), 'x'.repeat(100)],
  ])('stores %j as %j', (typed, stored) => {
    expect(categorySchema.parse({ ...category, name: typed }).name).toBe(stored);
  });

  it.each(['', '   ', '\u0000', 'x'.repeat(101)])('refuses %j', (name) => {
    expect(categorySchema.safeParse({ ...category, name }).success).toBe(false);
  });
});

describe('category updates', () => {
  it('carry only the fields given', () => {
    expect(updateCategorySchema.parse({ color: null })).toEqual({ color: null });
    expect(updateCategorySchema.parse({ name: ' Car ', icon: 'car-front' })).toEqual({
      name: 'Car',
      icon: 'car-front',
    });
  });

  it.each([
    {},
    { id: category.id },
    { homeId: category.id },
    { createdAt: category.createdAt },
    { color: 'not-a-color' },
    { icon: '../../icon' },
    { position: '' },
    { name: null },
  ])('refuse %j', (changes) => {
    expect(updateCategorySchema.safeParse(changes).success).toBe(false);
  });
});

it('orders categories by position, then id', () => {
  const at = (id: string, position: string) => ({ id, position });
  const rows = [at('b', 'a1'), at('c', 'a0'), at('a', 'a1'), at('d', 'Zz')];
  expect(rows.sort(compareCategories).map(({ id }) => id)).toEqual(['d', 'c', 'a', 'b']);
});
