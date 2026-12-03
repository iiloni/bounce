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

// The lockup measures its width and reads the theme, which jsdom does not provide.
vi.mock('@/components/BrandLockup/BrandLockup', () => ({
  BrandLockup: () => <img alt="Bounce" />,
}));
vi.mock('@/components/AccountSwitcher/AccountSwitcher', () => ({
  AccountSwitcher: () => <button type="button">Switch account</button>,
}));

beforeEach(() => {
  updateSyncStatus({ offline: false, signedOut: false, pending: 0 });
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

it('gives the title, sync status, Settings and the account', async () => {
  updateSyncStatus({ offline: true });
  await open();
  expect(screen.getByRole('heading', { level: 1, name: 'Pulse' })).toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent('Offline');
  expect(screen.getByRole('link', { name: 'Settings' })).toHaveAttribute(
    'href',
    '/settings/appearance',
  );
  expect(screen.getByRole('button', { name: 'Switch account' })).toBeInTheDocument();
  // Scrolling to the top is offered once the title has left for its corner.
  expect(screen.getByRole('button', { name: 'Scroll to top' })).toBeDisabled();
});
