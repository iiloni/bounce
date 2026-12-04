import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ColorPicker, colorName } from './ColorPicker';

it('names colors as people say them', () => {
  expect(colorName('teal')).toBe('Teal');
  expect(colorName('dark-blue')).toBe('Indigo');
});

it('picks a color or none, but not one another tag holds', () => {
  const onChange = vi.fn();
  render(
    <ColorPicker
      value="teal"
      onChange={onChange}
      owners={new Map([['blue', { name: 'Garden', icon: 'leaf' }]])}
    />,
  );
  expect(screen.getByRole('button', { name: 'Teal' })).toHaveAttribute('aria-pressed', 'true');
  const taken = screen.getByRole('button', { name: 'Blue' });
  expect(taken).toHaveAttribute('aria-disabled', 'true');
  expect(taken.querySelector('svg')).toHaveClass('lucide-leaf');
  fireEvent.click(taken);
  // The one it has already changes nothing.
  fireEvent.click(screen.getByRole('button', { name: 'Teal' }));
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Red' }));
  fireEvent.click(screen.getByRole('button', { name: 'No color' }));
  expect(onChange.mock.calls).toEqual([['red'], [null]]);
});
