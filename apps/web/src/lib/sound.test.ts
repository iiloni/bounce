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

/** A note's settled pitch, after the flick up from where it was struck. */
const settled = (oscillator: Oscillator | undefined) => pitch(oscillator).at(-1) ?? 0;

it('rises a fourth to land on the tonic for a Bounce: a small win, kept quiet', async () => {
  const playSound = await load();
  playSound('bounce', true);
  await settle();
  const [context] = contexts;
  expect(context?.resume).toHaveBeenCalled();
  // Two notes, each with the bar's overtone two octaves up.
  const [first, firstOvertone, second, secondOvertone] = context!.oscillators;
  expect(context!.oscillators).toHaveLength(4);
  expect(first!.type).toBe('sine');
  expect(settled(second)! / settled(first)!).toBeCloseTo(4 / 3, 2);
  expect(second!.started!).toBeGreaterThan(first!.started!);
  expect(settled(firstOvertone)).toBe(settled(first) * 4);
  expect(settled(secondOvertone)).toBe(settled(second) * 4);
  // Each is struck a touch flat and springs up, as a bounce.
  const [struck = 0, landed = 0] = pitch(first);
  expect(struck).toBeLessThan(landed);
  // The second note rings longest and loudest, and still quiet.
  const peak = (gain: Gain | undefined) => gain?.gain.events[1]?.[1] ?? 0;
  const peaks = context!.gains.map(peak);
  expect(Math.max(...peaks)).toBe(peak(context!.gains[2]));
  expect(Math.max(...peaks)).toBeLessThan(0.1);
  expect(second!.stopped!).toBe(Math.max(...context!.oscillators.map((o) => o.stopped!)));
  // Through a low-pass, so no overtone rings harsh.
  const [filter] = context!.filters;
  expect(filter!.type).toBe('lowpass');
  expect(filter!.connected).toEqual([context!.destination]);
});

it('falls back down, muted, for Undo, and plays the first note alone for a tap that satisfies nothing', async () => {
  const playSound = await load();
  playSound('undo', true);
  await settle();
  const [high, low] = contexts[0]!.oscillators;
  // No overtone: two notes, falling.
  expect(contexts[0]!.oscillators).toHaveLength(2);
  expect(settled(low)).toBeLessThan(settled(high));
  expect(low!.started!).toBeGreaterThan(high!.started!);

  playSound('bounce', true);
  await settle();
  playSound('logged', true);
  await settle();
  // One context for the page.
  expect(contexts).toHaveLength(1);
  const [, , win, , , , logged, overtone] = contexts[0]!.oscillators;
  expect(contexts[0]!.oscillators).toHaveLength(8);
  expect(settled(logged)).toBe(settled(win));
  expect(settled(overtone)).toBe(settled(logged) * 4);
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
  expect(context.oscillators).toHaveLength(6);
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
  expect(contexts[0]!.oscillators).toHaveLength(4);
});
