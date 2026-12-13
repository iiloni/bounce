import { haptics } from './haptics';
import { type Cue, playSound } from './sound';
import { soundOn } from './userSettings';

/**
 * The haptic and the sound of something the user did on this device: a Bounce, a tap that
 * satisfies nothing, or an Undo. Only taps call it: a completion that syncs in, from another
 * device or on load, is never felt or heard.
 */
export function feel(cue: Cue) {
  haptics[cue]();
  playSound(cue, soundOn());
}
