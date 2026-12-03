import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { DeleteConfirm } from './DeleteConfirm';

it('counts the trackers in use and the deleted ones apart, and deletes on confirm', () => {
  const onConfirm = vi.fn();
  const { container } = render(
    <DeleteConfirm
      kind="category"
      name="Kitchen"
      count={{ active: 2, deleted: 3 }}
      outcome="under No category"
      onCancel={vi.fn()}
      onConfirm={onConfirm}
    />,
  );
  expect(container).toHaveTextContent('2 trackers are in Kitchen. They stay, under No category.');
  expect(container).toHaveTextContent('So are 3 deleted trackers, which lose it too.');
  fireEvent.click(screen.getByRole('button', { name: 'Delete category' }));
  expect(onConfirm).toHaveBeenCalledOnce();
});
