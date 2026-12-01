import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ checkCompatibility: vi.fn(), checkForWebUpdates: vi.fn() }));
vi.mock('./compatibility', () => ({ checkCompatibility: mocks.checkCompatibility }));
vi.mock('./webUpdates', () => ({ checkForWebUpdates: mocks.checkForWebUpdates }));

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.useFakeTimers();
  // Offline, both fail.
  mocks.checkCompatibility.mockRejectedValue(new Error('Offline'));
  mocks.checkForWebUpdates.mockRejectedValue(new Error('Offline'));
});
afterEach(() => vi.useRealTimers());

it('checks at launch, on return after a while and on reconnecting, until stopped', async () => {
  const { watchUpdates } = await import('./updates');
  const stop = watchUpdates();
  expect(mocks.checkCompatibility).toHaveBeenCalledExactlyOnceWith(true);
  expect(mocks.checkForWebUpdates).toHaveBeenCalledTimes(1);

  // Switching windows back and forth is not worth a request each time.
  window.dispatchEvent(new Event('focus'));
  expect(mocks.checkCompatibility).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(60_000);
  window.dispatchEvent(new Event('online'));
  expect(mocks.checkCompatibility).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(5 * 60_000);
  expect(mocks.checkCompatibility).toHaveBeenCalledTimes(3);

  stop();
  window.dispatchEvent(new Event('online'));
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  expect(mocks.checkCompatibility).toHaveBeenCalledTimes(3);
});
