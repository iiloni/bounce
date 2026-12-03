import type { Priority, TrackerState, TrackerStatus } from '@bounce/shared';
import { curves, springs } from './motion';
import { type Emphasis, emphasisOf } from './pulse';

/**
 * The due-line meter's geometry, motion and words (docs/spec.md, The indicator), in one place for
 * every screen that shows it: Pulse, the catalog and tracker detail.
 */

/** Where the due line stands across the meter, the same on every card so it lines up. */
export const DUE_LINE = 0.4;
/** The lead side's fill, before due. */
export const LEAD_THICKNESS_PX = 6;
/** The severity side's fill, past due: twice the lead's, so phase never rests on color. */
export const SEVERITY_THICKNESS_PX = 12;
/** The rounded track that contains both fills: as thick as the severity fill, which fills it. */
export const TRACK_HEIGHT_PX = SEVERITY_THICKNESS_PX;
/** The meter's own height, which its markers and the due line's ends fit inside. */
export const METER_HEIGHT_PX = 18;
/** The due line, thick and dark so it reads across every fill and on an empty track. */
export const DUE_LINE_WIDTH_PX = 4;

/** What the meter draws: only the engine's `lead`, `severity` and `status`, never stored. */
export type MeterState = Pick<TrackerState, 'status' | 'lead' | 'severity'>;

/**
 * The marker on the due line: a miss's crossed circle, which tells it from overdue by shape. Due
 * today needs none, as the only state with neither fill.
 */
export type MeterMarker = 'crossedCircle' | null;

export function markerOf(status: TrackerStatus): MeterMarker {
  if (status === 'missed') return 'crossedCircle';
  return null;
}

/**
 * The severity fill's color. Severity times the priority weight picks it, as it ranks Needs
 * Bounce: the strongest is for the cards that read as severe, and low-consequence drift stays
 * calm. The meter never names it priority.
 */
export function severityTone(severity: number, priority: Priority): Emphasis {
  return emphasisOf({ priority }, { severity });
}

/**
 * The lead fill is full cobalt before due and faint while fresh. Both clear 3:1 on every card,
 * so faint is a lighter color rather than a lower opacity.
 */
export const leadStrength = (status: TrackerStatus) => (status === 'fresh' ? 0 : 1);

/** How the past-due fill reads aloud, by severity alone. */
function pastDue(severity: number) {
  if (severity < 1 / 3) return 'a little past the due line';
  if (severity < 2 / 3) return 'past the due line';
  return 'well past the due line';
}

/** The meter in words, for a screen reader: where the tracker stands against its due line. */
export function meterPhrase({ status, severity }: MeterState): string {
  switch (status) {
    case 'fresh':
      return 'Meter: well before the due line';
    case 'comingUp':
      return 'Meter: nearing the due line';
    case 'dueToday':
      return 'Meter: at the due line';
    case 'overdue':
      return `Meter: ${pastDue(severity)}`;
    case 'missed':
      return `Meter: occurrence missed, ${pastDue(severity)}`;
    case 'neverLogged':
      return 'Meter: nothing logged yet';
  }
}

/**
 * How a fill moves to a new length: a spring, so a change that comes mid-move carries on from
 * where it is, but with no bounce. A fill is a measure, and an overshoot would misstate it.
 */
const glide = { ...springs.smooth, bounce: 0 } as const;

/**
 * The reset after a completion that satisfies an occurrence: the severity retracts to the due
 * line, then the lead side fills back to full and settles to faint.
 */
export const resetMotion = {
  /** Pulled back to the due line. No bounce, which would carry it across. */
  retract: { ...springs.snappy, bounce: 0 },
  /** Back to full, landing softly. */
  refill: glide,
  /** From full cobalt to the faint fresh color, once it has landed. */
  settle: { duration: 0.35, ease: curves.fade.ease },
  /** Reduced motion's stand-in for all three. */
  crossfade: curves.fade,
} as const;

/** How the meter follows a change that is not a reset, such as Undo or the home's midnight. */
export const meterFollow = glide;

/**
 * How long a reset card holds its place before it moves to its new section, so the reset is
 * seen: until the refill has landed, or the crossfade has finished.
 */
export function resetHoldMs(reducedMotion: boolean) {
  if (reducedMotion) return resetMotion.crossfade.duration * 1000;
  return (resetMotion.retract.visualDuration + resetMotion.refill.visualDuration) * 1000;
}
