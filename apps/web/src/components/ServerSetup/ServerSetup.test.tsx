import { API_PROTOCOL_HEADER, inviteLink } from '@bounce/shared';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ServerSetup } from './ServerSetup';

const mocks = vi.hoisted(() => ({
  loadPage: vi.fn(),
  setServerUrl: vi.fn(),
  server: '',
}));
// The lockup measures its width and reads the theme, which jsdom does not provide.
vi.mock('@/components/BrandLockup/BrandLockup', () => ({
  BrandLockup: () => <img alt="Bounce" />,
}));
vi.mock('@/lib/pageLoad', () => ({ loadPage: mocks.loadPage }));
vi.mock('@/lib/serverUrl', () => ({
  getServerUrl: () => mocks.server,
  setServerUrl: mocks.setServerUrl,
}));

const fetched = vi.fn<typeof fetch>();
beforeEach(() => {
  vi.clearAllMocks();
  mocks.server = '';
  fetched.mockImplementation(async () => Response.json({ ok: true }));
  vi.stubGlobal('fetch', fetched);
});
afterEach(() => vi.unstubAllGlobals());

function connect(text: string) {
  fireEvent.change(screen.getByLabelText('Server address'), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
}

it('connects to the server at the address, and goes on to sign in', async () => {
  render(<ServerSetup returnTo="/settings/account" />);
  connect(' https://bounce.example.com/some/page ');
  await waitFor(() =>
    expect(mocks.loadPage).toHaveBeenCalledWith('/login?redirect=%2Fsettings%2Faccount'),
  );
  expect(mocks.setServerUrl).toHaveBeenCalledWith('https://bounce.example.com');
  const [address, init] = fetched.mock.calls[0] ?? [];
  expect(String(address)).toBe('https://bounce.example.com/api/health');
  // Catch's and Throw's servers refuse it, and the WebView then refuses the answer.
  expect(init?.headers).toHaveProperty(API_PROTOCOL_HEADER);
  expect(init?.credentials).toBe('omit');
});

it('takes an address as it is said, and starts from the one in use', async () => {
  mocks.server = 'https://old.example.com';
  render(<ServerSetup />);
  expect(screen.getByLabelText('Server address')).toHaveValue('https://old.example.com');
  connect('bounce.example.com:8443');
  await waitFor(() =>
    expect(mocks.setServerUrl).toHaveBeenCalledWith('https://bounce.example.com:8443'),
  );
});

it('opens the sign-up of a pasted invite link', async () => {
  const token = `${'aB3_-'.repeat(8)}xyz`;
  render(<ServerSetup />);
  connect(inviteLink('https://bounce.example.com', token));
  await waitFor(() => expect(mocks.loadPage).toHaveBeenCalledWith(`/login#invite=${token}`));
  expect(mocks.setServerUrl).toHaveBeenCalledWith('https://bounce.example.com');
});

it.each([
  ['nothing there', async () => Promise.reject(new TypeError('Failed to fetch'))],
  ['an error page', async () => new Response('Bad gateway', { status: 502 })],
  ['another app', async () => new Response('<!doctype html>')],
  ['another answer', async () => Response.json({ status: 'fine' })],
])('keeps the server it had with %s', async (_what, answer) => {
  fetched.mockImplementation(answer);
  render(<ServerSetup />);
  connect('https://elsewhere.example.com');
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not reach a Bounce server');
  expect(screen.getByRole('button', { name: 'Connect' })).toBeEnabled();
  expect(mocks.setServerUrl).not.toHaveBeenCalled();
  expect(mocks.loadPage).not.toHaveBeenCalled();
});

it.each(['javascript:alert(1)', 'file:///etc/hosts', 'ftp://bounce.example.com', 'http://'])(
  'asks nothing of %s',
  async (text) => {
    render(<ServerSetup />);
    connect(text);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(fetched).not.toHaveBeenCalled();
  },
);
