import { Capacitor, registerPlugin } from '@capacitor/core';

/** What the user just did, each with its own sound. They match the haptics of the same names. */
export type Cue = 'bounce' | 'logged' | 'undo';

/** A struck tone: a mallet on wood, whose pitch may slide a little as it rings. */
interface Strike {
  /** Hz at the strike, and where it slides to over `glide` seconds. */
  from: number;
  to: number;
  glide: number;
  /** Seconds until it has died away. */
  decay: number;
  /** Peak gain: quiet, under a tenth of full scale. */
  gain: number;
  /** A marimba's bar also rings two octaves up, briefly: its share of the peak, or 0 for none. */
  overtone: number;
}

const CUES: Record<Cue, Strike> = {
  // A soft knock that lifts as it rings: the tracker bouncing back.
  bounce: { from: 523, to: 659, glide: 0.05, decay: 0.24, gain: 0.07, overtone: 0.22 },
  // Plainer and shorter, for a tap that was logged and satisfies nothing.
  logged: { from: 440, to: 440, glide: 0, decay: 0.12, gain: 0.045, overtone: 0.12 },
  // The bounce in reverse and muted: a step down, without the bright overtone.
  undo: { from: 587, to: 440, glide: 0.08, decay: 0.16, gain: 0.045, overtone: 0 },
};

/** Anything brighter than this is taken off, so no cue sounds like an alert. */
const CUTOFF_HZ = 2400;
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

function strike(audio: AudioContext, { from, to, glide, decay, gain, overtone }: Strike) {
  const start = audio.currentTime + 0.005;
  const filter = audio.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = CUTOFF_HZ;
  filter.connect(audio.destination);
  const voices = [{ ratio: 1, peak: gain, decay }];
  if (overtone > 0) voices.push({ ratio: 4, peak: gain * overtone, decay: decay * 0.35 });
  let ringing = voices.length;
  for (const voice of voices) {
    const oscillator = audio.createOscillator();
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(from * voice.ratio, start);
    if (glide > 0)
      oscillator.frequency.exponentialRampToValueAtTime(to * voice.ratio, start + glide);
    const envelope = audio.createGain();
    // A few milliseconds of attack, so the strike has no click.
    envelope.gain.setValueAtTime(0.0001, start);
    envelope.gain.linearRampToValueAtTime(voice.peak, start + 0.004);
    envelope.gain.exponentialRampToValueAtTime(0.0001, start + voice.decay);
    oscillator.connect(envelope).connect(filter);
    oscillator.onended = () => {
      oscillator.disconnect();
      envelope.disconnect();
      ringing -= 1;
      if (ringing === 0) filter.disconnect();
    };
    oscillator.start(start);
    oscillator.stop(start + voice.decay + 0.02);
  }
}

function letGoSoon(audio: AudioContext) {
  clearTimeout(idle);
  idle = setTimeout(() => {
    if (audio.state === 'running') void audio.suspend().catch(() => {});
  }, IDLE_MS);
}

/**
 * Plays a cue's quiet, synthesized sound, unless `enabled` is false: the user's Sound setting.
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
