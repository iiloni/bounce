import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { newTrackerOpen } from '@/lib/dockState';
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
vi.mock('@/components/NewTracker/NewTracker', () => ({ NewTracker: () => null }));
// The pager's own tests cover it; here it shows whatever route is open.
vi.mock('@/components/MainPagePager/MainPagePager', () => ({
  MainPagePager: ({ children }: { children: React.ReactNode }) => children,
}));

let desktop = false;

beforeEach(() => {
  updateSyncStatus({ offline: false, signedOut: false, pending: 0 });
  window.matchMedia = vi.fn((query: string) => ({
    matches: desktop && query.includes('48rem'),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  act(() => newTrackerOpen.set(false));
  vi.unstubAllGlobals();
});

async function open(path = '/') {
  const rootRoute = createRootRoute({
    component: () => (
      <TooltipProvider>
        <AppShell />
      </TooltipProvider>
    ),
  });
  const pages = ['/', '/trackers', '/insights', '/settings/account'].map((page) =>
    createRoute({
      getParentRoute: () => rootRoute,
      path: page,
      component: () => <p>The page at {page}</p>,
    }),
  );
  const router = createRouter({
    routeTree: rootRoute.addChildren(pages),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  await act(() => router.load());
  render(<RouterProvider router={router} />);
  return router;
}

it('gives a desktop a rail of the pages, New tracker, the account and Settings', async () => {
  desktop = true;
  await open('/trackers');
  const rail = within(screen.getByRole('complementary', { name: 'Navigation rail' }));
  const main = within(rail.getByRole('navigation', { name: 'Main' }));
  expect(main.getByRole('link', { name: 'Pulse' })).toHaveAttribute('href', '/');
  expect(main.getByRole('link', { name: 'Trackers' })).toHaveAttribute('aria-current', 'page');
  expect(main.getByRole('link', { name: 'Insights' })).toHaveAttribute('href', '/insights');
  expect(rail.getByRole('link', { name: 'Settings' })).toHaveAttribute('href', '/settings/account');
  expect(rail.getByRole('button', { name: 'Switch account' })).toBeInTheDocument();
  fireEvent.click(rail.getByRole('button', { name: 'New tracker' }));
  expect(newTrackerOpen.get()).toBe(true);
  expect(within(screen.getByRole('main')).getByText('The page at /trackers')).toBeInTheDocument();
  expect(screen.getByText('Update offered')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument();
});

it('says in the rail that changes are not reaching the server, and why', async () => {
  desktop = true;
  updateSyncStatus({ signedOut: true, pending: 2 });
  await open();
  const rail = within(screen.getByRole('complementary', { name: 'Navigation rail' }));
  expect(rail.getByRole('status')).toHaveTextContent('Signed out · 2 unsaved');
});

it('gives a phone a dock of the pages and New tracker, and no rail', async () => {
  desktop = false;
  await open('/insights');
  expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
  const dock = within(screen.getByRole('navigation', { name: 'Main' }));
  expect(dock.getByRole('link', { name: 'Insights' })).toHaveAttribute('aria-current', 'page');
  expect(dock.getByRole('link', { name: 'Pulse' })).not.toHaveAttribute('aria-current');
  const create = screen.getByRole('button', { name: 'New tracker' });
  expect(create).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(create);
  expect(newTrackerOpen.get()).toBe(true);
});

it('turns the dock’s button into Back on a page that is not a tab', async () => {
  desktop = false;
  const router = await open('/');
  await act(() => router.navigate({ to: '/settings/account' }));
  const dock = within(screen.getByRole('navigation', { name: 'Main' }));
  for (const link of dock.getAllByRole('link')) expect(link).not.toHaveAttribute('aria-current');
  expect(screen.queryByRole('button', { name: 'New tracker' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  await vi.waitFor(() => expect(router.state.location.pathname).toBe('/'));
});

it('moves between pages with the dock’s tabs from the keyboard', async () => {
  desktop = false;
  const router = await open('/');
  const dock = within(screen.getByRole('navigation', { name: 'Main' }));
  fireEvent.keyDown(dock.getByRole('link', { name: 'Trackers' }), { key: 'Enter' });
  await vi.waitFor(() => expect(router.state.location.pathname).toBe('/trackers'));
});
