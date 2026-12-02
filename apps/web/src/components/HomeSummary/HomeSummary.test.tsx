import type { Home } from '@bounce/shared';
import { render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { updateSyncStatus } from '@/lib/syncStatus';
import { HomeSummary } from './HomeSummary';

const collections = vi.hoisted(() => ({
  home: undefined as Home | undefined,
  isLoading: false,
}));
const launch = vi.hoisted(() => ({ localRows: true, ready: vi.fn() }));
vi.mock('@/lib/launchScreen', () => ({ useLaunchScreenReady: launch.ready }));
vi.mock('@/lib/localRows', () => ({ useLocalRowsReady: () => launch.localRows }));
vi.mock('@/lib/collections', () => ({ useHome: () => collections }));
vi.mock('@/components/CategoryList/CategoryList', () => ({ CategoryList: () => null }));
vi.mock('@/components/TrackerList/TrackerList', () => ({
  TrackerList: ({ zone }: { zone: string }) => <p>Trackers in {zone}</p>,
}));
vi.mock('@/lib/auth', () => ({
  getSignedInUser: () => ({ id: 'one', name: 'Ada', email: 'ada@example.com' }),
}));

const home: Home = {
  id: 'home-1',
  timeZone: 'Europe/Berlin',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

beforeEach(() => {
  collections.home = undefined;
  collections.isLoading = false;
  launch.localRows = true;
  launch.ready.mockClear();
  updateSyncStatus({ offline: false, signedOut: false, incompatibility: null });
});

it('shows who is signed in and the zone of their home', () => {
  collections.home = home;
  // Still catching up with the server: the device's copy is enough to show.
  collections.isLoading = true;
  render(<HomeSummary />);
  expect(screen.getByText('Signed in as Ada')).toBeInTheDocument();
  expect(screen.getByText('Time zone: Europe/Berlin')).toBeInTheDocument();
  expect(screen.getByText('Trackers in Europe/Berlin')).toBeInTheDocument();
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
});

it('says it is loading until the first sync, unless there is no connection to wait on', () => {
  collections.isLoading = true;
  const { rerender } = render(<HomeSummary />);
  expect(screen.getByRole('status')).toHaveTextContent('Loading your home…');
  updateSyncStatus({ offline: true });
  rerender(<HomeSummary />);
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
});

it('holds the launch screen until the device’s rows are on the page', () => {
  launch.localRows = false;
  const { rerender } = render(<HomeSummary />);
  expect(launch.ready).toHaveBeenLastCalledWith(false);
  // The device has none, and the server's are on their way.
  launch.localRows = true;
  collections.isLoading = true;
  rerender(<HomeSummary />);
  expect(launch.ready).toHaveBeenLastCalledWith(false);
  collections.home = home;
  rerender(<HomeSummary />);
  expect(launch.ready).toHaveBeenLastCalledWith(true);
});
