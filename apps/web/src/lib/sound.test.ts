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

/** A buffer of noise played once: the knock. */
class Source extends Oscillator {
  buffer: unknown = null;
}

class Gain extends Node {
  gain = new Param();
}

class Filter extends Node {
  type = '';
  frequency = new Param();
  Q = new Param();
}

let contexts: FakeContext[] = [];
let resume: () => Promise<void>;

class FakeContext {
  state: 'running' | 'suspended' | 'closed' = 'suspended';
  currentTime = 1;
  sampleRate = 48_000;
  destination = new Node();
  oscillators: Oscillator[] = [];
  sources: Source[] = [];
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
  createBuffer(_channels: number, length: number) {
    const samples = new Float32Array(length);
    return { getChannelData: () => samples };
  }
  createBufferSource() {
    const node = new Source();
    this.sources.push(node);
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

/** A tone's settled pitch, at the end of its sweep. */
const settled = (oscillator: Oscillator | undefined) => pitch(oscillator).at(-1) ?? 0;
/** The loudest a gain is ever set to. */
const peak = (gain: Gain) => Math.max(...gain.gain.events.map(([, value]) => value));
/** Each tone's fundamental: a tone has three harmonics, the fundamental first. */
const fundamentals = (context: FakeContext) => context.oscillators.filter((_, i) => i % 3 === 0);

it('rebounds twice for a Bounce, rising a fifth, each struck with a woody knock', async () => {
  const playSound = await load();
  playSound('bounce', true);
  await settle();
  const [context] = contexts;
  expect(context?.resume).toHaveBeenCalled();
  expect(context!.oscillators).toHaveLength(6);
  const [first, second] = fundamentals(context!);
  expect(first!.type).toBe('sine');
  // Each dips as it lands, then springs up an octave.
  const [struck = 0, dipped = 0, sprung = 0] = pitch(first);
  expect(dipped).toBeLessThan(struck);
  expect(sprung).toBe(struck * 2);
  // The second a fifth above the first, 130 ms on.
  expect(settled(second) / settled(first)).toBeCloseTo(3 / 2, 2);
  expect(second!.started! - first!.started!).toBeCloseTo(0.13, 5);
  // Its harmonics ring above it.
  expect(pitch(context!.oscillators[1])[0]).toBe(struck * 2);
  expect(pitch(context!.oscillators[2])[0]).toBe(struck * 3);
  // A knock of band-passed noise with each strike.
  expect(context!.sources.map(({ started }) => started)).toEqual([first!.started, second!.started]);
  const bands = context!.filters.filter(({ type }) => type === 'bandpass');
  expect(bands).toHaveLength(2);
  expect(bands[0]!.frequency.value).toBe(1800);
  // Quiet: nothing peaks at a tenth of full scale.
  expect(Math.max(...context!.gains.map(peak))).toBeLessThan(0.1);
  const [master] = context!.filters;
  expect(master!.type).toBe('lowpass');
  expect(master!.connected).toEqual([context!.destination]);
});

it('falls back down, muted, for Undo, and rebounds once for a tap that satisfies nothing', async () => {
  const playSound = await load();
  playSound('bounce', true);
  await settle();
  const [win] = fundamentals(contexts[0]!);
  const bright = contexts[0]!.filters[0]!.frequency.value;

  playSound('undo', true);
  await settle();
  // One context for the page.
  expect(contexts).toHaveLength(1);
  const [, , high, low] = fundamentals(contexts[0]!);
  const [from = 0, to = 0] = pitch(high);
  expect(to).toBe(from / 2);
  expect(settled(low)).toBeLessThan(settled(high));
  expect(low!.started! - high!.started!).toBeCloseTo(0.09, 5);
  const muted = contexts[0]!.filters.filter(({ type }) => type === 'lowpass')[1]!;
  expect(muted.frequency.value).toBeLessThan(bright);
  // One softer knock.
  expect(contexts[0]!.sources).toHaveLength(3);

  playSound('logged', true);
  await settle();
  const logged = fundamentals(contexts[0]!).slice(4);
  expect(logged).toHaveLength(1);
  expect(pitch(logged[0])).toEqual(pitch(win));
  expect(contexts[0]!.sources).toHaveLength(4);
});

it('lets go of each tone and knock once it has rung, and of the device’s audio once idle', async () => {
  const playSound = await load();
  playSound('bounce', true);
  await settle();
  const context = contexts[0]!;
  for (const source of [...context.oscillators, ...context.sources]) source.onended?.();
  for (const node of [
    ...context.oscillators,
    ...context.sources,
    ...context.gains,
    ...context.filters,
  ])
    expect(node.disconnect).toHaveBeenCalled();
  expect(context.suspend).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(3000);
  expect(context.suspend).toHaveBeenCalled();
  // And takes it back at the next tap.
  playSound('logged', true);
  await settle();
  expect(context.resume).toHaveBeenCalledTimes(2);
  expect(context.oscillators).toHaveLength(9);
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
  expect(contexts[0]!.oscillators).toHaveLength(6);
});
