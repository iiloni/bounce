import type { CalendarDate, Color, Tracker, TrackerState } from '@bounce/shared';
import { History } from 'lucide-react';
import { type MouseEvent, memo } from 'react';
import { DueLineMeter } from '@/components/DueLineMeter/DueLineMeter';
import { IconButton } from '@/components/IconButton/IconButton';
import {
  BounceButton,
  CardStatusLine,
  CardTitle,
  EffortChips,
  UseButton,
} from '@/components/TrackerCard/TrackerCard';
import { haptics } from '@/lib/haptics';
import { OWN_PRESS, useLongPress } from '@/lib/longPress';
import type { PulseCard as Card, Emphasis, SectionName } from '@/lib/pulse';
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

/** Each section's spacing. Every section pads its sides alike, so the meter's due line stands at one x on every card. */
const spacing: Record<PulseSection, string> = {
  needsBounce: 'gap-3.5 pt-[1.125rem] pb-4',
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

/** The neutral fills would blur into a tint, so the quieter buttons are drawn in its ink, as the catalog card's is. */
const tintedButtons: Record<PulseSection, string> = {
  needsBounce: buttons.needsBounce,
  comingUp: 'bg-foreground/[0.07] text-foreground hover:bg-foreground/[0.11]',
  fresh:
    'border border-foreground/15 text-muted-foreground hover:bg-foreground/5 hover:text-foreground',
};

/**
 * A tracker on Pulse, laid out as its catalog card is (`TrackerCard`), so what is learned on one
 * carries to the other: its name across the card's whole width, one line of its bold plain status,
 * its dates, a miss and a pending reminder, wrapping as it must, the due-line meter at full width,
 * and a footer of its duration and energy with one-tap Bounce at the bottom right, where the
 * reading ends and a right thumb reaches. Pulse leaves out the catalog's tags: it is about what
 * needs attention, not where a tracker belongs. A tap on the card opens its tracker, whose view
 * has the rest. A long-press logs a past date, which a mouse or keyboard also finds as a button
 * beside Bounce, as in the view's dock, that shows on hover or focus. Touch screens have no such
 * button.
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
  const urgent = section === 'needsBounce' && emphasis === 'severe';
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
      <div className="flex min-w-0 flex-col gap-1">
        <CardTitle
          name={tracker.name}
          onActivate={onSelectTracker && (() => onSelectTracker(tracker.id))}
          className={cn(
            section === 'needsBounce' ? 'text-[1.0625rem]' : 'text-base',
            section === 'fresh' && 'font-medium',
          )}
        />
        <CardStatusLine
          tracker={tracker}
          state={state}
          today={today}
          reminder={reminder}
          className="text-muted-foreground"
          statusClassName={cn(
            'font-display font-semibold tracking-[-0.01em]',
            section === 'needsBounce' ? 'text-base' : 'text-[0.9375rem]',
            urgent
              ? 'text-attention'
              : section === 'fresh'
                ? 'text-muted-foreground'
                : 'text-foreground',
          )}
        />
      </div>
      <DueLineMeter
        status={state.status}
        lead={state.lead}
        severity={state.severity}
        priority={tracker.priority}
        resetting={resetting}
      />
      {/*
        Its effort, then its buttons as one item at the end of the row, so that when both do not
        fit, the buttons take a row of their own and Bounce stays at the bottom right.
      */}
      <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-2">
        <EffortChips tracker={tracker} />
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {onLogPast && (
            <IconButton
              label={`Log past date for ${tracker.name}`}
              {...{ [OWN_PRESS]: '' }}
              onClick={() => onLogPast(tracker)}
              className="size-11 shrink-0 text-muted-foreground opacity-0 transition-opacity focus-visible:opacity-100 group-focus-within/card:opacity-100 group-hover/card:opacity-100 pointer-coarse:hidden"
            >
              <History aria-hidden />
            </IconButton>
          )}
          {counts && <UseButton tracker={tracker} onUse={onUse} />}
          <BounceButton
            tracker={tracker}
            onBounce={onBounce}
            className={cn('min-w-[7.25rem] px-4', (color ? tintedButtons : buttons)[section])}
          />
        </div>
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
