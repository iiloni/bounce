import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { act, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { updateSyncStatus } from '@/lib/syncStatus';
import { AppShell } from './AppShell';

vi.mock('@/lib/collections', () => ({}));
vi.mock('@/components/AccountSwitcher/AccountSwitcher', () => ({
  AccountSwitcher: () => <button type="button">Switch account</button>,
}));
vi.mock('@/components/AccountSwitcher/SignOutAccountHost', () => ({
  SignOutAccountHost: () => null,
}));
vi.mock('@/components/WebUpdatePrompt/WebUpdatePrompt', () => ({
  WebUpdatePrompt: () => <p>Update offered</p>,
}));

async function open() {
  const rootRoute = createRootRoute({
    component: () => (
      <TooltipProvider>
        <AppShell />
      </TooltipProvider>
    ),
  });
  const home = createRoute({
    getParentRoute: () => rootRoute,
    path: '/',
    component: () => <p>The page</p>,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([home]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  });
  await act(() => router.load());
  render(<RouterProvider router={router} />);
}

beforeEach(() => updateSyncStatus({ offline: false, signedOut: false, pending: 0 }));

it('leads home, to settings and to other accounts', async () => {
  await open();
  const header = within(screen.getByRole('banner'));
  expect(header.getByRole('link', { name: /^Bounce/ })).toHaveAttribute('href', '/');
  expect(header.getByRole('link', { name: 'Settings' })).toHaveAttribute(
    'href',
    '/settings/account',
  );
  expect(header.getByRole('button', { name: 'Switch account' })).toBeInTheDocument();
  expect(within(screen.getByRole('main')).getByText('The page')).toBeInTheDocument();
  expect(screen.getByText('Update offered')).toBeInTheDocument();
});

it('says on every page that changes are not reaching the server, and why', async () => {
  updateSyncStatus({ signedOut: true, pending: 2 });
  await open();
  expect(within(screen.getByRole('banner')).getByRole('status')).toHaveTextContent(
    'Signed out · 2 unsaved',
  );
  expect(screen.getByRole('alert')).toHaveTextContent('Your session has ended.');
});
