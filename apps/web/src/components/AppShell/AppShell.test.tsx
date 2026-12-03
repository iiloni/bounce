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
import { AppShell } from './AppShell';

vi.mock('@/lib/collections', () => ({}));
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

it('gives a desktop the dock on its side, with the pages named and New tracker', async () => {
  desktop = true;
  await open('/trackers');
  const dock = within(screen.getByRole('navigation', { name: 'Main' }));
  expect(dock.getByRole('link', { name: 'Pulse' })).toHaveAttribute('href', '/');
  expect(dock.getByRole('link', { name: 'Trackers' })).toHaveAttribute('aria-current', 'page');
  expect(dock.getByRole('link', { name: 'Insights' })).toHaveTextContent('Insights');
  expect(document.querySelector('[data-side-dock]')).toBeInTheDocument();
  expect(document.querySelector('[data-dock]')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'New tracker' }));
  expect(newTrackerOpen.get()).toBe(true);
  expect(within(screen.getByRole('main')).getByText('The page at /trackers')).toBeInTheDocument();
  expect(screen.getByText('Update offered')).toBeInTheDocument();
});

it('gives a phone the dock at the bottom, its tabs icons alone', async () => {
  desktop = false;
  await open('/insights');
  expect(document.querySelector('[data-side-dock]')).not.toBeInTheDocument();
  const dock = within(screen.getByRole('navigation', { name: 'Main' }));
  expect(dock.getByRole('link', { name: 'Insights' })).toHaveAttribute('aria-current', 'page');
  expect(dock.getByRole('link', { name: 'Pulse' })).not.toHaveAttribute('aria-current');
  // A phone's tabs are icons alone.
  expect(dock.getByRole('link', { name: 'Insights' }).textContent).toBe('');
  const create = screen.getByRole('button', { name: 'New tracker' });
  expect(create).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(create);
  expect(newTrackerOpen.get()).toBe(true);
});

it.each([
  ['phone', false],
  ['desktop', true],
])('turns the %s dock’s button into Back on a page that is not a tab', async (_, wide) => {
  desktop = wide;
  const router = await open('/');
  await act(() => router.navigate({ to: '/settings/account' }));
  if (wide) {
    const dock = within(screen.getByRole('navigation', { name: 'Main' }));
    for (const link of dock.getAllByRole('link')) expect(link).not.toHaveAttribute('aria-current');
  } else {
    // A phone's tabs pick between Settings' pages there.
    expect(screen.getByRole('button', { name: 'Settings page: Account' })).toBeInTheDocument();
  }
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
