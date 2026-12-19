import { androidUpdateAvailable } from '@bounce/shared';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { haptics } from '@/lib/haptics';
import { updateSyncStatus } from '@/lib/syncStatus';
import { useAndroidUpdateAvailable, useUpdates } from '@/lib/updates';
import { holdUpdateReload } from '@/lib/useUpdateReloadBlocked';
import { AppUpdatePrompt } from './AppUpdatePrompt';

const router = vi.hoisted(() => ({ navigate: vi.fn(), pathname: '/' }));
vi.mock('@/lib/updates', () => ({ useUpdates: vi.fn(), useAndroidUpdateAvailable: vi.fn() }));
vi.mock('@/lib/haptics', () => ({ haptics: { selection: vi.fn() } }));
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => router.navigate,
  useRouterState: ({ select }: { select: (state: unknown) => unknown }) =>
    select({ location: { pathname: router.pathname } }),
}));

let state: ReturnType<typeof useUpdates>;
beforeEach(() => {
  localStorage.clear();
  router.navigate.mockClear();
  vi.mocked(haptics.selection).mockClear();
  router.pathname = '/';
  updateSyncStatus({ incompatibility: null });
  state = {
    android: true,
    app: { version: '1.0.0', channel: 'stable' },
    server: { version: '1.1.0', channel: 'stable' },
    checking: false,
    error: null,
    installing: false,
    installError: null,
  };
  vi.mocked(useUpdates).mockImplementation(() => state);
  vi.mocked(useAndroidUpdateAvailable).mockImplementation(
    () => state.android && androidUpdateAvailable(state.app, state.server),
  );
});

describe('Android update prompt', () => {
  it.each(['equal', 'ahead', 'different channel', 'dev', 'web'])(
    'does not prompt for %s',
    (scenario) => {
      if (scenario === 'equal') state.app = state.server;
      if (scenario === 'ahead') state.app = { version: '2.0.0', channel: 'stable' };
      if (scenario === 'different channel')
        state.server = { version: '1.1.0-preview', channel: 'preview' };
      if (scenario === 'dev') state.app = { version: '0.0.0-dev', channel: 'dev' };
      if (scenario === 'web') state.android = false;
      render(<AppUpdatePrompt />);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    },
  );

  it('stays dismissed for that version across launches, and comes back for the next', () => {
    const { unmount } = render(<AppUpdatePrompt />);
    expect(screen.getByRole('dialog', { name: 'App update available' })).toHaveTextContent(
      'Bounce 1.1.0',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Later' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    unmount();
    const { rerender } = render(<AppUpdatePrompt />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    state.server = { version: '1.2.0', channel: 'stable' };
    rerender(<AppUpdatePrompt />);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('asks again once another version of the app is installed', () => {
    const { unmount } = render(<AppUpdatePrompt />);
    fireEvent.click(screen.getByRole('button', { name: 'Later' }));
    unmount();
    state.app = { version: '1.0.1', channel: 'stable' };
    render(<AppUpdatePrompt />);
    expect(screen.getByRole('dialog', { name: 'App update available' })).toBeInTheDocument();
  });

  it('forgets a dismissal kept before it was scoped to the installed app', () => {
    localStorage.setItem('bounce-update-prompt', JSON.stringify('server 1.1.0'));
    render(<AppUpdatePrompt />);
    expect(localStorage.getItem('bounce-update-prompt')).toBeNull();
  });

  it('remembers an optional dismissal but explains a newly required update', () => {
    const { rerender } = render(<AppUpdatePrompt />);
    fireEvent.click(screen.getByRole('button', { name: 'Later' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    act(() => updateSyncStatus({ incompatibility: 'client-too-old' }));
    rerender(<AppUpdatePrompt />);
    expect(screen.getByRole('dialog', { name: 'Update required to sync' })).toHaveTextContent(
      'resume syncing',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Keep working offline' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('explains a required update even without a newer release to offer', () => {
    state.server = null;
    updateSyncStatus({ incompatibility: 'client-too-old' });
    render(<AppUpdatePrompt />);
    expect(screen.getByRole('dialog', { name: 'Update required to sync' })).toBeInTheDocument();
  });

  it('leaves a browser’s required update to the web prompt', () => {
    state.android = false;
    state.app = null;
    updateSyncStatus({ incompatibility: 'client-too-old' });
    render(<AppUpdatePrompt />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('takes the user to the update in Settings', () => {
    render(<AppUpdatePrompt />);
    fireEvent.click(screen.getByRole('button', { name: 'Go to Update' }));
    expect(haptics.selection).toHaveBeenCalledOnce();
    expect(router.navigate).toHaveBeenCalledWith({ to: '/settings/update' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('stays out of the way on the Update page', () => {
    router.pathname = '/settings/update';
    updateSyncStatus({ incompatibility: 'client-too-old' });
    render(<AppUpdatePrompt />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('waits while a draft holds the reload', () => {
    const release = holdUpdateReload();
    const { rerender } = render(<AppUpdatePrompt />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    act(release);
    rerender(<AppUpdatePrompt />);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});
