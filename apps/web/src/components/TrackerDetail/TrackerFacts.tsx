import type { CalendarDate, Tracker, TrackerState } from '@bounce/shared';
import { CalendarDays, ChevronRight, RotateCcw, Tags } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { type ReactNode, useId, useState } from 'react';
import { IconButton } from '@/components/IconButton/IconButton';
import {
  SECTION_NAMES,
  type TrackerSection,
  TrackerSectionForm,
} from '@/components/TrackerForm/TrackerSectionForm';
import { TrackerTags } from '@/components/TrackerTags/TrackerTags';
import { haptics } from '@/lib/haptics';
import { springs } from '@/lib/motion';
import { useTags, useTrackerTagIds } from '@/lib/tags';
import {
  durationText,
  ENERGY_NAMES,
  ESCALATION_NAMES,
  fullDate,
  PRIORITY_NAMES,
  SCHEDULE_TYPE_TEXT,
  scheduleText,
} from '@/lib/trackerText';
import { cn } from '@/lib/utils';
import { VIEW_CARD, VIEW_HEADING } from './viewSection';

/**
 * A tracker's details in its view, each changed where it is: a tap on the schedule, its duration
 * and energy, or its timing and severity opens their fields in place, one group at a time, and
 * Tags opens the dock's tag picker. A deleted tracker's are only read.
 */
export function TrackerFacts({
  tracker,
  state,
  today,
  onEditTags,
}: {
  tracker: Tracker;
  state: TrackerState;
  today: CalendarDate;
  onEditTags: () => void;
}) {
  const { tags } = useTags();
  const { tagIds } = useTrackerTagIds(tracker.id);
  const [open, setOpen] = useState<TrackerSection | null>(null);
  const editable = tracker.deletedAt === null;
  const type = SCHEDULE_TYPE_TEXT[tracker.scheduleType];
  const TypeIcon = tracker.scheduleType === 'relative' ? RotateCcw : CalendarDays;
  const effort = [
    tracker.durationMinutes !== null && durationText(tracker.durationMinutes),
    tracker.energy !== null && `${ENERGY_NAMES[tracker.energy]} energy`,
  ].filter(Boolean);
  const timing = [
    tracker.leadDays !== null && `Lead time ${tracker.leadDays}d`,
    tracker.escalation !== 'standard' && `${ESCALATION_NAMES[tracker.escalation]} escalation`,
    tracker.priority !== 'normal' && `${PRIORITY_NAMES[tracker.priority]} priority`,
    tracker.scheduleType === 'fixed_calendar' &&
      (tracker.schedule.earlyDays !== null || tracker.schedule.lateDays !== null) &&
      'Windows set',
  ].filter(Boolean);
  const headingId = useId();
  const hasTags = tags.some(({ id }) => id === tracker.primaryTagId || tagIds.includes(id));

  const section = (name: TrackerSection, value: ReactNode) => (
    <EditableRow
      key={name}
      name={name}
      open={open === name}
      editable={editable}
      onOpen={() => {
        haptics.selection();
        setOpen(name);
      }}
      value={value}
    >
      <TrackerSectionForm
        tracker={tracker}
        section={name}
        today={today}
        onClose={() => setOpen(null)}
      />
    </EditableRow>
  );

  return (
    <section aria-labelledby={headingId} className={cn(VIEW_CARD, 'flex flex-col')}>
      <h2 id={headingId} className={cn(VIEW_HEADING, 'flex min-h-11 items-center')}>
        Details
      </h2>
      <div className="flex flex-col divide-y divide-border/70 text-sm">
        {section(
          'schedule',
          <span className="flex items-start gap-2">
            <TypeIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="flex flex-col">
              <span>{scheduleText(tracker)}</span>
              <span className="text-muted-foreground text-xs">
                {type.name}. {type.explained}
              </span>
            </span>
          </span>,
        )}
        {state.dueOn && (
          <Row term="Due">
            <time dateTime={state.dueOn}>{fullDate(state.dueOn)}</time>
          </Row>
        )}
        <Row term="Last done">
          {state.lastCompletedOn ? (
            <time dateTime={state.lastCompletedOn}>{fullDate(state.lastCompletedOn)}</time>
          ) : (
            'Not logged yet'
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
        {section(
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

const TERMS: Record<TrackerSection, string> = {
  schedule: 'Schedule',
  effort: 'Effort',
  timing: 'Timing',
};

/**
 * A detail that opens its own fields in place: the row is the button, and its fields replace it
 * until they are saved or put away.
 */
function EditableRow({
  name,
  value,
  open,
  editable,
  onOpen,
  children,
}: {
  name: TrackerSection;
  value: ReactNode;
  open: boolean;
  editable: boolean;
  onOpen: () => void;
  children: ReactNode;
}) {
  const reduced = useReducedMotion();
  const id = useId();
  const valueId = useId();
  if (!editable) return <Row term={TERMS[name]}>{value}</Row>;
  return (
    <div className="flex flex-col">
      {open ? (
        <div className="flex min-h-11 items-center py-2.5 text-muted-foreground">
          <h3 id={id} className="font-medium text-foreground">
            {SECTION_NAMES[name]}
          </h3>
        </div>
      ) : (
        <button
          type="button"
          aria-expanded={false}
          aria-label={`Edit ${SECTION_NAMES[name].toLowerCase()}`}
          aria-describedby={valueId}
          onClick={onOpen}
          className="-mx-2 flex min-h-11 w-[calc(100%+1rem)] items-start gap-3 rounded-lg px-2 py-2.5 text-left outline-none transition-colors hover:bg-foreground/[0.04] focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <span className="w-24 shrink-0 text-muted-foreground">{TERMS[name]}</span>
          <span id={valueId} className="min-w-0 flex-1">
            {value}
          </span>
          <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
        </button>
      )}
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            role="group"
            aria-labelledby={id}
            className="overflow-hidden"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={reduced ? { duration: 0 } : springs.pane}
          >
            <div className="pb-4">{children}</div>
          </motion.div>
        )}
      </AnimatePresence>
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
    <div className={cn('flex min-h-11 items-start gap-3 py-2.5', action && 'items-center py-1.5')}>
      <span className="w-24 shrink-0 text-muted-foreground">{term}</span>
      <span className="min-w-0 flex-1">{children}</span>
      {action}
    </div>
  );
}
