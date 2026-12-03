import { dateInZone, type Tracker } from '@bounce/shared';
import { toast } from 'sonner';
import { complete, homeZone, outcomeOf, removeCompletion } from './completions';
import { haptics } from './haptics';
import { shortDate } from './pulse';
import { type Cue, playSound } from './sound';
import { soundOn } from './userSettings';

/** Long enough to reach Undo after the card has gone. */
export const BOUNCE_TOAST_MS = 6000;

/** A second tap this soon is the same tap again, landing on a card on its way out. */
const REPEAT_TAP_MS = 1000;
const lastTaps = new Map<string, number>();

/**
 * The haptic and the sound of something the user did on this device. Only taps call it: a
 * completion that syncs in, from another device or on load, is never felt or heard.
 */
function feel(cue: Cue) {
  haptics[cue]();
  playSound(cue, soundOn());
}

/**
 * One-tap Bounce: logs the tracker as done now, at once and offline too, and offers Undo and a
 * note in a toast. A tap that satisfies nothing is logged the same way, and the toast says which
 * date is still due (ADR 0005). Both are felt and heard, each its own way, and so is Undo.
 * Sonner announces the toast politely, with Undo reachable.
 *
 * Returns the completion's id, or null when the tracker is gone or the tap repeats one just made.
 */
export function bounce(
  tracker: Pick<Tracker, 'id' | 'name'>,
  { onAddNote }: { onAddNote: (completionId: string) => void },
): string | null {
  const tapped = Date.now();
  if (tapped - (lastTaps.get(tracker.id) ?? Number.NEGATIVE_INFINITY) < REPEAT_TAP_MS) return null;
  lastTaps.set(tracker.id, tapped);
  const id = complete(tracker.id);
  if (id === null) return null;
  const outcome = outcomeOf(id);
  const stillDue = outcome?.kind === 'satisfiesNothing' ? outcome.nextDueOn : null;
  feel(stillDue === null ? 'bounce' : 'logged');
  const today = dateInZone(new Date(), homeZone());
  const title =
    stillDue === null
      ? `Bounced ${tracker.name}`
      : `Logged ${tracker.name}. ${shortDate(stillDue, today)} is still due.`;
  toast(title, {
    id: `bounce-${id}`,
    duration: BOUNCE_TOAST_MS,
    action: {
      label: 'Undo',
      onClick: () => {
        // Quiet when there was nothing left to undo, such as a completion another device removed.
        if (removeCompletion(id)) feel('undo');
      },
    },
    cancel: {
      label: 'Add note',
      onClick: (event) => {
        // Sonner hands focus back to where it was whenever focus leaves the toast. Let it do so
        // now, before the note's sheet takes focus, rather than from under the sheet.
        if (event.currentTarget instanceof HTMLElement) event.currentTarget.blur();
        onAddNote(id);
      },
    },
  });
  return id;
}
