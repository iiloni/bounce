import type { CalendarDate, Tracker, TrackerState } from '@bounce/shared';
import { CalendarDays, ChevronRight, NotebookPen, RotateCcw, Tags, Tally5 } from 'lucide-react';
import { type ReactNode, useId } from 'react';
import { IconButton } from '@/components/IconButton/IconButton';
import { SECTION_NAMES, type TrackerSection } from '@/components/TrackerForm/TrackerSectionForm';
import { TrackerTags } from '@/components/TrackerTags/TrackerTags';
import { haptics } from '@/lib/haptics';
import { useTags, useTrackerTagIds } from '@/lib/tags';
import {
  durationText,
  ENERGY_NAMES,
  ESCALATION_NAMES,
  fullDate,
  PRIORITY_NAMES,
  relativeDate,
  SCHEDULE_TYPE_TEXT,
  scheduleText,
  shortDate,
  usesText,
} from '@/lib/trackerText';
import { cn } from '@/lib/utils';
import { VIEW_CARD, VIEW_HEADING } from './viewSection';

const TYPE_ICONS = {
  relative: RotateCcw,
  fixed_calendar: CalendarDays,
  none: NotebookPen,
  usage: Tally5,
};

/**
 * A tracker's details in its view. A tap on the schedule, its duration and energy, or its timing
 * and severity opens their fields in the view's dock, and Tags opens its tag picker there, so the
 * list itself never moves. A deleted tracker's are only read.
 */
export function TrackerFacts({
  tracker,
  state,
  today,
  editing,
  onEdit,
  onEditTags,
}: {
  tracker: Tracker;
  state: TrackerState;
  today: CalendarDate;
  /** The group whose fields the dock shows, if any. */
  editing: TrackerSection | null;
  onEdit: (section: TrackerSection) => void;
  onEditTags: () => void;
}) {
  const { tags } = useTags();
  const { tagIds } = useTrackerTagIds(tracker.id);
  const headingId = useId();
  const editable = tracker.deletedAt === null;
  const TypeIcon = TYPE_ICONS[tracker.scheduleType];
  // Timing & Severity only shapes how a tracker comes due. Its values stay on the row, for a
  // schedule given later.
  const scheduled = tracker.scheduleType !== 'none';
  const usage = tracker.scheduleType === 'usage' ? state.usage : null;
  const effort = [
    tracker.durationMinutes !== null && durationText(tracker.durationMinutes),
    tracker.energy !== null && `${ENERGY_NAMES[tracker.energy]} energy`,
  ].filter(Boolean);
  // A usage tracker's lead is in uses, in its schedule; its `leadDays` waits for a dated one.
  const useLead = tracker.scheduleType === 'usage' ? (tracker.schedule.lead ?? null) : null;
  const timing = [
    tracker.scheduleType === 'usage'
      ? useLead !== null && `Lead ${usesText(useLead)}`
      : tracker.leadDays !== null && `Lead time ${tracker.leadDays}d`,
    tracker.escalation !== 'standard' && `${ESCALATION_NAMES[tracker.escalation]} escalation`,
    tracker.priority !== 'normal' && `${PRIORITY_NAMES[tracker.priority]} priority`,
    tracker.scheduleType === 'fixed_calendar' &&
      (tracker.schedule.earlyDays !== null || tracker.schedule.lateDays !== null) &&
      'Windows set',
  ].filter(Boolean);
  const hasTags = tags.some(({ id }) => id === tracker.primaryTagId || tagIds.includes(id));

  const section = (name: TrackerSection, value: ReactNode) => (
    <EditableRow
      key={name}
      name={name}
      open={editing === name}
      editable={editable}
      onOpen={() => {
        haptics.selection();
        onEdit(name);
      }}
      value={value}
    />
  );

  return (
    <section aria-labelledby={headingId} className={cn(VIEW_CARD, 'flex flex-col')}>
      <h2 id={headingId} className={cn(VIEW_HEADING, 'flex min-h-11 items-center')}>
        Details
      </h2>
      <div className="flex flex-col divide-y divide-border/70 text-sm">
        {section(
          'schedule',
          <span className="flex items-center gap-2">
            <TypeIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span>
              {scheduleText(tracker)}
              <span className="sr-only">, {SCHEDULE_TYPE_TEXT[tracker.scheduleType].name}</span>
            </span>
          </span>,
        )}
        {state.dueOn && (
          <Row term="Due">
            <When date={state.dueOn} today={today} />
          </Row>
        )}
        {usage && (
          <Row term="Uses">
            <span className="tabular-nums">
              {usage.uses} of {usage.every}
            </span>
            {state.lastCompletedOn !== null && (
              <span className="text-muted-foreground"> since its last Bounce</span>
            )}
          </Row>
        )}
        {usage?.lastUsedOn && (
          <Row term="Last used">
            <When date={usage.lastUsedOn} today={today} />
          </Row>
        )}
        <Row term={usage ? 'Last bounced' : 'Last done'}>
          {state.lastCompletedOn ? (
            <When date={state.lastCompletedOn} today={today} />
          ) : (
            <span className="text-muted-foreground">Not logged yet</span>
          )}
        </Row>
        {(hasTags || editable) && (
          <Row
            term="Tags"
            action={
              editable && (
                <IconButton
                  label="Edit tags"
                  className="-my-1 size-11 shrink-0"
                  onClick={() => {
                    haptics.toggle();
                    onEditTags();
                  }}
                >
                  <Tags aria-hidden />
                </IconButton>
              )
            }
          >
            {hasTags ? (
              <TrackerTags
                tags={tags}
                primaryTagId={tracker.primaryTagId}
                secondaryTagIds={tagIds}
              />
            ) : (
              <span className="text-muted-foreground">None</span>
            )}
          </Row>
        )}
        {section(
          'effort',
          effort.length > 0 ? (
            effort.join(' · ')
          ) : (
            <span className="text-muted-foreground">Not set</span>
          ),
        )}
        {scheduled &&
          section(
            'timing',
            timing.length > 0 ? (
              timing.join(' · ')
            ) : (
              <span className="text-muted-foreground">Defaults</span>
            ),
          )}
      </div>
    </section>
  );
}

/** "In 12 days · Dec 18", the date itself kept beside how far off it is. */
function When({ date, today }: { date: CalendarDate; today: CalendarDate }) {
  return (
    <time dateTime={date} title={fullDate(date)}>
      {relativeDate(date, today)}
      <span className="text-muted-foreground"> · {shortDate(date, today)}</span>
    </time>
  );
}

const TERMS: Record<TrackerSection, string> = {
  schedule: 'Schedule',
  effort: 'Effort',
  timing: 'Timing',
};

/** A detail whose fields open in the dock: the whole row is the button. */
function EditableRow({
  name,
  value,
  open,
  editable,
  onOpen,
}: {
  name: TrackerSection;
  value: ReactNode;
  open: boolean;
  editable: boolean;
  onOpen: () => void;
}) {
  const valueId = useId();
  if (!editable) return <Row term={TERMS[name]}>{value}</Row>;
  // The divider is the row's, square and as wide as the others; the button's own highlight is
  // inset within it.
  return (
    <div className="py-0.5">
      <button
        type="button"
        aria-expanded={open}
        aria-label={`Edit ${SECTION_NAMES[name].toLowerCase()}`}
        aria-describedby={valueId}
        onClick={onOpen}
        className={cn(
          '-mx-2 flex min-h-11 w-[calc(100%+1rem)] items-center gap-3 rounded-lg px-2 py-2 text-left outline-none transition-colors duration-200 hover:bg-foreground/[0.04] focus-visible:ring-[3px] focus-visible:ring-ring/50',
          open && 'bg-foreground/[0.06]',
        )}
      >
        <span className="w-24 shrink-0 text-muted-foreground">{TERMS[name]}</span>
        <span id={valueId} className="min-w-0 flex-1">
          {value}
        </span>
        <ChevronRight
          className={cn(
            'size-4 shrink-0 text-muted-foreground transition-transform duration-200',
            open && '-rotate-90',
          )}
          aria-hidden
        />
      </button>
    </div>
  );
}

function Row({
  term,
  action,
  children,
}: {
  term: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={cn('flex min-h-11 items-center gap-3 py-2.5', action && 'py-1.5')}>
      <span className="w-24 shrink-0 text-muted-foreground">{term}</span>
      <span className="min-w-0 flex-1">{children}</span>
      {action}
    </div>
  );
}
