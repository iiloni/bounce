import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { pageSwipePosition } from '@/lib/dockState';
import { Dock, SideDock } from './Dock';

beforeEach(() => {
  window.matchMedia = vi.fn(() => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});

async function open(path: string, component = Dock) {
  const root = createRootRoute({ component });
  const routes = ['/', '/trackers', '/insights', '/settings/account', '/trackers/new'].map((page) =>
    createRoute({ getParentRoute: () => root, path: page }),
  );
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
