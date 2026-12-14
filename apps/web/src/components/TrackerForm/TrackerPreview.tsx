import {
  type CalendarDate,
  type Color,
  newSchedule,
  type Tag,
  tagPath,
  trackerState,
} from '@bounce/shared';
import { Clock, Zap } from 'lucide-react';
import { DueLineMeter } from '@/components/DueLineMeter/DueLineMeter';
import { TrackerTags } from '@/components/TrackerTags/TrackerTags';
import { SCHEDULE_TYPE_ICONS } from '@/lib/scheduleIcons';
import { durationText, ENERGY_NAMES, statusText, timingText } from '@/lib/trackerText';
import { cn } from '@/lib/utils';
import { fieldsOf, scheduleOf, type TrackerDraft } from './trackerDraft';

/** The color of a draft's primary tag's root, which the form and its preview wear. */
export function draftColor(draft: TrackerDraft, tags: readonly Tag[]): Color | null {
  return draft.primaryTagId ? (tagPath(tags, draft.primaryTagId)[0]?.color ?? null) : null;
}

/**
 * The tracker being made, as its card in the catalog will show it: its name, status and meter,
 * schedule, tags and effort, in its primary tag's color. It follows the form as it is filled in,
 * so each choice shows what it does, such as when it will next be due. A tracker with no schedule
 * has no meter, as its card has none.
 */
export function TrackerPreview({
  draft,
  tags,
  today,
  className,
}: {
  draft: TrackerDraft;
  tags: readonly Tag[];
  today: CalendarDate;
  className?: string;
}) {
  const color = draftColor(draft, tags);
  const name = draft.name.trim();
  const schedule = scheduleOf(draft.schedule, today);
  const fields = fieldsOf({ ...draft, name: name || 'x' });
  const lastDone =
    draft.lastDone === 'today' ? today : draft.lastDone === 'past' ? draft.lastDoneOn : null;
  const tracker = schedule && {
    ...newSchedule(schedule, lastDone, today),
    leadDays: fields?.leadDays ?? null,
    escalation: draft.escalation,
  };
  const state =
    tracker &&
    trackerState(tracker, lastDone === null ? [] : [{ completedOn: lastDone, dueOn: null }], today);
  const ScheduleMark = SCHEDULE_TYPE_ICONS[draft.schedule.mode];
  const minutes = fields?.durationMinutes ?? null;
  const chips = [
    minutes !== null && minutes !== undefined && { icon: Clock, text: durationText(minutes) },
    draft.energy && { icon: Zap, text: `${ENERGY_NAMES[draft.energy]} energy` },
  ].filter((chip) => !!chip);

  return (
    <section
      aria-label="Preview"
      data-color={color ?? undefined}
      className={cn(
        'flex min-w-0 flex-col gap-3 rounded-2xl border p-4 text-card-foreground shadow-[0_1px_2px_oklch(0_0_0/0.06)] transition-colors duration-300',
        color ? 'border-transparent bg-tint' : 'border-border/70 bg-card',
        className,
      )}
    >
      <div className="flex min-w-0 flex-col gap-1">
        <p
          className={cn(
            'break-words font-semibold text-base leading-snug',
            !name && 'text-muted-foreground',
          )}
        >
          {name || 'New tracker'}
        </p>
        {state && <p className="font-bold text-sm leading-snug">{statusText(state, today)}</p>}
      </div>
      {state && draft.schedule.mode !== 'none' && (
        <DueLineMeter
          status={state.status}
          lead={state.lead}
          severity={state.severity}
          priority={draft.priority}
        />
      )}
      {tracker && state && (
        <p className="flex min-w-0 items-start gap-1.5 text-foreground/65 text-sm">
          <ScheduleMark className="mt-[0.1875rem] size-3.5 shrink-0" aria-hidden />
          <span className="min-w-0 break-words">{timingText(tracker, state, today)}</span>
        </p>
      )}
      <TrackerTags
        tags={tags}
        primaryTagId={draft.primaryTagId}
        secondaryTagIds={draft.tagIds}
        card
        interactive={false}
      />
      {chips.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {chips.map(({ icon: Icon, text }) => (
            <li
              key={text}
              className="flex items-center gap-1 rounded-md bg-foreground/[0.06] px-2 py-1 text-foreground/65 text-xs"
            >
              <Icon className="size-3 shrink-0" aria-hidden />
              {text}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
