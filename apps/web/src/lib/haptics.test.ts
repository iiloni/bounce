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

afterEach(() => {
  vi.unstubAllGlobals();
  mocks.perform.mockClear();
});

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

it('tells a Bounce, a tap that satisfies nothing and an Undo apart in a phone browser', async () => {
  const { haptics, vibrate } = await load(false);
  haptics.bounce();
  haptics.logged();
  haptics.undo();
  // Two pulses in step with the sound's two strikes, 130 ms and 90 ms apart; one for a tap.
  expect(vibrate.mock.calls).toEqual([[[10, 120, 14]], [10], [[4, 86, 4]]]);
});

it('and in the Android app, with its tuned effects in step with the sound', async () => {
  vi.useFakeTimers();
  const { haptics } = await load(true);
  haptics.bounce();
  expect(mocks.perform.mock.calls).toEqual([[{ effect: 'light' }]]);
  vi.advanceTimersByTime(130);
  expect(mocks.perform.mock.calls).toEqual([[{ effect: 'light' }], [{ effect: 'success' }]]);
  mocks.perform.mockClear();
  haptics.logged();
  haptics.undo();
  vi.advanceTimersByTime(90);
  expect(mocks.perform.mock.calls).toEqual([
    [{ effect: 'light' }],
    [{ effect: 'tick' }],
    [{ effect: 'tick' }],
  ]);
  vi.useRealTimers();
});

it('does nothing where vibration is missing, refused or not yet allowed', async () => {
  mocks.native = false;
  vi.resetModules();
  const { haptics } = await import('./haptics');
  vi.stubGlobal('navigator', { ...navigator, vibrate: undefined });
  expect(() => haptics.bounce()).not.toThrow();
  vi.stubGlobal('navigator', {
    ...navigator,
    vibrate: () => {
      throw new Error('Not allowed');
    },
  });
  expect(() => haptics.undo()).not.toThrow();
  const vibrate = vi.fn();
  vi.stubGlobal('navigator', { ...navigator, vibrate, userActivation: { hasBeenActive: false } });
  haptics.bounce();
  expect(vibrate).not.toHaveBeenCalled();
});

it('never throws when the Android app refuses', async () => {
  const { haptics } = await load(true);
  mocks.perform.mockRejectedValueOnce(new Error('Unimplemented'));
  expect(() => haptics.bounce()).not.toThrow();
});
