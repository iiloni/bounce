import type { CalendarDate, Tracker, TrackerState } from '@bounce/shared';
import { Bell, CalendarDays, Check, Ellipsis, History, PanelRight, Timer } from 'lucide-react';
import { motion } from 'motion/react';
import { memo } from 'react';
import { IconButton } from '@/components/IconButton/IconButton';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { haptics } from '@/lib/haptics';
import { OWN_PRESS, useLongPress } from '@/lib/longPress';
import { springs } from '@/lib/motion';
import {
  type PulseCard as Card,
  detailText,
  type Emphasis,
  missedText,
  statusPhrase,
  statusText,
} from '@/lib/pulse';
import { cn } from '@/lib/utils';

/** Which section a card is in, which sets how loudly it reads. */
export type PulseSection = 'needsBounce' | 'comingUp' | 'fresh';

/**
 * Where the due line stands across the meter slot, the same on every card so it lines up down
 * the column. The due-line meter itself replaces the slot's placeholder.
 */
export const DUE_LINE = 0.4;

interface Props {
  card: Card;
  section: PulseSection;
  today: CalendarDate;
  /** "Reminder Tue 5:00 PM", while a one-off reminder is pending. */
  reminder?: string | null;
  onBounce: (tracker: Tracker) => void;
  /** Opens the tracker's detail. Without it the name is plain text. */
  onSelectTracker?: (trackerId: string) => void;
  /** Log past date, from a long-press on the card or its menu. Without it there is neither. */
  onLogPast?: (tracker: Tracker) => void;
}

const surfaces: Record<PulseSection, string> = {
  needsBounce: 'gap-4 bg-card p-5 shadow-[0_1px_3px_oklch(0.3_0.02_70/0.06)]',
  comingUp: 'gap-3 border-border/70 bg-card/70 p-4',
  fresh: 'gap-3 border-border/60 bg-transparent p-4',
};

const emphases: Record<Emphasis, string> = {
  calm: '',
  raised: 'border-attention/35',
  severe: 'border-attention/60 bg-[color-mix(in_oklch,var(--attention)_7%,var(--card))]',
};

const buttons: Record<PulseSection, string> = {
  needsBounce: 'bg-primary text-primary-foreground shadow-sm hover:bg-primary/90',
  comingUp: 'bg-secondary text-secondary-foreground hover:bg-secondary/80',
  fresh: 'border border-border text-muted-foreground hover:bg-foreground/5 hover:text-foreground',
};

/**
 * A tracker on Pulse: a spacious card that leads with its name and a bold plain status, pairs
 * relative time with dates, holds the meter's slot at full width, and has one-tap Bounce.
 */
export const PulseCard = memo(function PulseCard({
  card: { tracker, state, emphasis },
  section,
  today,
  reminder = null,
  onBounce,
  onSelectTracker,
  onLogPast,
}: Props) {
  const longPress = useLongPress(() => {
    if (!onLogPast) return;
    haptics.longPress();
    onLogPast(tracker);
  });
  const missed = missedText(state, today);
  const urgent = section === 'needsBounce' && emphasis === 'severe';
  const calendar = tracker.scheduleType === 'fixed_calendar';
  const ScheduleMark = calendar ? CalendarDays : Timer;
  return (
    <article
      aria-label={tracker.name}
      data-section={section}
      data-emphasis={section === 'needsBounce' ? emphasis : undefined}
      {...(onLogPast && longPress)}
      className={cn(
        'flex flex-col rounded-[1.375rem] border transition-colors',
        onLogPast && 'select-none [-webkit-touch-callout:none]',
        surfaces[section],
        section === 'needsBounce' && emphases[emphasis],
      )}
    >
      <div className="flex items-start gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h3
            className={cn(
              'break-words font-semibold leading-snug',
              section === 'needsBounce' ? 'text-[1.0625rem]' : 'text-base',
              section === 'fresh' && 'font-medium',
            )}
          >
            {onSelectTracker ? (
              <button
                type="button"
                onClick={() => onSelectTracker(tracker.id)}
                className="-mx-1 cursor-pointer rounded-md px-1 text-left outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                {tracker.name}
              </button>
            ) : (
              tracker.name
            )}
          </h3>
          <p
            className={cn(
              'font-bold leading-snug',
              section === 'needsBounce' && 'text-[0.9375rem]',
              section !== 'needsBounce' && 'text-sm',
              urgent && 'text-attention',
              section === 'fresh' && 'text-muted-foreground',
            )}
          >
            <span aria-hidden>{statusText(state, today)}</span>
            <span className="sr-only">{statusPhrase(state, today)}</span>
          </p>
          <p className="flex min-w-0 items-start gap-1.5 text-muted-foreground text-sm">
            <ScheduleMark className="mt-[0.1875rem] size-3.5 shrink-0" aria-hidden />
            <span className="sr-only">
              {calendar ? 'On calendar dates.' : 'Repeats from each completion.'}
            </span>
            <span className="min-w-0 break-words">{detailText(tracker, state, today)}</span>
          </p>
          {missed && <p className="text-muted-foreground text-sm">{missed}</p>}
          {reminder && (
            <p className="flex items-center gap-1.5 text-muted-foreground text-xs">
              <Bell className="size-3 shrink-0" aria-hidden />
              {reminder}
            </p>
          )}
        </div>
        {onLogPast && (
          <CardMenu tracker={tracker} onLogPast={onLogPast} onSelectTracker={onSelectTracker} />
        )}
        <motion.button
          type="button"
          {...{ [OWN_PRESS]: '' }}
          aria-label={`Bounce ${tracker.name}`}
          onClick={() => onBounce(tracker)}
          whileTap={{ scale: 0.92 }}
          transition={springs.snappy}
          className={cn(
            'flex h-12 min-w-12 shrink-0 cursor-pointer select-none items-center justify-center gap-1.5 rounded-full px-4 font-semibold text-sm outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50',
            buttons[section],
          )}
        >
          <Check className="size-4" strokeWidth={2.5} aria-hidden />
          <span aria-hidden>Bounce</span>
        </motion.button>
      </div>
      <MeterSlot neverLogged={state.status === 'neverLogged'} />
    </article>
  );
}, sameCard);

/** A card's secondary actions, a tap away on touch as well as with a long-press. */
function CardMenu({
  tracker,
  onLogPast,
  onSelectTracker,
}: {
  tracker: Tracker;
  onLogPast: (tracker: Tracker) => void;
  onSelectTracker?: (trackerId: string) => void;
}) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <IconButton
          label={`More for ${tracker.name}`}
          {...{ [OWN_PRESS]: '' }}
          className="size-12 shrink-0 text-muted-foreground"
        >
          <Ellipsis />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => onLogPast(tracker)}>
          <History />
          Log past date
        </DropdownMenuItem>
        {onSelectTracker && (
          <DropdownMenuItem onSelect={() => onSelectTracker(tracker.id)}>
            <PanelRight />
            Details
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The due-line meter's place: a hairline track with the due line at `DUE_LINE`, or a dashed
 * track while nothing was logged. The meter fills it in; until then the slot keeps every card's
 * line at the same height and x.
 */
function MeterSlot({ neverLogged }: { neverLogged: boolean }) {
  return (
    <div aria-hidden data-meter-slot className="relative flex h-3 w-full items-center">
      {neverLogged ? (
        <span className="w-full border-current border-t border-dashed opacity-25" />
      ) : (
        <>
          <span className="h-px w-full bg-current opacity-20" />
          <span
            data-due-line
            className="absolute top-0 h-3 w-px bg-current opacity-40"
            style={{ left: `${DUE_LINE * 100}%` }}
          />
        </>
      )}
    </div>
  );
}

const sameState = (a: TrackerState, b: TrackerState) =>
  (Object.keys(a) as (keyof TrackerState)[]).every((key) =>
    key === 'window'
      ? a.window?.opensOn === b.window?.opensOn &&
        a.window?.closesOn === b.window?.closesOn &&
        a.window?.nextOpensOn === b.window?.nextOpensOn
      : a[key] === b[key],
  );

/** Pulse works its states out afresh on every change; a card redraws only when its own did. */
function sameCard(a: Props, b: Props) {
  return (
    a.card.tracker === b.card.tracker &&
    a.card.emphasis === b.card.emphasis &&
    sameState(a.card.state, b.card.state) &&
    a.section === b.section &&
    a.today === b.today &&
    a.reminder === b.reminder &&
    a.onBounce === b.onBounce &&
    a.onSelectTracker === b.onSelectTracker &&
    a.onLogPast === b.onLogPast
  );
}
