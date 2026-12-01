import { afterEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ native: false, perform: vi.fn(async () => {}) }));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => mocks.native },
  registerPlugin: () => ({ perform: mocks.perform }),
}));

async function load(native: boolean) {
  mocks.native = native;
  vi.resetModules();
  const vibrate = vi.fn();
  vi.stubGlobal('navigator', { ...navigator, vibrate });
  const { haptics } = await import('./haptics');
  return { haptics, vibrate };
}

afterEach(() => vi.unstubAllGlobals());

it('vibrates in a phone browser, harder for a pick-up than a tick', async () => {
  const { haptics, vibrate } = await load(false);
  haptics.selection();
  haptics.longPress();
  expect(vibrate.mock.calls).toEqual([[8], [12]]);
  expect(mocks.perform).not.toHaveBeenCalled();
});

it('asks the Android app for the effect of that name', async () => {
  const { haptics, vibrate } = await load(true);
  haptics.selection();
  haptics.success();
  expect(mocks.perform.mock.calls).toEqual([[{ effect: 'tick' }], [{ effect: 'success' }]]);
  expect(vibrate).not.toHaveBeenCalled();
});
