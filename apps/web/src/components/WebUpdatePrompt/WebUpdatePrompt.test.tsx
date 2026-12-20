import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { haptics } from '@/lib/haptics';
import { updateSyncStatus } from '@/lib/syncStatus';
import { holdUpdateReload } from '@/lib/useUpdateReloadBlocked';
import { reloadForWebUpdate, useWebUpdates } from '@/lib/webUpdates';
import { WebUpdatePrompt } from './WebUpdatePrompt';

const platform = vi.hoisted(() => ({ current: 'web' }));
vi.mock('@/lib/webUpdates', () => ({ useWebUpdates: vi.fn(), reloadForWebUpdate: vi.fn() }));
vi.mock('@/lib/haptics', () => ({ haptics: { selection: vi.fn() } }));
vi.mock('@capacitor/core', async (original) => {
  const actual = await original<typeof import('@capacitor/core')>();
  return {
    ...actual,
    Capacitor: { ...actual.Capacitor, getPlatform: () => platform.current },
  };
});

const offer = (target: string | null, extra: { reloading?: boolean; error?: string } = {}) =>
  vi.mocked(useWebUpdates).mockReturnValue({
    target,
    reloading: extra.reloading ?? false,
    error: extra.error ?? null,
  });

beforeEach(() => {
  vi.mocked(reloadForWebUpdate).mockClear();
  vi.mocked(haptics.selection).mockClear();
  platform.current = 'web';
  updateSyncStatus({ incompatibility: null });
  offer('build-2');
});

describe('web update prompt', () => {
  it('offers a new build and reloads into it only when asked', () => {
    render(<WebUpdatePrompt />);
    expect(screen.getByRole('dialog', { name: 'App update available' })).toHaveTextContent(
      'queued changes',
    );
    expect(reloadForWebUpdate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Reload to update' }));
    expect(haptics.selection).toHaveBeenCalledOnce();
    expect(reloadForWebUpdate).toHaveBeenCalledOnce();
  });

  it('stays dismissed for that build, and comes back for the next', () => {
    const { rerender } = render(<WebUpdatePrompt />);
    fireEvent.click(screen.getByRole('button', { name: 'Later' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    offer('build-3');
    rerender(<WebUpdatePrompt />);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('explains a required update, which can be put off to keep working offline', () => {
    act(() => updateSyncStatus({ incompatibility: 'client-too-old' }));
    render(<WebUpdatePrompt />);
    expect(
      screen.getByRole('dialog', { name: 'Update required to sync' }),
    ).toHaveAccessibleDescription(/can no longer sync with your server/);
    expect(screen.queryByRole('button', { name: 'Later' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Keep working offline' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(reloadForWebUpdate).not.toHaveBeenCalled();
  });

  it('explains a required update even when no newer build is known', () => {
    offer(null);
    act(() => updateSyncStatus({ incompatibility: 'client-too-old' }));
    const { rerender } = render(<WebUpdatePrompt />);
    expect(screen.getByRole('dialog', { name: 'Update required to sync' })).toBeInTheDocument();
    act(() => updateSyncStatus({ incompatibility: null }));
    rerender(<WebUpdatePrompt />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('explains a required update even after the same build was put off as optional', () => {
    const { rerender } = render(<WebUpdatePrompt />);
    fireEvent.click(screen.getByRole('button', { name: 'Later' }));
    act(() => updateSyncStatus({ incompatibility: 'client-too-old' }));
    rerender(<WebUpdatePrompt />);
    expect(screen.getByRole('dialog', { name: 'Update required to sync' })).toBeInTheDocument();
  });

  it('asks again for a newer build after choosing to keep working offline', () => {
    act(() => updateSyncStatus({ incompatibility: 'client-too-old' }));
    const { rerender } = render(<WebUpdatePrompt />);
    fireEvent.click(screen.getByRole('button', { name: 'Keep working offline' }));
    offer('build-3');
    rerender(<WebUpdatePrompt />);
    expect(screen.getByRole('dialog', { name: 'Update required to sync' })).toBeInTheDocument();
  });

  it('asks for no reload when the server is the one to update', () => {
    offer(null);
    act(() => updateSyncStatus({ incompatibility: 'server-too-old' }));
    render(<WebUpdatePrompt />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('leaves the Android app to its own prompt', () => {
    platform.current = 'android';
    act(() => updateSyncStatus({ incompatibility: 'client-too-old' }));
    render(<WebUpdatePrompt />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('keeps a failure in view, and cannot be dismissed while the reload is prepared', () => {
    offer('build-2', { error: 'Connect and try again' });
    const { rerender } = render(<WebUpdatePrompt />);
    expect(screen.getByRole('alert')).toHaveTextContent('Connect');
    offer('build-2', { reloading: true });
    rerender(<WebUpdatePrompt />);
    expect(screen.getByRole('button', { name: 'Preparing update…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Later' })).toBeDisabled();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBeInTheDocument();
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
