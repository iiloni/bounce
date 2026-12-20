import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { act, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { pageTopBlur } from '@/components/PageTopBlur/PageTopBlur';
import { TooltipProvider } from '@/components/ui/tooltip';
import { updateSyncStatus } from '@/lib/syncStatus';
import { type HeaderSelection, PageHeader } from './PageHeader';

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

async function open(selection: HeaderSelection | null = null) {
  const root = createRootRoute({
    component: () => (
      <TooltipProvider>
        <PageHeader title="Pulse" selection={selection} />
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

it('turns its corners into the count and the actions of what is selected', async () => {
  const onClose = vi.fn();
  await open({
    count: 3,
    hidden: 1,
    onClose,
    actions: (
      <button type="button" onClick={vi.fn()}>
        Delete
      </button>
    ),
  });
  expect(
    screen.getByRole('status', { name: '3 selected, 1 hidden by search or filters' }),
  ).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Settings' })).toBeNull();
  screen.getByRole('button', { name: 'Clear selection' }).click();
  expect(onClose).toHaveBeenCalled();
});

it('keeps its controls in the page column and leaves the blur to the shell', async () => {
  await open();
  const header = document.querySelector('[data-page-header]');
  expect(header?.closest('[data-page-column-layer]')).not.toBeNull();
  expect(header?.querySelector('.page-top-blur')).toBeNull();
  // At the top of the page, the title rides it and the blur stays out.
  expect(pageTopBlur.get()).toEqual({ collapsed: false, offsetY: undefined });
});
