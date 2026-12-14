import type { CalendarDate, Color, Tracker, TrackerState } from '@bounce/shared';
import { Bell, CalendarX2, Check, History } from 'lucide-react';
import { motion } from 'motion/react';
import { type MouseEvent, memo } from 'react';
import { DueLineMeter } from '@/components/DueLineMeter/DueLineMeter';
import { IconButton } from '@/components/IconButton/IconButton';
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
import { SCHEDULE_MARK_PHRASES, SCHEDULE_TYPE_ICONS } from '@/lib/scheduleIcons';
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
  /** +1 on a usage tracker, beside its Bounce. Without it there is none. */
  onUse?: (tracker: Tracker) => void;
  /** While its meter plays the reset after a completion that satisfied an occurrence. */
  resetting?: boolean;
  /** Opens the tracker's detail. Without it the name is plain text. */
  onSelectTracker?: (trackerId: string) => void;
  /** Log past date, from a long-press on the card or its button. Without it there is neither. */
  onLogPast?: (tracker: Tracker) => void;
  /** While its tracker is open in the pane beside the page. */
  open?: boolean;
  /** Its primary tag's root color, which the card wears. Null keeps the neutral card. */
  color?: Color | null;
}

/** Each section's spacing. Every section pads its sides alike, so the meter's due line stands at one x down the column. */
const spacing: Record<PulseSection, string> = {
  needsBounce: 'gap-3.5 py-[1.125rem]',
  comingUp: 'gap-3 py-4',
  fresh: 'gap-3 py-4',
};

const lifted = 'shadow-[0_1px_2px_color-mix(in_oklab,var(--glass-shadow)_60%,transparent)]';

/**
 * The tracker view's section cards (`VIEW_CARD`), which a card on Pulse opens into: a hairline
 * edge and a soft glass shadow, fuller and lifted in Needs Bounce, lighter in Coming Up and bare
 * in Fresh.
 */
const surfaces: Record<PulseSection, string> = {
  needsBounce: cn('border-foreground/[0.06] bg-card', lifted),
  comingUp: 'border-foreground/[0.06] bg-card/70',
  fresh: 'border-foreground/[0.08] bg-transparent',
};

/**
 * A card with a colored primary tag wears its tint, as its catalog card and its view do, by the
 * same steps: all of it in Needs Bounce, lifted, so the view grows out of it in one color; less
 * of it in Coming Up; and a wash in Fresh, edged in the color.
 */
const tinted: Record<PulseSection, string> = {
  needsBounce: cn('border-transparent bg-tint', lifted),
  comingUp: 'border-transparent bg-tint/70',
  fresh: 'border-tint bg-tint/40',
};

/** A card that opens its tracker answers a pointer over it. */
const hovers: Record<PulseSection, string> = {
  needsBounce: 'hover:shadow-[0_6px_20px_-8px_var(--glass-shadow)]',
  comingUp: 'hover:bg-card hover:shadow-[0_6px_20px_-10px_var(--glass-shadow)]',
  fresh: 'hover:bg-card/60',
};

const tintedHovers: Record<PulseSection, string> = {
  needsBounce: hovers.needsBounce,
  comingUp: 'hover:bg-tint hover:shadow-[0_6px_20px_-10px_var(--glass-shadow)]',
  fresh: 'hover:bg-tint/70',
};

const emphases: Record<Emphasis, string> = {
  calm: '',
  raised: 'border-attention/35',
  severe: 'border-attention/60 bg-[color-mix(in_oklch,var(--attention)_7%,var(--card))]',
};

/**
 * On a tint the edge carries severity alone: the color stays the tag's, and a severe card's edge
 * is doubled rather than its fill muddied.
 */
const tintedEmphases: Record<Emphasis, string> = {
  calm: '',
  raised: 'border-attention/50',
  severe: 'border-attention/80 ring-1 ring-attention/50 ring-inset',
};

const buttons: Record<PulseSection, string> = {
  needsBounce: 'bg-primary text-primary-foreground shadow-sm hover:bg-primary/90',
  comingUp: 'bg-secondary text-secondary-foreground hover:bg-secondary/80',
  fresh: 'border border-border text-muted-foreground hover:bg-foreground/5 hover:text-foreground',
};

/** +1 is the quieter of a usage tracker's two buttons: Bounce stays the one that reads as due. */
const useButton = 'border border-border text-foreground hover:bg-foreground/5';
const tintedUseButton = 'border border-foreground/15 text-foreground hover:bg-foreground/5';

/** The neutral fills would blur into a tint, so the quieter buttons are drawn in its ink, as the catalog card's is. */
const tintedButtons: Record<PulseSection, string> = {
  needsBounce: buttons.needsBounce,
  comingUp: 'bg-foreground/[0.07] text-foreground hover:bg-foreground/[0.11]',
  fresh:
    'border border-foreground/15 text-muted-foreground hover:bg-foreground/5 hover:text-foreground',
};

/**
 * A tracker on Pulse: a calm card that leads with its name and a bold plain status beside one-tap
 * Bounce, shows the due-line meter at full width, and keeps its dates, a miss and a pending
 * reminder on one quiet line below it that wraps as it must. A tap on the card opens its tracker,
 * whose view has the rest. A long-press logs a past date, which a mouse or keyboard also finds as
 * a button, as in the view's dock, that shows on hover or focus. Touch screens have no such
 * button, so the text keeps the card's width.
 */
export const PulseCard = memo(function PulseCard({
  card: { tracker, state, emphasis },
  section,
  today,
  reminder = null,
  onBounce,
  onUse,
  resetting = false,
  onSelectTracker,
  onLogPast,
  open = false,
  color = null,
}: Props) {
  const longPress = useLongPress(() => {
    if (!onLogPast) return;
    haptics.longPress();
    onLogPast(tracker);
  });
  const missed = missedText(state, today);
  const urgent = section === 'needsBounce' && emphasis === 'severe';
  const ScheduleMark = SCHEDULE_TYPE_ICONS[tracker.scheduleType];
  const counts = tracker.scheduleType === 'usage' && onUse;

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
      data-open={open || undefined}
      data-color={color ?? undefined}
      {...(onLogPast && longPress)}
      onClick={openFromCard}
      className={cn(
        'group/card flex flex-col rounded-3xl border px-5 text-card-foreground transition-[background-color,border-color,box-shadow]',
        onLogPast && 'select-none [-webkit-touch-callout:none]',
        onSelectTracker && ['cursor-pointer', (color ? tintedHovers : hovers)[section]],
        spacing[section],
        color ? ['tint-ink', tinted[section]] : surfaces[section],
        section === 'needsBounce' && (color ? tintedEmphases : emphases)[emphasis],
        open && 'ring-2 ring-brand ring-inset',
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
              'font-display font-semibold leading-snug tracking-[-0.01em]',
              section === 'needsBounce' ? 'text-base' : 'text-[0.9375rem]',
              urgent && 'text-attention',
              section === 'fresh' && 'text-muted-foreground',
            )}
          >
            <span aria-hidden>{statusText(state, today)}</span>
            <span className="sr-only">{statusPhrase(state, today)}</span>
          </p>
        </div>
        {counts && (
          <motion.button
            type="button"
            {...{ [OWN_PRESS]: '' }}
            aria-label={`Log a use of ${tracker.name}`}
            onClick={() => onUse(tracker)}
            whileTap={{ scale: 0.92 }}
            transition={springs.snappy}
            className={cn(
              'flex h-12 min-w-12 shrink-0 cursor-pointer select-none items-center justify-center rounded-full px-3 font-semibold text-sm tabular-nums outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50',
              color ? tintedUseButton : useButton,
            )}
          >
            <span aria-hidden>+1</span>
          </motion.button>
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
            (color ? tintedButtons : buttons)[section],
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
            <span className="sr-only">{SCHEDULE_MARK_PHRASES[tracker.scheduleType]}</span>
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
          <IconButton
            label={`Log past date for ${tracker.name}`}
            {...{ [OWN_PRESS]: '' }}
            onClick={() => onLogPast(tracker)}
            className="-my-3 -mr-3 size-11 shrink-0 text-muted-foreground opacity-0 transition-opacity focus-visible:opacity-100 group-focus-within/card:opacity-100 group-hover/card:opacity-100 pointer-coarse:hidden"
          >
            <History aria-hidden />
          </IconButton>
        )}
      </div>
    </article>
  );
}, sameCard);

const sameState = (a: TrackerState, b: TrackerState) =>
  (Object.keys(a) as (keyof TrackerState)[]).every((key) => {
    if (key === 'window') {
      return (
        a.window?.opensOn === b.window?.opensOn &&
        a.window?.closesOn === b.window?.closesOn &&
        a.window?.nextOpensOn === b.window?.nextOpensOn
      );
    }
    if (key === 'usage') {
      return (
        a.usage?.uses === b.usage?.uses &&
        a.usage?.every === b.usage?.every &&
        a.usage?.lastUsedOn === b.usage?.lastUsedOn
      );
    }
    return a[key] === b[key];
  });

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
    a.onUse === b.onUse &&
    a.resetting === b.resetting &&
    a.onSelectTracker === b.onSelectTracker &&
    a.onLogPast === b.onLogPast &&
    a.open === b.open &&
    a.color === b.color
  );
}
