import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  native: false,
  ringer: vi.fn(async () => ({ silent: false })),
}));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => mocks.native },
  registerPlugin: () => ({ get: mocks.ringer }),
}));

/** An audio parameter that records what was scheduled on it. */
class Param {
  value = 0;
  events: [string, number, number][] = [];
  setValueAtTime(value: number, time: number) {
    this.events.push(['set', value, time]);
  }
  linearRampToValueAtTime(value: number, time: number) {
    this.events.push(['linear', value, time]);
  }
  exponentialRampToValueAtTime(value: number, time: number) {
    this.events.push(['exponential', value, time]);
  }
}

class Node {
  connected: unknown[] = [];
  connect<T>(node: T) {
    this.connected.push(node);
    return node;
  }
  disconnect = vi.fn();
}

class Oscillator extends Node {
  type = '';
  frequency = new Param();
  onended: (() => void) | null = null;
  started: number | null = null;
  stopped: number | null = null;
  start(time: number) {
    this.started = time;
  }
  stop(time: number) {
    this.stopped = time;
  }
}

class Gain extends Node {
  gain = new Param();
}

class Filter extends Node {
  type = '';
  frequency = new Param();
}

let contexts: FakeContext[] = [];
let resume: () => Promise<void>;

class FakeContext {
  state: 'running' | 'suspended' | 'closed' = 'suspended';
  currentTime = 1;
  destination = new Node();
  oscillators: Oscillator[] = [];
  gains: Gain[] = [];
  filters: Filter[] = [];
  options: unknown;
  constructor(options: unknown) {
    this.options = options;
    contexts.push(this);
  }
  resume = vi.fn(async () => {
    await resume();
    this.state = 'running';
  });
  suspend = vi.fn(async () => {
    this.state = 'suspended';
  });
  createOscillator() {
    const node = new Oscillator();
    this.oscillators.push(node);
    return node;
  }
  createGain() {
    const node = new Gain();
    this.gains.push(node);
    return node;
  }
  createBiquadFilter() {
    const node = new Filter();
    this.filters.push(node);
    return node;
  }
}

async function load({ native = false, Context = FakeContext as unknown } = {}) {
  mocks.native = native;
  vi.resetModules();
  vi.stubGlobal('AudioContext', Context);
  return (await import('./sound')).playSound;
}

/** Where a tone's pitch starts and where it slides to, if it slides. */
const pitch = (oscillator: Oscillator | undefined) =>
  oscillator?.frequency.events.map(([, value]) => value) ?? [];

/** Lets the queued promises of a play settle. */
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  contexts = [];
  resume = async () => {};
  mocks.ringer.mockReset();
  mocks.ringer.mockResolvedValue({ silent: false });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('makes no audio at all while the user has sound off', async () => {
  const playSound = await load();
  playSound('bounce', false);
  await settle();
  expect(contexts).toEqual([]);
});

it('strikes a quiet, soft tone that lifts as it rings for a Bounce', async () => {
  const playSound = await load();
  playSound('bounce', true);
  await settle();
  const [context] = contexts;
  expect(context?.resume).toHaveBeenCalled();
  const [fundamental, overtone] = context!.oscillators;
  expect(context!.oscillators).toHaveLength(2);
  expect(fundamental!.type).toBe('sine');
  // It slides up, from where it was struck.
  const [from = 0, to = 0] = pitch(fundamental);
  expect(to).toBeGreaterThan(from);
  // Two octaves up, the bar's overtone rings quieter and dies sooner.
  expect(pitch(overtone)[0]).toBe(from * 4);
  const peak = (gain: Gain) => gain.gain.events[1]![1];
  expect(peak(context!.gains[0]!)).toBeLessThan(0.1);
  expect(peak(context!.gains[1]!)).toBeLessThan(peak(context!.gains[0]!));
  expect(overtone!.stopped!).toBeLessThan(fundamental!.stopped!);
  // Through a low-pass, so nothing is bright enough to read as an alert.
  const [filter] = context!.filters;
  expect(filter!.type).toBe('lowpass');
  expect(filter!.connected).toEqual([context!.destination]);
});

it('steps down without the overtone for Undo, and plays plainer for a tap that satisfies nothing', async () => {
  const playSound = await load();
  playSound('undo', true);
  await settle();
  const [undo] = contexts[0]!.oscillators;
  expect(contexts[0]!.oscillators).toHaveLength(1);
  const [from = 0, to = 0] = pitch(undo);
  expect(to).toBeLessThan(from);

  playSound('logged', true);
  await settle();
  // One context for the page.
  expect(contexts).toHaveLength(1);
  const logged = contexts[0]!.oscillators[1]!;
  expect(logged.frequency.events).toHaveLength(1);
  expect(logged.stopped! - logged.started!).toBeLessThan(undo!.stopped! - undo!.started!);
});

it('lets go of each tone once it has rung, and of the device’s audio once idle', async () => {
  const playSound = await load();
  playSound('bounce', true);
  await settle();
  const context = contexts[0]!;
  for (const oscillator of context.oscillators) oscillator.onended?.();
  for (const node of [...context.oscillators, ...context.gains, ...context.filters])
    expect(node.disconnect).toHaveBeenCalled();
  expect(context.suspend).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(3000);
  expect(context.suspend).toHaveBeenCalled();
  // And takes it back at the next tap.
  playSound('undo', true);
  await settle();
  expect(context.resume).toHaveBeenCalledTimes(2);
  expect(context.oscillators).toHaveLength(3);
});

it('stays quiet, and never throws, where audio is missing or refused', async () => {
  let playSound = await load({ Context: null });
  expect(contexts).toEqual([]);
  expect(() => playSound('bounce', true)).not.toThrow();

  playSound = await load({
    Context: class {
      constructor() {
        throw new Error('Not allowed');
      }
    },
  });
  expect(() => playSound('bounce', true)).not.toThrow();

  playSound = await load();
  resume = () => Promise.reject(new Error('Not allowed'));
  expect(() => playSound('bounce', true)).not.toThrow();
  await settle();
  expect(contexts[0]!.oscillators).toEqual([]);
});

it('drops a sound that could only start long after its tap', async () => {
  const playSound = await load();
  resume = () => new Promise((resolve) => setTimeout(resolve, 1000));
  playSound('bounce', true);
  await vi.advanceTimersByTimeAsync(1000);
  expect(contexts[0]!.oscillators).toEqual([]);
});

it('asks the Android app, and stays quiet on silent or vibrate', async () => {
  const playSound = await load({ native: true });
  mocks.ringer.mockResolvedValueOnce({ silent: true });
  playSound('bounce', true);
  await settle();
  expect(mocks.ringer).toHaveBeenCalled();
  expect(contexts[0]!.oscillators).toEqual([]);

  playSound('bounce', true);
  await settle();
  expect(contexts[0]!.oscillators).toHaveLength(2);
});
