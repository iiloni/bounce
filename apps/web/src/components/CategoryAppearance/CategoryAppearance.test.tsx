import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { CategoryAppearance, colorName } from './CategoryAppearance';

it('picks a color and an icon, each of which can be none', () => {
  const onColorChange = vi.fn();
  const onIconChange = vi.fn();
  render(
    <CategoryAppearance
      color="green"
      icon="leaf"
      onColorChange={onColorChange}
      onIconChange={onIconChange}
    />,
  );
  expect(screen.getByRole('radio', { name: 'Green' })).toBeChecked();
  expect(screen.getByRole('radio', { name: 'Leaf' })).toBeChecked();
  fireEvent.click(screen.getByRole('radio', { name: 'No color' }));
  fireEvent.click(screen.getByRole('radio', { name: 'No icon' }));
  expect(onColorChange).toHaveBeenCalledWith(null);
  expect(onIconChange).toHaveBeenCalledWith(null);
});

it('names colors for people', () => {
  expect(colorName('dark-blue')).toBe('Indigo');
  expect(colorName('red')).toBe('Red');
});
