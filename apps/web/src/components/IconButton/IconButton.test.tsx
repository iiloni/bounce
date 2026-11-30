import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { IconButton } from './IconButton';

it('is named by its label and keeps its click from what it sits in', () => {
  const onClick = vi.fn();
  const onParentClick = vi.fn();
  render(
    <TooltipProvider>
      {/* biome-ignore lint/a11y: stands in for a clickable card */}
      <div onClick={onParentClick}>
        <IconButton label="Close" onClick={onClick} />
      </div>
    </TooltipProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(onClick).toHaveBeenCalledOnce();
  expect(onParentClick).not.toHaveBeenCalled();
});
