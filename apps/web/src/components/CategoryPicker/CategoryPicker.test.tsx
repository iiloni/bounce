import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ createCategory: vi.fn(() => 'new') }));
vi.mock('@/lib/categories', () => ({ createCategory: mocks.createCategory }));
vi.mock('@/lib/collections', () => ({
  useCategories: () => ({
    categories: [
      {
        id: 'kitchen',
        name: 'Kitchen',
        icon: 'utensils',
        color: 'orange',
        position: 'a0',
        createdAt: '',
        updatedAt: '',
      },
    ],
    isLoading: false,
  }),
}));

import { CategoryMark, CategoryPicker, sameName } from './CategoryPicker';

beforeEach(() => mocks.createCategory.mockClear());

it('marks a category with its icon, a dot of its color, or nothing', () => {
  const icon = render(<CategoryMark icon="bed" color="blue" />);
  expect(icon.container.querySelector('svg')).toHaveClass('lucide-bed');
  icon.unmount();
  const dot = render(<CategoryMark icon={null} color="blue" />);
  expect(dot.container.querySelector('[data-color="blue"] .rounded-full')).not.toBeNull();
  dot.unmount();
  expect(render(<CategoryMark icon={null} color={null} />).container).toBeEmptyDOMElement();
});

it('makes a category in place with its color and icon, and picks it', () => {
  const onChange = vi.fn();
  render(<CategoryPicker value={null} onChange={onChange} />);
  fireEvent.click(screen.getByRole('button', { name: 'New category' }));
  fireEvent.change(screen.getByLabelText('Category name'), { target: { value: ' Car ' } });
  fireEvent.click(screen.getByRole('radio', { name: 'Blue' }));
  fireEvent.click(screen.getByRole('radio', { name: 'Car' }));
  fireEvent.keyDown(screen.getByLabelText('Category name'), { key: 'Enter' });
  expect(mocks.createCategory).toHaveBeenCalledExactlyOnceWith('Car', {
    color: 'blue',
    icon: 'car',
  });
  expect(onChange).toHaveBeenCalledWith('new');
  expect(screen.getByRole('button', { name: 'New category' })).toHaveFocus();
});

it('picks the category a new name matches rather than making a twin', () => {
  const onChange = vi.fn();
  render(<CategoryPicker value={null} onChange={onChange} />);
  fireEvent.click(screen.getByRole('button', { name: 'New category' }));
  fireEvent.change(screen.getByLabelText('Category name'), { target: { value: 'KITCHEN' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add category' }));
  expect(mocks.createCategory).not.toHaveBeenCalled();
  expect(onChange).toHaveBeenCalledWith('kitchen');
});

it('compares names as a reader would', () => {
  expect(sameName(' Needs  a ladder', 'needs a LADDER ')).toBe(true);
  expect(sameName('Car', 'Cars')).toBe(false);
});
