import type { CalendarDate, Tracker, TrackerState } from '@bounce/shared';
import { Bell, CalendarX2, Check, Clock, Zap } from 'lucide-react';
import { motion } from 'motion/react';
import type { MouseEvent } from 'react';
import { OWN_PRESS } from '@/lib/longPress';
import { springs } from '@/lib/motion';
import { detailText, missedText, statusPhrase, statusText } from '@/lib/pulse';
import { SCHEDULE_MARK_PHRASES, SCHEDULE_TYPE_ICONS } from '@/lib/scheduleIcons';
import { durationText, ENERGY_NAMES } from '@/lib/trackerText';
import { cn } from '@/lib/utils';

/*
 * The parts of a tracker's card that the Trackers catalog (`CatalogCard`) and Pulse (`PulseCard`)
 * share, so that one reads like the other and what is learned on one carries to the other: its
 * name, then one line of its bold status and dates, the due-line meter, and a footer ending in
 * Bounce, at the bottom right where the reading ends and a right thumb reaches most easily.
 */

/** The tracker's name, which is the card's button for the keyboard and screen readers. */
export function CardTitle({
  name,
  onActivate,
  pressed,
  className,
}: {
  name: string;
  /** Opens or selects it. Without it the name is plain text. */
  onActivate?: (event: MouseEvent<HTMLButtonElement>) => void;
  /** Whether it is selected, while the catalog is selecting. */
  pressed?: boolean;
  className?: string;
}) {
  return (
    <h3 className={cn('break-words font-semibold leading-snug', className)}>
      {onActivate ? (
        <button
          type="button"
          onClick={onActivate}
          aria-pressed={pressed}
          className="-mx-1 cursor-pointer rounded-md px-1 text-left outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          {name}
        </button>
      ) : (
        name
      )}
    </h3>
  );
}

/**
 * One line, wrapping where it must: the bold status, then its schedule and dates, a miss, and a
 * pending one-off reminder.
 */
export function CardStatusLine({
  tracker,
  state,
  today,
  reminder = null,
  className,
  statusClassName,
}: {
  tracker: Tracker;
  state: TrackerState;
  today: CalendarDate;
  /** "Reminder Tue 5:00 PM", while a one-off reminder is pending. */
  reminder?: string | null;
  className?: string;
  statusClassName?: string;
}) {
  const missed = missedText(state, today);
  const ScheduleMark = SCHEDULE_TYPE_ICONS[tracker.scheduleType];
  return (
    <p
      className={cn(
        'flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-0.5 text-sm leading-snug',
        className,
      )}
    >
      <span className={cn('font-bold', statusClassName)}>
        <span aria-hidden>{statusText(state, today)}</span>
        <span className="sr-only">{statusPhrase(state, today)}</span>
      </span>
      <span className="inline-flex min-w-0 items-baseline gap-1.5">
        <ScheduleMark className="size-3.5 shrink-0 self-center" aria-hidden />
        <span className="sr-only">{SCHEDULE_MARK_PHRASES[tracker.scheduleType]}</span>
        <span className="min-w-0 break-words">{detailText(tracker, state, today)}</span>
      </span>
      {missed && (
        <span className="inline-flex min-w-0 items-baseline gap-1.5">
          <CalendarX2 className="size-3.5 shrink-0 self-center" aria-hidden />
          <span className="min-w-0 break-words">{missed}</span>
        </span>
      )}
      {reminder && (
        <span className="inline-flex min-w-0 items-baseline gap-1.5">
          <Bell className="size-3.5 shrink-0 self-center" aria-hidden />
          <span className="min-w-0 break-words">{reminder}</span>
        </span>
      )}
    </p>
  );
}

/** How long the tracker takes and the energy it needs, as small chips, or nothing without either. */
export function EffortChips({ tracker, className }: { tracker: Tracker; className?: string }) {
  const chips = [
    tracker.durationMinutes !== null && {
      key: 'duration',
      icon: Clock,
      text: durationText(tracker.durationMinutes),
      name: `Takes ${durationText(tracker.durationMinutes)}`,
    },
    tracker.energy !== null && {
      key: 'energy',
      icon: Zap,
      text: ENERGY_NAMES[tracker.energy],
      name: `${ENERGY_NAMES[tracker.energy]} energy`,
    },
  ].filter((chip) => chip !== false);
  if (chips.length === 0) return null;
  return (
    <ul aria-label="Effort" className={cn('flex min-w-0 flex-wrap gap-1.5', className)}>
      {chips.map(({ key, icon: Icon, text, name }) => (
        <li
          key={key}
          className="flex items-center gap-1 rounded-md bg-foreground/[0.06] px-2 py-1 text-foreground/65 text-xs"
        >
          <Icon className="size-3 shrink-0" aria-hidden />
          <span aria-hidden>{text}</span>
          <span className="sr-only">{name}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * The shape of a card's buttons: at least 44 px square, with the app's own radius (`--radius`)
 * rather than a pill's, so they read as the app's other buttons do.
 */
const cardButton =
  'flex h-11 min-w-11 shrink-0 cursor-pointer select-none items-center justify-center rounded-lg font-semibold text-sm outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50';

/** One-tap Bounce. Its colors are the card's to give. */
export function BounceButton({
  tracker,
  onBounce,
  className,
}: {
  tracker: Tracker;
  onBounce: (tracker: Tracker) => void;
  className?: string;
}) {
  return (
    <motion.button
      type="button"
      {...{ [OWN_PRESS]: '' }}
      aria-label={`Bounce ${tracker.name}`}
      onClick={() => onBounce(tracker)}
      whileTap={{ scale: 0.92 }}
      transition={springs.snappy}
      className={cn(cardButton, 'gap-1.5 px-3.5', className)}
    >
      <Check className="size-4" strokeWidth={2.5} aria-hidden />
      <span aria-hidden>Bounce</span>
    </motion.button>
  );
}

/** +1 on a usage counter, the quieter of its two buttons: Bounce stays the one that reads as due. */
export function UseButton({
  tracker,
  onUse,
  className,
}: {
  tracker: Tracker;
  onUse: (tracker: Tracker) => void;
  className?: string;
}) {
  return (
    <motion.button
      type="button"
      {...{ [OWN_PRESS]: '' }}
      aria-label={`Log a use of ${tracker.name}`}
      onClick={() => onUse(tracker)}
      whileTap={{ scale: 0.92 }}
      transition={springs.snappy}
      className={cn(
        cardButton,
        'border border-foreground/15 px-3 text-foreground tabular-nums hover:bg-foreground/[0.05]',
        className,
      )}
    >
      <span aria-hidden>+1</span>
    </motion.button>
  );
}
