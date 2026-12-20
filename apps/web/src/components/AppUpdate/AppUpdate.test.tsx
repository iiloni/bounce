import { androidUpdateAvailable } from '@bounce/shared';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { updateSyncStatus } from '@/lib/syncStatus';
import {
  checkForUpdates,
  installServerVersion,
  useAndroidUpdateAvailable,
  useUpdates,
} from '@/lib/updates';
import { reloadForWebUpdate, useWebUpdates } from '@/lib/webUpdates';
import { AppUpdate } from './AppUpdate';

vi.mock('@/lib/updates', () => ({
  useUpdates: vi.fn(),
  useAndroidUpdateAvailable: vi.fn(),
  checkForUpdates: vi.fn(),
  installServerVersion: vi.fn(),
}));
vi.mock('@/lib/webUpdates', () => ({ useWebUpdates: vi.fn(), reloadForWebUpdate: vi.fn() }));
vi.mock('@/lib/api', () => ({ api: { releases: vi.fn() } }));
vi.mock('@/lib/theme', () => ({ useResolvedTheme: () => 'light' }));

let state: ReturnType<typeof useUpdates>;
beforeEach(() => {
  vi.clearAllMocks();
  updateSyncStatus({ incompatibility: null });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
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
  vi.mocked(useWebUpdates).mockReturnValue({ target: null, reloading: false, error: null });
  vi.mocked(api.releases).mockResolvedValue({ channel: 'stable', releases: [] });
});

describe('update settings', () => {
  it('installs the server’s version on Android', async () => {
    render(<AppUpdate />);
    expect(screen.getByText('Bounce 1.1.0 is available for this app.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Update to 1.1.0' }));
    expect(installServerVersion).toHaveBeenCalled();
    await screen.findByText('No releases in this channel yet.');
  });

  it('says why there is nothing to install', async () => {
    state.app = { version: '1.1.0', channel: 'stable' };
    const { rerender } = render(<AppUpdate />);
    expect(screen.getByText('This app matches the server version.')).toBeInTheDocument();
    state.app = { version: '1.0.0-preview', channel: 'preview' };
    rerender(<AppUpdate />);
    expect(screen.getByText(/different release channels/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Update to/ })).not.toBeInTheDocument();
    await screen.findByText('No releases in this channel yet.');
  });

  it('shows an install failure and checks again on request', async () => {
    state.installError = 'The update checksum did not match. Try again.';
    render(<AppUpdate />);
    expect(screen.getByRole('alert')).toHaveTextContent('checksum did not match');
    fireEvent.click(screen.getByRole('button', { name: 'Check for updates' }));
    expect(checkForUpdates).toHaveBeenCalled();
    await screen.findByText('No releases in this channel yet.');
  });

  it('keeps web reload available in Settings after prompt dismissal', async () => {
    state.android = false;
    vi.mocked(useWebUpdates).mockReturnValue({
      target: 'new-build',
      reloading: false,
      error: null,
    });
    render(<AppUpdate />);
    expect(screen.queryByText('App version')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reload to update' }));
    expect(reloadForWebUpdate).toHaveBeenCalled();
    expect(screen.getByRole('link', { name: 'GitHub repository' })).toHaveAttribute(
      'href',
      'https://github.com/iiloni/bounce',
    );
    await screen.findByText('No releases in this channel yet.');
  });

  it('explains an update the server requires, and how to get it, once the prompt is put off', async () => {
    state.android = false;
    updateSyncStatus({ incompatibility: 'client-too-old' });
    const { unmount } = render(<AppUpdate />);
    expect(screen.getByRole('alert')).toHaveTextContent('Reload to load the latest app');
    expect(screen.getByRole('alert')).toHaveTextContent('queued changes stay on this device');
    fireEvent.click(screen.getByRole('button', { name: 'Reload to update' }));
    expect(reloadForWebUpdate).toHaveBeenCalled();
    await screen.findByText('No releases in this channel yet.');
    unmount();

    state.android = true;
    render(<AppUpdate />);
    expect(screen.getByRole('alert')).toHaveTextContent('Install the matching app version');
    expect(screen.queryByRole('button', { name: 'Reload to update' })).not.toBeInTheDocument();
    await screen.findByText('No releases in this channel yet.');
  });

  it('asks for the server to be updated when it is the one behind', async () => {
    updateSyncStatus({ incompatibility: 'server-too-old' });
    render(<AppUpdate />);
    expect(screen.getByRole('alert')).toHaveTextContent('Your server needs an update');
    await screen.findByText('No releases in this channel yet.');
  });

  it('lists the channel’s releases, and offers to try again when GitHub cannot be reached', async () => {
    vi.mocked(api.releases).mockRejectedValueOnce(new Error('offline'));
    render(<AppUpdate />);
    await screen.findByText('Could not load releases from GitHub.');
    vi.mocked(api.releases).mockResolvedValueOnce({
      channel: 'stable',
      releases: [{ version: '1.1.0', name: 'Bounce 1.1.0', publishedAt: '2026-11-01T10:00:00Z' }],
    });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('link', { name: /Bounce 1\.1\.0/ })).toHaveAttribute(
      'href',
      'https://github.com/iiloni/bounce/releases/tag/v1.1.0',
    );
  });

  it('reads the releases again on a check and when the server moves to another version', async () => {
    const { rerender } = render(<AppUpdate />);
    await screen.findByText('No releases in this channel yet.');
    expect(api.releases).toHaveBeenCalledTimes(1);

    vi.mocked(api.releases).mockResolvedValueOnce({
      channel: 'stable',
      releases: [{ version: '1.2.0', name: 'Bounce 1.2.0', publishedAt: '2026-12-01T10:00:00Z' }],
    });
    fireEvent.click(screen.getByRole('button', { name: 'Check for updates' }));
    expect(checkForUpdates).toHaveBeenCalledOnce();
    await screen.findByRole('link', { name: /Bounce 1\.2\.0/ });
    expect(api.releases).toHaveBeenCalledTimes(2);

    state = { ...state, server: { version: '1.2.0', channel: 'stable' } };
    rerender(<AppUpdate />);
    await vi.waitFor(() => expect(api.releases).toHaveBeenCalledTimes(3));
  });

  it('lists nothing for a development server', () => {
    state.android = false;
    state.server = { version: null, channel: 'dev' };
    render(<AppUpdate />);
    expect(screen.getByText('Development')).toBeInTheDocument();
    expect(api.releases).not.toHaveBeenCalled();
  });
});
