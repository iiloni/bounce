import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  home: undefined as { id: string; timeZone: string } | undefined,
  isLoading: false,
  setHomeTimeZone: vi.fn(),
  toast: { success: vi.fn() },
}));
vi.mock('@/lib/collections', () => ({
  useHome: () => ({ home: state.home, isLoading: state.isLoading }),
}));
vi.mock('@/lib/homes', () => ({ setHomeTimeZone: state.setHomeTimeZone }));
// Its own tests cover it; here it only has to be there, also before the home is.
vi.mock('@/components/TagManager/TagManager', () => ({
  TagManager: () => <section aria-label="Tags" />,
}));
vi.mock('sonner', () => ({ toast: state.toast }));
vi.mock('@/components/ManagementSurface/ManagementSurface', () => ({
  ManagementSurface: ({
    open,
    title,
    children,
  }: {
    open: boolean;
    title: string;
    children: ReactNode;
  }) =>
    open && (
      <section role="dialog" aria-label={title}>
        {children}
      </section>
    ),
}));

import { HomeSettings } from './HomeSettings';

const deviceZone = (zone: string) =>
  vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
    ...new Intl.DateTimeFormat().resolvedOptions(),
    timeZone: zone,
  });

beforeEach(() => {
  state.home = { id: 'home', timeZone: 'Asia/Kathmandu' };
  state.isLoading = false;
  state.setHomeTimeZone.mockReset();
  state.toast.success.mockReset();
});
afterEach(() => vi.restoreAllMocks());

it('shows the home’s zone and moves it to one picked from the list', () => {
  deviceZone('Asia/Kathmandu');
  render(<HomeSettings />);
  expect(screen.getByText(/^Asia\/Kathmandu \(GMT\+5:45\)$/)).toBeInTheDocument();
  // The device is where the home is: nothing to offer.
  expect(screen.queryByRole('button', { name: /device’s time zone/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Change' }));
  const dialog = screen.getByRole('dialog', { name: 'Home time zone' });
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search time zones' }), {
    target: { value: 'new york' },
  });
  fireEvent.click(dialog.querySelector('[data-zone="America/New_York"]')!);
  expect(state.setHomeTimeZone).toHaveBeenCalledExactlyOnceWith('America/New_York');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(state.toast.success).toHaveBeenCalledWith('Time zone set to America/New York');
});

it('changes nothing for the zone it has', () => {
  deviceZone('Asia/Kathmandu');
  render(<HomeSettings />);
  fireEvent.click(screen.getByRole('button', { name: 'Change' }));
  fireEvent.click(document.querySelector('[data-zone="Asia/Kathmandu"]')!);
  expect(state.setHomeTimeZone).not.toHaveBeenCalled();
});

it('offers the device’s zone when it is another', () => {
  deviceZone('Europe/Berlin');
  render(<HomeSettings />);
  fireEvent.click(screen.getByRole('button', { name: 'Use this device’s time zone' }));
  expect(state.setHomeTimeZone).toHaveBeenCalledExactlyOnceWith('Europe/Berlin');
});

it('says so while the home has not reached the device, and has its tags meanwhile', () => {
  state.home = undefined;
  state.isLoading = true;
  const { rerender } = render(<HomeSettings />);
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
  expect(screen.getByRole('region', { name: 'Tags' })).toBeInTheDocument();
  state.isLoading = false;
  rerender(<HomeSettings />);
  expect(screen.getByRole('status')).toHaveTextContent('has not reached this device');
  expect(screen.getByRole('region', { name: 'Tags' })).toBeInTheDocument();
});
