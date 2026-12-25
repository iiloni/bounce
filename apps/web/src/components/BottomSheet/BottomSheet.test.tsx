import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MotionGlobalConfig } from 'motion/react';
import { useRef, useState } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { BottomSheet } from './BottomSheet';

const back = vi.hoisted(() => ({ press: null as (() => void) | null }));
vi.mock('@/lib/backButton', () => ({
  useBackHandler: (active: boolean, onBack: () => void) => {
    back.press = active ? onBack : null;
  },
}));

// The sheet leaves the page once its exit animation ends. In real time that is most of the second
// `waitFor` allows, and more than it on a slow runner.
MotionGlobalConfig.skipAnimations = true;

beforeEach(() => {
  // jsdom has no media queries: every device is a phone without reduced motion.
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
});

function Example() {
  const [open, setOpen] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  return (
    <TooltipProvider>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      <BottomSheet open={open} onOpenChange={setOpen} title="Rename" initialFocusRef={field}>
        <input ref={field} aria-label="Name" />
      </BottomSheet>
    </TooltipProvider>
  );
}

it('opens on its field, and gives focus back to what opened it', async () => {
  render(<Example />);
  const opener = screen.getByRole('button', { name: 'Open' });
  opener.focus();
  fireEvent.click(opener);
  expect(await screen.findByRole('dialog', { name: 'Rename' })).toBeInTheDocument();
  await waitFor(() => expect(screen.getByLabelText('Name')).toHaveFocus());

  fireEvent.keyDown(screen.getByLabelText('Name'), { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  await waitFor(() => expect(opener).toHaveFocus());
});

it('closes from its button', async () => {
  render(<Example />);
  fireEvent.click(screen.getByRole('button', { name: 'Open' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Close' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
});

it('closes on Android’s back gesture, which it then leaves alone', async () => {
  render(<Example />);
  expect(back.press).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Open' }));
  await screen.findByRole('dialog');
  act(() => back.press?.());
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(back.press).toBeNull();
});
