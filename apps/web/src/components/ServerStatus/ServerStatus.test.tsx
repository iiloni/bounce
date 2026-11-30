import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ServerStatus } from './ServerStatus';

afterEach(() => vi.unstubAllGlobals());

it('reports a healthy server', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ ok: true })),
  );
  render(<ServerStatus />);
  expect(screen.getByRole('status')).toHaveTextContent('Checking the server');
  expect(await screen.findByText('Connected to the server.')).toBeInTheDocument();
  expect(screen.queryByRole('button')).toBeNull();
});

it.each([
  ['a failed request', () => Promise.reject(new TypeError('offline'))],
  ['an error response', () => Promise.resolve(new Response('', { status: 502 }))],
  ['a page that is not the API', () => Promise.resolve(new Response('<html>'))],
])('offers to try again after %s', async (_name, answer) => {
  const fetch = vi.fn(answer);
  vi.stubGlobal('fetch', fetch);
  render(<ServerStatus />);
  expect(await screen.findByText('The server could not be reached.')).toBeInTheDocument();

  fetch.mockImplementation(async () => Response.json({ ok: true }));
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('Connected to the server.')).toBeInTheDocument();
});
