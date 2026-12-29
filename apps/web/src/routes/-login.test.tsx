import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fakeTimeoutSignal, lockManager } from '@/test/lockManager';

const user = { id: 'ada', name: 'Ada', email: 'ada@example.com' };
const MARK = `bounce-account-removed:${user.id}`;

vi.mock('@tanstack/react-router', async (actual) => ({
  ...(await actual<typeof import('@tanstack/react-router')>()),
  Link: () => null,
}));

vi.mock('@/components/BrandLockup/BrandLockup', () => ({ BrandLockup: () => null }));

let isUpdateReloadBlocked: typeof import('@/lib/useUpdateReloadBlocked').isUpdateReloadBlocked;
let answer: (response: Response) => void;
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const button = (name: string) => screen.queryByRole<HTMLButtonElement>('button', { name });

beforeEach(async () => {
  localStorage.clear();
  sessionStorage.clear();
  vi.resetModules();
  vi.useFakeTimers();
  vi.spyOn(AbortSignal, 'timeout').mockImplementation(fakeTimeoutSignal);
  vi.stubGlobal('navigator', { ...navigator, locks: lockManager() });
  vi.stubGlobal(
    'fetch',
    vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          answer = resolve;
        }),
    ),
  );
  ({ isUpdateReloadBlocked } = await import('@/lib/useUpdateReloadBlocked'));
  const { Route } = await import('./login');
  vi.spyOn(Route, 'useSearch').mockReturnValue({});
  const Login = Route.options.component!;
  // The router splits it into a file of its own.
  await Login.preload?.();
  render(<Login />);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function submit(mode: string) {
  if (mode === 'Create account') fireEvent.click(button('Need an account? Sign up')!);
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: user.email } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'password123' } });
  fireEvent.click(button(mode)!);
  await pass(0);
}
const accept = () =>
  answer(Response.json({ user, token: 'bare' }, { headers: { 'set-auth-token': 'new-token' } }));
const storedToken = () => localStorage.getItem('bounce-auth-token');

it.each(['Sign in', 'Create account'])('says what "%s" waits for, while it waits', async (mode) => {
  localStorage.setItem(MARK, 'true');
  void navigator.locks.request(MARK, () => new Promise(() => {})).catch(() => {});
  await submit(mode);
  // The server has yet to answer, as with any sign-in.
  expect(button(mode)?.disabled).toBe(true);
  expect(screen.getByRole('status').textContent).toBe('');
  accept();
  await pass(100);
  expect(button('Finishing sign-out…')?.disabled).toBe(true);
  expect(screen.getByRole('status').textContent).toBe('Finishing sign-out…');
  expect(storedToken()).toBeNull();
  await pass(21_500);
  expect(storedToken()).toBe('new-token');
  expect(button('Finishing sign-out…')).toBeNull();
  expect(screen.getByRole('status').textContent).toBe('');
});

it('keeps an update from loading the page over a session that is not stored yet', async () => {
  localStorage.setItem(MARK, 'true');
  void navigator.locks.request(MARK, () => new Promise(() => {})).catch(() => {});
  expect(isUpdateReloadBlocked()).toBe(false);
  await submit('Sign in');
  // The server can have made it before its answer is here.
  expect(isUpdateReloadBlocked()).toBe(true);
  accept();
  await pass(20_500);
  expect(storedToken()).toBeNull();
  expect(isUpdateReloadBlocked()).toBe(true);
  await pass(1000);
  expect(storedToken()).toBe('new-token');
  expect(isUpdateReloadBlocked()).toBe(false);
});
