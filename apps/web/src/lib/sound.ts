import { Capacitor, registerPlugin } from '@capacitor/core';

/** What the user just did, each with its own sound. They match the haptics of the same names. */
export type Cue = 'bounce' | 'logged' | 'undo';

/** One struck note: a mallet on a marimba's bar. */
interface Note {
  /** Seconds after the cue starts. */
  at: number;
  /** Hz once it settles. It is struck a touch flat and springs up to it, as a bounce. */
  pitch: number;
  /** Seconds until it has died away. */
  decay: number;
  /** Peak gain: quiet, under a tenth of full scale. */
  gain: number;
  /** The bar also rings two octaves up, briefly: its share of the peak, or 0 for none. */
  overtone: number;
}

const G5 = 784;
const C6 = 1047;

/** A cue is a few notes. G5 to C6 rises a fourth and lands on the tonic: a small win, resolved. */
const CUES: Record<Cue, Note[]> = {
  bounce: [
    { at: 0, pitch: G5, decay: 0.12, gain: 0.05, overtone: 0.2 },
    { at: 0.075, pitch: C6, decay: 0.4, gain: 0.07, overtone: 0.3 },
  ],
  // The win's first note alone: logged, though nothing was due yet.
  logged: [{ at: 0, pitch: G5, decay: 0.16, gain: 0.05, overtone: 0.15 }],
  // The win in reverse, quieter and without the bright overtone.
  undo: [
    { at: 0, pitch: C6, decay: 0.1, gain: 0.035, overtone: 0 },
    { at: 0.07, pitch: G5, decay: 0.2, gain: 0.04, overtone: 0 },
  ],
};

/** How far below its pitch a note is struck, and how long it takes to spring up. */
const FLICK = 0.96;
const FLICK_S = 0.02;
/** Brightness above this is taken off, so no cue rings harsh at any volume. */
const CUTOFF_HZ = 6000;
/** A sound that could not start this soon after its tap would land on something else. */
const LATE_MS = 250;
/** The device's audio output is let go this long after the last sound. */
const IDLE_MS = 3000;

// A local plugin in the Android project (RingerModePlugin.java). The WebView plays at media
// volume, which a phone's silent and vibrate modes leave on.
const RingerMode = registerPlugin<{ get(): Promise<{ silent: boolean }> }>('RingerMode');

const native = Capacitor.isNativePlatform();

let context: AudioContext | null = null;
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

function strike(audio: AudioContext, notes: Note[]) {
  const start = audio.currentTime + 0.005;
  const filter = audio.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = CUTOFF_HZ;
  filter.connect(audio.destination);
  const voices = notes.flatMap(({ at, pitch, decay, gain, overtone }) => [
    { at: start + at, pitch, peak: gain, decay },
    ...(overtone > 0
      ? [{ at: start + at, pitch: pitch * 4, peak: gain * overtone, decay: decay * 0.35 }]
      : []),
  ]);
  let ringing = voices.length;
  for (const { at, pitch, peak, decay } of voices) {
    const oscillator = audio.createOscillator();
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(pitch * FLICK, at);
    oscillator.frequency.exponentialRampToValueAtTime(pitch, at + FLICK_S);
    const envelope = audio.createGain();
    // A few milliseconds of attack, so the strike has no click.
    envelope.gain.setValueAtTime(0.0001, at);
    envelope.gain.linearRampToValueAtTime(peak, at + 0.004);
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + decay);
    oscillator.connect(envelope).connect(filter);
    oscillator.onended = () => {
      oscillator.disconnect();
      envelope.disconnect();
      ringing -= 1;
      if (ringing === 0) filter.disconnect();
    };
    oscillator.start(at);
    oscillator.stop(at + decay + 0.02);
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
