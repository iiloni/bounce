import { Capacitor, registerPlugin } from '@capacitor/core';

/** What the user just did, each with its own sound. They match the haptics of the same names. */
export type Cue = 'bounce' | 'logged' | 'undo';

/** A pitch's path as it rings: seconds after the strike, and the multiple of its pitch by then. */
type Sweep = readonly (readonly [number, number])[];

/** A tone that sweeps in pitch, or a knock of band-passed noise: a mallet on wood. */
type Voice =
  | { kind: 'tone'; at: number; pitch: number; gain: number; decay: number; sweep: Sweep }
  | { kind: 'knock'; at: number; gain: number; decay: number };

interface Sound {
  /** Brightness above this is taken off. */
  cutoff: number;
  voices: Voice[];
}

/** Seconds from a cue's first strike to its second, which its haptic follows (`lib/haptics.ts`). */
export const SECOND_STRIKE_S = { bounce: 0.13, undo: 0.09 } as const;

const C4 = 262;
const G4 = 392;

/** A tone's harmonics: each one's multiple of the pitch, and its share of the peak and the decay. */
const PARTIALS = [
  [1, 1, 1],
  [2, 0.1, 0.4],
  [3, 0.03, 0.2],
] as const;

// Dips as it lands, then springs up an octave: the rebound.
const REBOUND: Sweep = [
  [0, 1],
  [0.05, 0.82],
  [0.15, 2],
];
// Falls an octave: a rebound taken back.
const FALL: Sweep = [
  [0, 1],
  [0.13, 0.5],
];

/** Where the knock's noise rings: a woody band, rather than a bright tick. */
const KNOCK_HZ = 1800;
const KNOCK_Q = 1.5;

const rebound = (at: number, pitch: number, gain: number): Voice => ({
  kind: 'tone',
  at,
  pitch,
  gain,
  decay: 0.32,
  sweep: REBOUND,
});
const fall = (at: number, pitch: number, gain: number): Voice => ({
  kind: 'tone',
  at,
  pitch: pitch * 2,
  gain,
  decay: 0.22,
  sweep: FALL,
});
const knock = (at: number, gain: number): Voice => ({ kind: 'knock', at, gain, decay: 0.018 });

/** Peak gains stay under a tenth of full scale. */
const CUES: Record<Cue, Sound> = {
  // Two rebounds rising a fifth, C4 to C5 then G4 to G5, each struck with a knock: a small win.
  bounce: {
    cutoff: 8000,
    voices: [
      rebound(0, C4, 0.09),
      knock(0, 0.09),
      rebound(SECOND_STRIKE_S.bounce, G4, 0.08),
      knock(SECOND_STRIKE_S.bounce, 0.09),
    ],
  },
  // The first rebound alone: logged, though nothing was due yet.
  logged: { cutoff: 8000, voices: [rebound(0, C4, 0.09), knock(0, 0.09)] },
  // Both falling back, muted, with a softer knock.
  undo: {
    cutoff: 2500,
    voices: [fall(0, G4, 0.05), knock(0, 0.04), fall(SECOND_STRIKE_S.undo, C4, 0.06)],
  },
};

/** A sound that could not start this soon after its tap would land on something else. */
const LATE_MS = 250;
/** The device's audio output is let go this long after the last sound. */
const IDLE_MS = 3000;

// A local plugin in the Android project (RingerModePlugin.java). The WebView plays at media
// volume, which a phone's silent and vibrate modes leave on.
const RingerMode = registerPlugin<{ get(): Promise<{ silent: boolean }> }>('RingerMode');

const native = Capacitor.isNativePlatform();

let context: AudioContext | null = null;
let noise: { of: AudioContext; buffer: AudioBuffer } | null = null;
let idle: ReturnType<typeof setTimeout> | undefined;

function audio(): AudioContext | null {
  if (context && context.state !== 'closed') return context;
  const Context =
    globalThis.AudioContext ??
    (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Context) return null;
  // Safari mixes an ambient session with other audio and keeps it quiet in silent mode.
  const session = (navigator as { audioSession?: { type: string } }).audioSession;
  if (session) session.type = 'ambient';
  context = new Context({ latencyHint: 'interactive' });
  return context;
}

/** Whether the phone is on silent or vibrate, where the platform says. */
async function silenced() {
  if (!native) return false;
  return RingerMode.get().then(
    ({ silent }) => silent,
    () => false,
  );
}

/** A short buffer of white noise, made once for each audio context. */
function noiseOf(audio: AudioContext) {
  if (noise?.of !== audio) {
    const buffer = audio.createBuffer(1, Math.ceil(audio.sampleRate * 0.05), audio.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i += 1) samples[i] = Math.random() * 2 - 1;
    noise = { of: audio, buffer };
  }
  return noise.buffer;
}

function strike(audio: AudioContext, { cutoff, voices }: Sound) {
  const start = audio.currentTime + 0.005;
  const filter = audio.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = cutoff;
  filter.connect(audio.destination);
  let ringing = 0;
  function ring(source: AudioScheduledSourceNode, nodes: AudioNode[], at: number, end: number) {
    ringing += 1;
    source.onended = () => {
      for (const node of [source, ...nodes]) node.disconnect();
      ringing -= 1;
      if (ringing === 0) filter.disconnect();
    };
    source.start(at);
    source.stop(end + 0.02);
  }
  for (const voice of voices) {
    const at = start + voice.at;
    const end = at + voice.decay;
    if (voice.kind === 'knock') {
      const source = audio.createBufferSource();
      source.buffer = noiseOf(audio);
      const band = audio.createBiquadFilter();
      band.type = 'bandpass';
      band.frequency.value = KNOCK_HZ;
      band.Q.value = KNOCK_Q;
      const envelope = audio.createGain();
      envelope.gain.setValueAtTime(voice.gain, at);
      envelope.gain.exponentialRampToValueAtTime(0.0001, end);
      source.connect(band).connect(envelope).connect(filter);
      ring(source, [band, envelope], at, end);
      continue;
    }
    for (const [ratio, share, decayShare] of PARTIALS) {
      const pitch = voice.pitch * ratio;
      const fades = at + voice.decay * decayShare;
      const oscillator = audio.createOscillator();
      oscillator.type = 'sine';
      const [[, from = 1] = [], ...path] = voice.sweep;
      oscillator.frequency.setValueAtTime(pitch * from, at);
      for (const [after, multiple] of path)
        oscillator.frequency.exponentialRampToValueAtTime(pitch * multiple, at + after);
      const envelope = audio.createGain();
      // A few milliseconds of attack, so the tone has no click of its own: the knock is the strike.
      envelope.gain.setValueAtTime(0.0001, at);
      envelope.gain.linearRampToValueAtTime(voice.gain * share, at + 0.003);
      envelope.gain.exponentialRampToValueAtTime(0.0001, fades);
      oscillator.connect(envelope).connect(filter);
      ring(oscillator, [envelope], at, fades);
    }
  }
}

function letGoSoon(audio: AudioContext) {
  clearTimeout(idle);
  idle = setTimeout(() => {
    if (audio.state === 'running') void audio.suspend().catch(() => {});
  }, IDLE_MS);
}

/**
 * Plays a cue's short, synthesized sound, unless `enabled` is false: the user's Sound setting.
 * Call it only from the tap that did the thing, never for a change that synced in. The first
 * call makes the audio context, inside that tap, as browsers require. Nothing here throws or
 * waits: a browser without audio, or one that refuses it, is simply quiet.
 */
export function playSound(cue: Cue, enabled: boolean) {
  if (!enabled) return;
  try {
    const target = audio();
    if (!target) return;
    const tapped = performance.now();
    clearTimeout(idle);
    const ready = target.state === 'running' ? Promise.resolve() : target.resume();
    void Promise.all([ready, silenced()])
      .then(([, silent]) => {
        if (silent || performance.now() - tapped > LATE_MS) return;
        strike(target, CUES[cue]);
      })
      .catch(() => {})
      .finally(() => letGoSoon(target));
  } catch {
    // Feedback is polish: audio that fails must not stop what the tap did.
  }
}
