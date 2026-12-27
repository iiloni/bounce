import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MotionGlobalConfig } from 'motion/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { pageSwipePosition } from '@/lib/dockState';
import { FILTER_PANEL_ID, filterPanel, filterPanelOpen } from '@/lib/filterPanel';
import { Dock, SideDock } from './Dock';

// What leaves the dock does so at once: a busy machine can draw so few frames that the wait for it
// ran out.
MotionGlobalConfig.skipAnimations = true;

beforeEach(() => {
  window.matchMedia = vi.fn(() => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});

async function open(path: string, component = Dock) {
  const root = createRootRoute({ component });
  const routes = [
    '/',
    '/trackers',
    '/insights',
    '/settings/account',
    '/settings/appearance',
    '/settings/home',
    '/trackers/new',
  ].map((page) => createRoute({ getParentRoute: () => root, path: page }));
  const router = createRouter({
    routeTree: root.addChildren(routes),
    history: createMemoryHistory({ initialEntries: ['/', path] }),
  });
  await act(() => router.load());
  render(<RouterProvider router={router} />);
  return router;
}

it('marks the open page and replaces it on a tab, so Back leaves the app', async () => {
  const router = await open('/trackers');
  const tabs = within(screen.getByRole('navigation', { name: 'Main' }));
  expect(tabs.getByRole('link', { name: 'Trackers' })).toHaveAttribute('aria-current', 'page');
  const before = router.history.length;
  fireEvent.keyDown(tabs.getByRole('link', { name: 'Insights' }), { key: 'Enter' });
  await vi.waitFor(() => expect(router.state.location.pathname).toBe('/insights'));
  expect(router.history.length).toBe(before);
  expect(pageSwipePosition.get()).toBeNull();
});

it('opens the new tracker page from its button, which is Back there', async () => {
  const router = await open('/trackers');
  fireEvent.click(screen.getByRole('button', { name: 'New tracker' }));
  await vi.waitFor(() => expect(router.state.location.pathname).toBe('/trackers/new'));
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  await vi.waitFor(() => expect(router.state.location.pathname).toBe('/trackers'));
});

it('stands on its side for a desktop, naming each page under its icon', async () => {
  const router = await open('/', SideDock);
  const tabs = within(screen.getByRole('navigation', { name: 'Main' }));
  expect(tabs.getByRole('link', { name: 'Pulse' })).toHaveAttribute('aria-current', 'page');
  expect(tabs.getByRole('link', { name: 'Trackers' })).toHaveTextContent('Trackers');
  fireEvent.keyDown(tabs.getByRole('link', { name: 'Trackers' }), { key: 'Enter' });
  await vi.waitFor(() => expect(router.state.location.pathname).toBe('/trackers'));
  fireEvent.click(screen.getByRole('button', { name: 'New tracker' }));
  await vi.waitFor(() => expect(router.state.location.pathname).toBe('/trackers/new'));
});

it('shows the filter button below New tracker only on the page that offers a panel', async () => {
  filterPanel.set({ page: '/trackers', count: 2 });
  try {
    const router = await open('/trackers', SideDock);
    const button = screen.getByRole('button', { name: 'Search and filter, 2 on' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(button).not.toHaveAttribute('aria-controls');
    fireEvent.click(button);
    expect(filterPanelOpen.get()).toBe(true);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(button).toHaveAttribute('aria-controls', FILTER_PANEL_ID);
    fireEvent.click(button);
    expect(filterPanelOpen.get()).toBe(false);

    fireEvent.keyDown(screen.getByRole('link', { name: 'Insights' }), { key: 'Enter' });
    await vi.waitFor(() => expect(router.state.location.pathname).toBe('/insights'));
    await vi.waitFor(() =>
      expect(screen.queryByRole('button', { name: /^Search and filter/ })).toBeNull(),
    );
  } finally {
    act(() => {
      filterPanel.set(null);
      filterPanelOpen.set(false);
    });
  }
});

it('picks the tab under a finger dragged down the desktop dock', async () => {
  const router = await open('/', SideDock);
  const nav = screen.getByRole('navigation', { name: 'Main' });
  nav.getBoundingClientRect = () =>
    ({ top: 100, left: 0, width: 72, height: 300, right: 72, bottom: 400 }) as DOMRect;
  nav.setPointerCapture = () => {};
  fireEvent.pointerDown(nav, { button: 0, clientX: 30, clientY: 120, pointerId: 1 });
  fireEvent.pointerMove(nav, { clientX: 30, clientY: 350, pointerId: 1 });
  fireEvent.pointerUp(nav, { clientX: 30, clientY: 350, pointerId: 1 });
  await vi.waitFor(() => expect(router.state.location.pathname).toBe('/insights'));
});

it('turns its tabs into a picker of Settings’ pages, which replaces the page', async () => {
  const router = await open('/settings/account');
  expect(screen.queryByRole('navigation', { name: 'Main' })).toBeNull();
  const selector = screen.getByRole('button', { name: 'Settings page: Account' });
  expect(selector).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(selector);
  expect(selector).toHaveAttribute('aria-expanded', 'true');
  const pages = within(screen.getByRole('navigation', { name: 'Settings pages' }));
  expect(pages.getByRole('button', { name: 'Account' })).toHaveAttribute('aria-current', 'page');
  // Not the admin's.
  expect(pages.queryByRole('button', { name: 'Users' })).toBeNull();
  const before = router.history.length;
  fireEvent.click(pages.getByRole('button', { name: 'Home' }));
  await vi.waitFor(() => expect(router.state.location.pathname).toBe('/settings/home'));
  expect(router.history.length).toBe(before);
  expect(screen.getByRole('button', { name: 'Settings page: Home' })).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  expect(screen.getByRole('button', { name: 'Back' })).toBeInTheDocument();
});

it('closes the picker on Escape or a tap outside it', async () => {
  await open('/settings/appearance');
  const selector = screen.getByRole('button', { name: 'Settings page: Appearance' });
  fireEvent.click(selector);
  fireEvent.keyDown(window, { key: 'Escape' });
  await vi.waitFor(() => expect(selector).toHaveAttribute('aria-expanded', 'false'));
  expect(selector).toHaveFocus();
  fireEvent.click(selector);
  fireEvent.pointerDown(document.body);
  await vi.waitFor(() => expect(selector).toHaveAttribute('aria-expanded', 'false'));
});
