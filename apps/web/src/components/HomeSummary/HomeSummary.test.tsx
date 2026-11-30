import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { HomeSummary } from './HomeSummary';

const home = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', () => ({ api: { home } }));
vi.mock('@/lib/auth', () => ({
  getSignedInUser: () => ({ id: 'one', name: 'Ada', email: 'ada@example.com' }),
}));

it('shows who is signed in and the zone of their home', async () => {
  home.mockResolvedValueOnce({ timeZone: 'Europe/Berlin' });
  render(<HomeSummary />);
  expect(screen.getByText('Signed in as Ada')).toBeInTheDocument();
  expect(await screen.findByText('Time zone: Europe/Berlin')).toBeInTheDocument();
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
});

it('says when it could not be loaded, and tries again', async () => {
  home.mockRejectedValueOnce(new Error('Offline'));
  home.mockResolvedValueOnce({ timeZone: 'Asia/Tokyo' });
  render(<HomeSummary />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not load your home.');
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('Time zone: Asia/Tokyo')).toBeInTheDocument();
});
