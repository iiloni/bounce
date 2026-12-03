import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { SETTINGS_PAGES, settingsPageFor } from '@/lib/settings';
import { SettingsLayout } from './SettingsLayout';

const updates = vi.hoisted(() => ({ ready: false }));
vi.mock('@/lib/updateReady', async (original) => ({
  ...(await original<typeof import('@/lib/updateReady')>()),
  useUpdateReady: () => updates.ready,
}));

async function open(path: string, { wide = true, admin = false } = {}) {
  const root = createRootRoute({
    component: () => (
      <SettingsLayout
        current={settingsPageFor(window.location.pathname) ?? settingsPageFor(path)}
        wide={wide}
        admin={admin}
      >
        <p>Page content</p>
      </SettingsLayout>
    ),
  });
  const routes = SETTINGS_PAGES.map(({ path: page }) =>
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

it('lists the pages beside the open one, under their sections, and names it', async () => {
  await open('/settings/home');
  const nav = within(screen.getByRole('navigation', { name: 'Settings pages' }));
  expect(nav.getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
  expect(nav.getByRole('link', { name: 'Account' })).not.toHaveAttribute('aria-current');
  expect(nav.getByRole('region', { name: 'You' })).toBeInTheDocument();
  expect(nav.queryByRole('region', { name: 'Admin' })).toBeNull();
  expect(screen.getByRole('heading', { level: 2, name: 'Home' })).toBeInTheDocument();
  expect(screen.getByText('Page content')).toBeInTheDocument();
});

it('lists the admin’s pages for the admin', async () => {
  await open('/settings/account', { admin: true });
  const nav = within(screen.getByRole('navigation', { name: 'Settings pages' }));
  expect(nav.getByRole('link', { name: 'Users' })).toHaveAttribute('href', '/settings/admin/users');
});

it('moves between pages without adding to history', async () => {
  const router = await open('/settings/account');
  const before = router.history.length;
  fireEvent.click(screen.getByRole('link', { name: 'Appearance' }));
  await vi.waitFor(() => expect(router.state.location.pathname).toBe('/settings/appearance'));
  expect(router.history.length).toBe(before);
});

it('leaves the list to the dock on a phone', async () => {
  await open('/settings/account', { wide: false });
  expect(screen.queryByRole('navigation', { name: 'Settings pages' })).toBeNull();
  expect(screen.getByText('Page content')).toBeInTheDocument();
});

it('marks Update while an update waits, without renaming it', async () => {
  updates.ready = true;
  await open('/settings/account');
  const nav = within(screen.getByRole('navigation', { name: 'Settings pages' }));
  const update = nav.getByRole('link', { name: 'Update' });
  expect(update).toHaveAttribute('href', '/settings/update');
  expect(update).toHaveAttribute('aria-description', 'Update available');
  expect(update.querySelector('[data-update-dot]')).not.toBeNull();
  expect(nav.getByRole('link', { name: 'Account' })).not.toHaveAttribute('aria-description');
  updates.ready = false;
});
