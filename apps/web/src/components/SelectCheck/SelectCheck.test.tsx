import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SelectCheck } from './SelectCheck';

describe('SelectCheck', () => {
  it('offers to start selecting when nothing is selected, a range with Shift', () => {
    const onSelect = vi.fn();
    const onClick = vi.fn();
    render(
      // biome-ignore lint/a11y/noStaticElementInteractions: stands in for the card beneath
      // biome-ignore lint/a11y/useKeyWithClickEvents: stands in for the card beneath
      <div onClick={onClick}>
        <SelectCheck name="Rent" selected={undefined} onSelect={onSelect} />
      </div>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Select Rent' }));
    expect(onSelect).toHaveBeenLastCalledWith(false);
    fireEvent.click(screen.getByRole('button', { name: 'Select Rent' }), { shiftKey: true });
    expect(onSelect).toHaveBeenLastCalledWith(true);
    // The card under the check must not open.
    expect(onClick).not.toHaveBeenCalled();
  });

  it('steps aside while trackers are being selected, and marks a selected one', () => {
    const { container, rerender } = render(
      <SelectCheck name="Rent" selected={false} onSelect={vi.fn()} />,
    );
    expect(screen.queryByRole('button', { name: 'Select Rent' })).toBeNull();
    expect(container.querySelector('svg')).toBeNull();
    rerender(<SelectCheck name="Rent" selected onSelect={vi.fn()} />);
    expect(container.querySelector('svg')).not.toBeNull();
  });
});
