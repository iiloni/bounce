import type { CalendarDate, Tracker, TrackerState } from '@bounce/shared';
import {
  Bell,
  CalendarDays,
  CalendarX2,
  Check,
  Ellipsis,
  History,
  PanelRight,
  Timer,
} from 'lucide-react';
import { motion } from 'motion/react';
import { type MouseEvent, memo } from 'react';
import { DueLineMeter } from '@/components/DueLineMeter/DueLineMeter';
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
  type SectionName,
  statusPhrase,
  statusText,
} from '@/lib/pulse';
import { cn } from '@/lib/utils';

/** Which section a card is in, which sets how loudly it reads. */
export type PulseSection = SectionName;

interface Props {
  card: Card;
  section: PulseSection;
  today: CalendarDate;
  /** "Reminder Tue 5:00 PM", while a one-off reminder is pending. */
  reminder?: string | null;
  onBounce: (tracker: Tracker) => void;
  /** While its meter plays the reset after a completion that satisfied an occurrence. */
  resetting?: boolean;
  /** Opens the tracker's detail. Without it the name is plain text. */
  onSelectTracker?: (trackerId: string) => void;
  /** Log past date, from a long-press on the card or its menu. Without it there is neither. */
  onLogPast?: (tracker: Tracker) => void;
}

/** Every section pads its sides alike, so the meter's due line stands at one x down the column. */
const surfaces: Record<PulseSection, string> = {
  needsBounce: 'gap-3.5 bg-card py-[1.125rem] shadow-[0_1px_2px_oklch(0_0_0/0.06)]',
  comingUp: 'gap-3 border-border/70 bg-card/70 py-4',
  fresh: 'gap-3 border-border/60 bg-transparent py-4',
};

/** A card that opens its detail answers a pointer over it, as the catalog's cards do. */
const hovers: Record<PulseSection, string> = {
  needsBounce: 'hover:shadow-md',
  comingUp: 'hover:bg-card hover:shadow-sm',
  fresh: 'hover:bg-card/60',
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
 * A tracker on Pulse: a calm card that leads with its name and a bold plain status beside one-tap
 * Bounce, shows the due-line meter at full width, and keeps its dates, a miss and a pending
 * reminder on one quiet line below it that wraps as it must. A tap on the card opens its detail;
 * a long-press logs a past date, which a mouse or keyboard also finds in a menu that shows on
 * hover or focus. Touch screens have no menu, so the text keeps the card's width.
 */
export const PulseCard = memo(function PulseCard({
  card: { tracker, state, emphasis },
  section,
  today,
  reminder = null,
  onBounce,
  resetting = false,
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

  // The name is the card's button for the keyboard and screen readers; anywhere else on the card
  // that is not a control of its own opens it too, as a pointer expects. The click that ends a
  // long-press never gets here (`swallowNextClick`).
  function openFromCard(event: MouseEvent<HTMLElement>) {
    if (!onSelectTracker || !(event.target instanceof Element)) return;
    // React carries clicks out of portals, such as the menu, up to the card.
    if (!event.currentTarget.contains(event.target)) return;
    if (event.target.closest('button, a, input, [role="menuitem"]')) return;
    if (window.getSelection()?.type === 'Range') return;
    onSelectTracker(tracker.id);
  }

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the name's button opens it from the keyboard.
    <article
      aria-label={tracker.name}
      data-section={section}
      data-emphasis={section === 'needsBounce' ? emphasis : undefined}
      {...(onLogPast && longPress)}
      onClick={openFromCard}
      className={cn(
        'group/card flex flex-col rounded-2xl border px-5 text-card-foreground transition-[background-color,border-color,box-shadow]',
        onLogPast && 'select-none [-webkit-touch-callout:none]',
        onSelectTracker && ['cursor-pointer', hovers[section]],
        surfaces[section],
        section === 'needsBounce' && emphases[emphasis],
      )}
    >
      <div className="flex items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5 pt-0.5">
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
              section === 'needsBounce' ? 'text-[0.9375rem]' : 'text-sm',
              urgent && 'text-attention',
              section === 'fresh' && 'text-muted-foreground',
            )}
          >
            <span aria-hidden>{statusText(state, today)}</span>
            <span className="sr-only">{statusPhrase(state, today)}</span>
          </p>
        </div>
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
      <DueLineMeter
        status={state.status}
        lead={state.lead}
        severity={state.severity}
        priority={tracker.priority}
        resetting={resetting}
      />
      <div className="flex min-w-0 items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap gap-x-4 gap-y-1 text-[0.8125rem] text-muted-foreground leading-5">
          <p className="flex min-w-0 items-start gap-1.5">
            <ScheduleMark className="mt-[0.1875rem] size-3.5 shrink-0" aria-hidden />
            <span className="sr-only">
              {calendar ? 'On calendar dates.' : 'Repeats from each completion.'}
            </span>
            <span className="min-w-0 break-words">{detailText(tracker, state, today)}</span>
          </p>
          {missed && (
            <p className="flex min-w-0 items-start gap-1.5">
              <CalendarX2 className="mt-[0.1875rem] size-3.5 shrink-0" aria-hidden />
              <span className="min-w-0 break-words">{missed}</span>
            </p>
          )}
          {reminder && (
            <p className="flex min-w-0 items-start gap-1.5">
              <Bell className="mt-[0.1875rem] size-3.5 shrink-0" aria-hidden />
              <span className="min-w-0 break-words">{reminder}</span>
            </p>
          )}
        </div>
        {onLogPast && (
          <CardMenu tracker={tracker} onLogPast={onLogPast} onSelectTracker={onSelectTracker} />
        )}
      </div>
    </article>
  );
}, sameCard);

/**
 * A card's secondary actions for a mouse or keyboard: out of sight until the card is hovered or
 * focus enters it, and not on a touch screen, where a long-press and the detail have them.
 */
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
          className="-my-3 -mr-3 size-11 shrink-0 text-muted-foreground opacity-0 transition-opacity focus-visible:opacity-100 group-hover/card:opacity-100 group-focus-within/card:opacity-100 data-[state=open]:opacity-100 pointer-coarse:hidden"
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
    a.resetting === b.resetting &&
    a.onSelectTracker === b.onSelectTracker &&
    a.onLogPast === b.onLogPast
  );
}
