import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ManagementSurface } from './ManagementSurface';

beforeEach(() => {
  // jsdom has no media queries: every device is a phone with motion.
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
});

it('shows its content under its title while open, and asks to close', async () => {
  const onClose = vi.fn();
  const surface = (open: boolean) => (
    <TooltipProvider>
      <ManagementSurface open={open} title="Create invite" onClose={onClose}>
        <p>Who is it for?</p>
      </ManagementSurface>
    </TooltipProvider>
  );
  const { rerender } = render(surface(false));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  rerender(surface(true));
  expect(await screen.findByRole('dialog', { name: 'Create invite' })).toHaveTextContent(
    'Who is it for?',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(onClose).toHaveBeenCalledOnce();
});
