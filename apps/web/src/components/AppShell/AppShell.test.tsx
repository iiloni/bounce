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
import { openTrackerId } from '@/lib/trackerView';
import { AppShell } from './AppShell';

vi.mock('@/lib/collections', () => ({}));
vi.mock('@/components/AccountSwitcher/SignOutAccountHost', () => ({
  SignOutAccountHost: () => null,
}));
vi.mock('@/components/WebUpdatePrompt/WebUpdatePrompt', () => ({
  WebUpdatePrompt: () => <p>Update offered</p>,
}));
// The tracker view has its own tests; here only whether one is open matters.
vi.mock('@/components/TrackerDetail/TrackerDetail', () => ({ TrackerDetailHost: () => null }));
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
  openTrackerId.set(null);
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
  const pages = ['/', '/trackers', '/insights', '/settings/account', '/trackers/new'].map((page) =>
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
  const router = await open('/trackers');
  const dock = within(screen.getByRole('navigation', { name: 'Main' }));
  expect(dock.getByRole('link', { name: 'Pulse' })).toHaveAttribute('href', '/');
  expect(dock.getByRole('link', { name: 'Trackers' })).toHaveAttribute('aria-current', 'page');
  expect(dock.getByRole('link', { name: 'Insights' })).toHaveTextContent('Insights');
  expect(document.querySelector('[data-side-dock]')).toBeInTheDocument();
  expect(document.querySelector('[data-dock]')).not.toBeInTheDocument();
  expect(within(screen.getByRole('main')).getByText('The page at /trackers')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'New tracker' }));
  await vi.waitFor(() => expect(router.state.location.pathname).toBe('/trackers/new'));
  expect(screen.getByText('Update offered')).toBeInTheDocument();
});

it('gives a phone the dock at the bottom, its tabs icons alone', async () => {
  desktop = false;
  const router = await open('/insights');
  expect(document.querySelector('[data-side-dock]')).not.toBeInTheDocument();
  const dock = within(screen.getByRole('navigation', { name: 'Main' }));
  expect(dock.getByRole('link', { name: 'Insights' })).toHaveAttribute('aria-current', 'page');
  expect(dock.getByRole('link', { name: 'Pulse' })).not.toHaveAttribute('aria-current');
  // A phone's tabs are icons alone.
  expect(dock.getByRole('link', { name: 'Insights' }).textContent).toBe('');
  fireEvent.click(screen.getByRole('button', { name: 'New tracker' }));
  await vi.waitFor(() => expect(router.state.location.pathname).toBe('/trackers/new'));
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

/** A screen of this size, which decides whether a tracker opens beside the page or over it. */
function screenOf(width: number, height: number) {
  vi.stubGlobal('innerWidth', width);
  vi.stubGlobal('innerHeight', height);
}

it('gives a tracker the whole of a phone, whose own dock takes the main one’s place', async () => {
  desktop = false;
  screenOf(412, 915);
  await open('/trackers');
  act(() => openTrackerId.set('tracker-1'));
  // The main dock gives way, fading as the tracker grows, and takes no input meanwhile.
  const dock = document.querySelector('[data-dock]')?.parentElement;
  expect(dock).toHaveAttribute('inert');
  expect(document.querySelector('[data-page-column]')).toHaveAttribute('inert');
  act(() => openTrackerId.set(null));
  expect(dock).not.toHaveAttribute('inert');
  expect(document.querySelector('[data-page-column]')).not.toHaveAttribute('inert');
});

it('opens a tracker beside the page where the screen splits, leaving the page usable', async () => {
  desktop = true;
  screenOf(1280, 800);
  await open('/trackers');
  const column = document.querySelector<HTMLElement>('[data-page-column]');
  expect(column?.style.paddingRight).toBe('0px');
  act(() => openTrackerId.set('tracker-1'));
  expect(column).not.toHaveAttribute('inert');
  // The page narrows for the pane, and its cards reflow to the width left.
  expect(Number.parseInt(column?.style.paddingRight ?? '', 10)).toBeGreaterThan(0);
  expect(document.querySelector('[data-side-dock]')).toBeInTheDocument();
});

it('keeps a tablet’s dock at the bottom beside the pane', async () => {
  desktop = false;
  screenOf(700, 1000);
  await open('/trackers');
  act(() => openTrackerId.set('tracker-1'));
  expect(document.querySelector('[data-dock]')).toBeInTheDocument();
  expect(document.querySelector('[data-page-column]')).not.toHaveAttribute('inert');
});

it('keeps the tracker open beside the next page, and the open page’s tab closes it', async () => {
  desktop = true;
  screenOf(1280, 800);
  const router = await open('/trackers?tracker=tracker-1');
  act(() => openTrackerId.set('tracker-1'));
  const dock = within(screen.getByRole('navigation', { name: 'Main' }));
  fireEvent.keyDown(dock.getByRole('link', { name: 'Insights' }), { key: 'Enter' });
  await vi.waitFor(() => expect(router.state.location.pathname).toBe('/insights'));
  expect(router.state.location.search).toEqual({ tracker: 'tracker-1' });
  fireEvent.keyDown(dock.getByRole('link', { name: 'Insights' }), { key: 'Enter' });
  expect(openTrackerId.get()).toBeNull();
});
