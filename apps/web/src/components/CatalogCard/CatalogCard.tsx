import {
  type CalendarDate,
  type Tag,
  type Tracker,
  type TrackerState,
  tagPath,
} from '@bounce/shared';
import { Check, Clock, Ellipsis, History, PanelRight, Trash2, Zap } from 'lucide-react';
import { motion } from 'motion/react';
import { type MouseEvent, memo, useMemo } from 'react';
import { DueLineMeter } from '@/components/DueLineMeter/DueLineMeter';
import { IconButton } from '@/components/IconButton/IconButton';
import { SelectCheck } from '@/components/SelectCheck/SelectCheck';
import { TrackerTags } from '@/components/TrackerTags/TrackerTags';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { OWN_PRESS, useLongPress } from '@/lib/longPress';
import { springs } from '@/lib/motion';
import { detailText, missedText, statusPhrase, statusText } from '@/lib/pulse';
import { SCHEDULE_TYPE_ICONS } from '@/lib/scheduleIcons';
import { durationText, ENERGY_NAMES } from '@/lib/trackerText';
import { cn } from '@/lib/utils';

const SCHEDULE_MARK_PHRASES = {
  relative: 'Repeats from each completion.',
  fixed_calendar: 'On calendar dates.',
  // The line itself starts with "No schedule".
  none: '',
} as const;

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
  onOpen: (trackerId: string) => void;
  onLogPast: (tracker: Tracker) => void;
  onDelete: (tracker: Tracker) => void;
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
 * Throw's cards are, with the tracker's name, tags, a bold plain status and the due-line meter,
 * its schedule and last date, its duration and energy, and one-tap Bounce. A tracker with no
 * schedule has no meter, and its status says how long ago it was done. A tap on the card opens
 * its detail.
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
  onOpen,
  onLogPast,
  onDelete,
  selecting = false,
  selected = false,
  onSelect,
}: CatalogCardProps) {
  const missed = missedText(state, today);
  const color = useMemo(
    () => (tracker.primaryTagId ? (tagPath(tags, tracker.primaryTagId)[0]?.color ?? null) : null),
    [tags, tracker.primaryTagId],
  );
  const ScheduleMark = SCHEDULE_TYPE_ICONS[tracker.scheduleType];
  // Never due, so there is no due line to stand against.
  const metered = tracker.scheduleType !== 'none';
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
    // React carries clicks out of portals, such as a tag's tooltip or the menu, up to the card.
    if (!event.currentTarget.contains(event.target)) return;
    if (event.target.closest('button, a, input, [role="menuitem"]')) return;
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
        'group/cell relative flex h-full min-w-0 cursor-pointer flex-col gap-3 rounded-2xl border p-4 text-card-foreground shadow-[0_1px_2px_oklch(0_0_0/0.06)] transition-shadow hover:shadow-md',
        color ? 'border-transparent bg-tint' : 'border-border/70 bg-card',
        open && 'ring-2 ring-brand ring-inset',
        onSelect && 'select-none [-webkit-touch-callout:none]',
      )}
    >
      <div className="flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h3 className="break-words font-semibold text-base leading-snug">
            <button
              type="button"
              onClick={activate}
              aria-pressed={selecting ? selected : undefined}
              className="-mx-1 cursor-pointer rounded-md px-1 text-left outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              {tracker.name}
            </button>
          </h3>
          <p className="font-bold text-sm leading-snug">
            <span aria-hidden>{statusText(state, today)}</span>
            <span className="sr-only">{statusPhrase(state, today)}</span>
          </p>
        </div>
        <CardMenu
          tracker={tracker}
          onLogPast={onLogPast}
          onOpen={onOpen}
          onDelete={onDelete}
          selecting={selecting}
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
      <div className="flex min-w-0 flex-col gap-1 text-foreground/65 text-sm">
        <p className="flex min-w-0 items-start gap-1.5">
          <ScheduleMark className="mt-[0.1875rem] size-3.5 shrink-0" aria-hidden />
          <span className="sr-only">{SCHEDULE_MARK_PHRASES[tracker.scheduleType]}</span>
          <span className="min-w-0 break-words">{detailText(tracker, state, today)}</span>
        </p>
        {missed && <p>{missed}</p>}
      </div>
      <TrackerTags
        tags={tags}
        primaryTagId={tracker.primaryTagId}
        secondaryTagIds={tagIds}
        card
        interactive={!selecting}
      />
      <div className="mt-auto flex items-end gap-2">
        {chips.length > 0 ? (
          <ul aria-label="Effort" className="flex min-w-0 flex-1 flex-wrap gap-1.5">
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
        ) : (
          <span className="flex-1" />
        )}
        <motion.button
          type="button"
          aria-label={`Bounce ${tracker.name}`}
          onClick={() => onBounce(tracker)}
          whileTap={{ scale: 0.92 }}
          transition={springs.snappy}
          {...{ [OWN_PRESS]: '' }}
          className={cn(
            'flex h-11 min-w-11 shrink-0 cursor-pointer select-none items-center justify-center gap-1.5 rounded-full bg-foreground/[0.07] px-4 font-semibold text-foreground text-sm outline-none transition-colors hover:bg-foreground/[0.11] focus-visible:ring-[3px] focus-visible:ring-ring/50',
            // Out of reach while selecting, so a tap meant to select never bounces it.
            selecting && 'invisible',
          )}
        >
          <Check className="size-4" strokeWidth={2.5} aria-hidden />
          <span aria-hidden>Bounce</span>
        </motion.button>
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

function CardMenu({
  tracker,
  onLogPast,
  onOpen,
  onDelete,
  selecting,
}: Pick<CatalogCardProps, 'tracker' | 'onLogPast' | 'onOpen' | 'onDelete' | 'selecting'>) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <IconButton
          {...{ [OWN_PRESS]: '' }}
          label={`More for ${tracker.name}`}
          className={cn(
            '-mt-1.5 -mr-1.5 size-11 shrink-0 text-muted-foreground',
            selecting && 'invisible',
          )}
        >
          <Ellipsis />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => onLogPast(tracker)}>
          <History />
          Log past date
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onOpen(tracker.id)}>
          <PanelRight />
          Details
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onSelect={() => onDelete(tracker)}>
          <Trash2 />
          Delete
        </DropdownMenuItem>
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
    a.onOpen === b.onOpen &&
    a.onLogPast === b.onLogPast &&
    a.onDelete === b.onDelete &&
    a.selecting === b.selecting &&
    a.selected === b.selected &&
    a.onSelect === b.onSelect
  );
}
