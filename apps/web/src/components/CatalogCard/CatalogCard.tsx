import {
  type CalendarDate,
  type Tag,
  type Tracker,
  type TrackerState,
  tagPath,
} from '@bounce/shared';
import { motion } from 'motion/react';
import { type MouseEvent, memo, useMemo } from 'react';
import { DueLineMeter } from '@/components/DueLineMeter/DueLineMeter';
import { SelectCheck } from '@/components/SelectCheck/SelectCheck';
import {
  BounceButton,
  CardStatusLine,
  CardTitle,
  EffortChips,
  UseButton,
} from '@/components/TrackerCard/TrackerCard';
import { TrackerTags } from '@/components/TrackerTags/TrackerTags';
import { useLongPress } from '@/lib/longPress';
import { cn } from '@/lib/utils';

export interface CatalogCardProps {
  tracker: Tracker;
  state: TrackerState;
  /** Its secondary tags. */
  tagIds: readonly string[];
  /** Every tag, which its badges read their roots and paths from. */
  tags: readonly Tag[];
  today: CalendarDate;
  /** While its meter plays the reset after a completion that satisfied an occurrence. */
  resetting?: boolean;
  /** While its detail is open beside the catalog. */
  open?: boolean;
  onBounce: (tracker: Tracker) => void;
  /** +1 on a usage tracker, beside its Bounce. */
  onUse?: (tracker: Tracker) => void;
  onOpen: (trackerId: string) => void;
  /** While any tracker is selected: a tap on a card then selects it rather than opening it. */
  selecting?: boolean;
  selected?: boolean;
  /**
   * Selects the tracker or lets it go, or with `range` selects every tracker from the last one
   * chosen. Without it the card cannot be selected.
   */
  onSelect?: (trackerId: string, range: boolean) => void;
}

/**
 * A tracker in the Trackers catalog: Catch's warm card, in the color of its primary tag's root as
 * Throw's cards are. Its name, then one line of its bold plain status, schedule and dates, the
 * due-line meter, and one row of its tags and effort with one-tap Bounce, in the parts Pulse's
 * cards share (`TrackerCard`). A tracker with no
 * schedule has no meter, and its status says how long ago it was done. A tap on the card opens
 * its detail, where the rest of what can be done with it is.
 */
export const CatalogCard = memo(function CatalogCard({
  tracker,
  state,
  tagIds,
  tags,
  today,
  resetting = false,
  open = false,
  onBounce,
  onUse,
  onOpen,
  selecting = false,
  selected = false,
  onSelect,
}: CatalogCardProps) {
  const color = useMemo(
    () => (tracker.primaryTagId ? (tagPath(tags, tracker.primaryTagId)[0]?.color ?? null) : null),
    [tags, tracker.primaryTagId],
  );
  // Never due, so there is no due line to stand against.
  const metered = tracker.scheduleType !== 'none';
  const counts = tracker.scheduleType === 'usage' && onUse;

  // A long-press, or a right click, selects it, as a phone's gallery does.
  const press = useLongPress(() => onSelect?.(tracker.id, false));

  /**
   * Opens it, or while selecting, or with Ctrl or Cmd, selects it; with Shift, selects the range
   * up to it. Returns false when it did neither.
   */
  function activate(event: MouseEvent<HTMLElement>) {
    if (onSelect && event.shiftKey) {
      window.getSelection()?.removeAllRanges();
      onSelect(tracker.id, true);
    } else if (onSelect && (selecting || event.metaKey || event.ctrlKey)) {
      onSelect(tracker.id, false);
    } else {
      if (window.getSelection()?.type === 'Range') return;
      onOpen(tracker.id);
    }
  }

  // The name is the card's button for the keyboard and screen readers; anywhere else on the card
  // that is not a control of its own opens it too, as a pointer expects.
  function openFromCard(event: MouseEvent<HTMLElement>) {
    if (!(event.target instanceof Element)) return;
    // React carries clicks out of portals, such as a tag's tooltip, up to the card.
    if (!event.currentTarget.contains(event.target)) return;
    if (event.target.closest('button, a, input')) return;
    activate(event);
  }

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the name's button opens it from the keyboard.
    <article
      aria-label={tracker.name}
      data-status={state.status}
      data-color={color ?? undefined}
      data-selected={selected || undefined}
      onClick={openFromCard}
      // Shift extends the selection; it does not select the cards' text.
      onMouseDown={(event) => {
        if (onSelect && event.shiftKey) event.preventDefault();
      }}
      {...(onSelect ? press : {})}
      className={cn(
        'group/cell relative flex min-w-0 cursor-pointer flex-col gap-3 rounded-2xl border p-4 text-card-foreground shadow-[0_1px_2px_oklch(0_0_0/0.06)] transition-shadow hover:shadow-md',
        color ? 'border-transparent bg-tint' : 'border-border/70 bg-card',
        open && 'ring-2 ring-brand ring-inset',
        onSelect && 'select-none [-webkit-touch-callout:none]',
      )}
    >
      <div className="flex min-w-0 flex-col gap-1">
        <CardTitle
          name={tracker.name}
          onActivate={activate}
          pressed={selecting ? selected : undefined}
          className="text-base"
        />
        <CardStatusLine
          tracker={tracker}
          state={state}
          today={today}
          className="text-foreground/65"
          statusClassName="text-foreground"
        />
      </div>
      {metered && (
        <DueLineMeter
          status={state.status}
          lead={state.lead}
          severity={state.severity}
          priority={tracker.priority}
          resetting={resetting}
        />
      )}
      {/*
        Two flex items that wrap as wholes: its tags, then its effort with Bounce. When the tags
        would not fit beside the rest, they take a full-width row of their own above it, and only
        wrap within that row when it is too narrow for them too.
      */}
      <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-2">
        <TrackerTags
          tags={tags}
          primaryTagId={tracker.primaryTagId}
          secondaryTagIds={tagIds}
          card
          interactive={!selecting}
          className="max-w-full"
        />
        <div className="flex min-w-0 grow items-center gap-2">
          <EffortChips tracker={tracker} />
          {counts && (
            <UseButton
              tracker={tracker}
              onUse={onUse}
              className={cn('ml-auto', selecting && 'invisible')}
            />
          )}
          <BounceButton
            tracker={tracker}
            onBounce={onBounce}
            className={cn(
              !counts && 'ml-auto',
              'bg-foreground/[0.07] text-foreground hover:bg-foreground/[0.11]',
              // Out of reach while selecting, so a tap meant to select never bounces it.
              selecting && 'invisible',
            )}
          />
        </div>
      </div>
      {/* Catch's and Throw's mark of a selected card: a border in the text's color, and a check. */}
      <motion.span
        aria-hidden
        className="-inset-px pointer-events-none absolute rounded-2xl border-2 border-foreground"
        initial={false}
        animate={{ opacity: selected ? 1 : 0 }}
        transition={{ duration: 0.15 }}
      />
      {onSelect && (
        <SelectCheck
          name={tracker.name}
          selected={selecting ? selected : undefined}
          onSelect={(range) => onSelect(tracker.id, range)}
        />
      )}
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

/** The catalog works its states out afresh on every change; a card redraws only when its own did. */
function sameCard(a: CatalogCardProps, b: CatalogCardProps) {
  return (
    a.tracker === b.tracker &&
    sameState(a.state, b.state) &&
    a.tagIds === b.tagIds &&
    a.tags === b.tags &&
    a.today === b.today &&
    a.resetting === b.resetting &&
    a.open === b.open &&
    a.onBounce === b.onBounce &&
    a.onUse === b.onUse &&
    a.onOpen === b.onOpen &&
    a.selecting === b.selecting &&
    a.selected === b.selected &&
    a.onSelect === b.onSelect
  );
}
