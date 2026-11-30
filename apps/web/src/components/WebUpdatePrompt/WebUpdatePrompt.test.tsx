import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { updateSyncStatus } from '@/lib/syncStatus';
import { holdUpdateReload } from '@/lib/useUpdateReloadBlocked';
import { reloadForWebUpdate, useWebUpdates } from '@/lib/webUpdates';
import { WebUpdatePrompt } from './WebUpdatePrompt';

vi.mock('@/lib/webUpdates', () => ({ useWebUpdates: vi.fn(), reloadForWebUpdate: vi.fn() }));
vi.mock('@/components/ManagementSurface/ManagementSurface', () => ({
  ManagementSurface: ({
    open,
    title,
    children,
  }: {
    open: boolean;
    title: string;
    children: ReactNode;
  }) =>
    open && (
      <section role="dialog" aria-label={title}>
        {children}
      </section>
    ),
}));

beforeEach(() => {
  vi.mocked(reloadForWebUpdate).mockClear();
  updateSyncStatus({ incompatibility: null });
  vi.mocked(useWebUpdates).mockReturnValue({ target: 'build-2', reloading: false, error: null });
});

describe('web update prompt', () => {
  it('offers a new build and reloads into it', () => {
    render(<WebUpdatePrompt />);
    expect(screen.getByRole('dialog', { name: 'App update available' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reload to update' }));
    expect(reloadForWebUpdate).toHaveBeenCalled();
  });

  it('stays dismissed for that build, and comes back for the next', () => {
    const { rerender } = render(<WebUpdatePrompt />);
    fireEvent.click(screen.getByRole('button', { name: 'Later' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    vi.mocked(useWebUpdates).mockReturnValue({ target: 'build-3', reloading: false, error: null });
    rerender(<WebUpdatePrompt />);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('leaves an update the server requires to the notice on the page', () => {
    updateSyncStatus({ incompatibility: 'client-too-old' });
    render(<WebUpdatePrompt />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('cannot be dismissed while the reload is being prepared', () => {
    vi.mocked(useWebUpdates).mockReturnValue({ target: 'build-2', reloading: true, error: null });
    render(<WebUpdatePrompt />);
    expect(screen.getByRole('button', { name: 'Preparing update…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Later' })).toBeDisabled();
  });

  it('waits while a draft holds the reload', () => {
    const release = holdUpdateReload();
    const { rerender } = render(<WebUpdatePrompt />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    act(release);
    rerender(<WebUpdatePrompt />);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});
