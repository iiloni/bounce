import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { Swatch } from './Swatch';

it('is a pressed or unpressed color, and does nothing while unavailable', () => {
  const onClick = vi.fn();
  const { rerender } = render(<Swatch color="green" label="Green" pressed onClick={onClick} />);
  const swatch = screen.getByRole('button', { name: 'Green' });
  expect(swatch).toHaveAttribute('data-color', 'green');
  expect(swatch).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(swatch);
  expect(onClick).toHaveBeenCalledOnce();

  rerender(
    <Swatch
      color="green"
      label="Green"
      hint="Green: already used by Garden"
      pressed={false}
      unavailable
      onClick={onClick}
    />,
  );
  // Still focusable, so its hint can say why, and described by it.
  expect(swatch).not.toBeDisabled();
  expect(swatch).toHaveAttribute('aria-disabled', 'true');
  expect(swatch).toHaveAccessibleDescription('Green: already used by Garden');
  fireEvent.click(swatch);
  expect(onClick).toHaveBeenCalledOnce();
});
