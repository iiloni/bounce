import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { act, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { updateSyncStatus } from '@/lib/syncStatus';
import { PageHeader } from './PageHeader';

vi.mock('@/components/AccountSwitcher/AccountSwitcher', () => ({
  AccountSwitcher: () => <button type="button">Switch account</button>,
}));

let desktop = false;
beforeEach(() => {
  updateSyncStatus({ offline: false, signedOut: false, pending: 0 });
  window.matchMedia = vi.fn((query: string) => ({
    matches: desktop && query.includes('48rem'),
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});

async function open() {
  const root = createRootRoute({
    component: () => (
      <TooltipProvider>
        <PageHeader title="Pulse" />
      </TooltipProvider>
    ),
  });
  const router = createRouter({
    routeTree: root,
    history: createMemoryHistory({ initialEntries: ['/'] }),
  });
  await act(() => router.load());
  render(<RouterProvider router={router} />);
}

it('gives a phone the title, sync status, Settings and the account', async () => {
  desktop = false;
  updateSyncStatus({ offline: true });
  await open();
  expect(screen.getByRole('heading', { level: 1, name: 'Pulse' })).toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent('Offline');
  expect(screen.getByRole('link', { name: 'Settings' })).toHaveAttribute(
    'href',
    '/settings/account',
  );
  expect(screen.getByRole('button', { name: 'Switch account' })).toBeInTheDocument();
  // Scrolling to the top is offered once the title has left for its corner.
  expect(screen.getByRole('button', { name: 'Scroll to top' })).toBeDisabled();
});

it('gives a desktop the title alone, beside the rail that has the rest', async () => {
  desktop = true;
  await open();
  expect(screen.getByRole('heading', { level: 1, name: 'Pulse' })).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Settings' })).not.toBeInTheDocument();
});
