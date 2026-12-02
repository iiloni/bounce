import { render, screen } from '@testing-library/react';
import { act } from 'react';
import { afterEach, expect, it } from 'vitest';
import { updateSyncStatus } from '@/lib/syncStatus';
import { SyncIndicator } from './SyncIndicator';

const synced = {
  pending: 0,
  offline: false,
  signedOut: false,
  incompatibility: null,
  sharedTab: false,
};
afterEach(() => act(() => updateSyncStatus(synced)));

it('says nothing while changes reach the server', () => {
  render(<SyncIndicator />);
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
});

it.each([
  [{ pending: 1 }, 'Saving…'],
  [{ offline: true }, 'Offline'],
  [{ offline: true, pending: 2 }, 'Offline · 2 unsaved'],
  [{ offline: true, sharedTab: true }, 'Offline · use the other tab'],
  [{ signedOut: true, offline: true, pending: 1 }, 'Signed out · 1 unsaved'],
  [{ incompatibility: 'client-too-old', pending: 3 }, 'Update the app to sync · 3 unsaved'],
  [{ incompatibility: 'server-too-old' }, 'Update the server to sync'],
] as const)('shows %j', (changes, label) => {
  updateSyncStatus(changes);
  render(<SyncIndicator />);
  expect(screen.getByRole('status')).toHaveTextContent(label);
});

it('names the status in the collapsed rail, where it shows as an icon', () => {
  updateSyncStatus({ offline: true, pending: 2 });
  render(<SyncIndicator compact />);
  expect(screen.getByRole('status')).toHaveTextContent('Offline · 2 unsaved');
});
