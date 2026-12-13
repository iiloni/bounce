import type { CalendarDate, Tracker } from '@bounce/shared';
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { haptics } from '@/lib/haptics';
import { editTracker } from '@/lib/trackers';
import { holdUpdateReload } from '@/lib/useUpdateReloadBlocked';
import { EffortFields, ScheduleFields, TimingFields } from './TrackerFields';
import {
  draftOf,
  type ScheduleDraft,
  type TrackerDraft,
  trackerEdit,
  wrongPart,
} from './trackerDraft';

/** A group of a tracker's fields that its view changes in place. */
export type TrackerSection = 'schedule' | 'effort' | 'timing';

export const SECTION_NAMES: Record<TrackerSection, string> = {
  schedule: 'Schedule',
  effort: 'Duration and energy',
  timing: 'Timing & Severity',
};

/**
 * One group of a tracker's fields, changed in place in its view: the schedule, its duration and
 * energy, or its timing and severity. The same fields as the new tracker form; Save writes only
 * what changed, offline too, and Cancel or Escape leaves them as they were.
 */
export function TrackerSectionForm({
  tracker,
  section,
  today,
  help = false,
  onHelpChange,
  onClose,
}: {
  tracker: Tracker;
  section: TrackerSection;
  today: CalendarDate;
  /** Timing & Severity's explainer in place of its fields (`TimingHelpToggle`). */
  help?: boolean;
  onHelpChange?: (help: boolean) => void;
  onClose: () => void;
}) {
  const id = useId();
  // Tags are the view's own, so the draft carries none to change.
  const [initial] = useState(() => draftOf(tracker, [], today));
  const [draft, setDraft] = useState(initial);
  const set = <K extends keyof TrackerDraft>(field: K, value: TrackerDraft[K]) =>
    setDraft((previous) => ({ ...previous, [field]: value }));
  const setSchedule = (changes: Partial<ScheduleDraft>) =>
    setDraft((previous) => ({ ...previous, schedule: { ...previous.schedule, ...changes } }));
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  useEffect(() => (dirty ? holdUpdateReload() : undefined), [dirty]);
  const [problem, setProblem] = useState<string | null>(null);
  const form = useRef<HTMLFormElement>(null);

  // The form takes focus, so a keyboard carries on into its fields from the row that opened it,
  // without a field's own focus raising a phone's keyboard over them.
  useEffect(() => {
    form.current?.focus({ preventScroll: true });
  }, []);

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!event.currentTarget.reportValidity()) return;
    const edit = trackerEdit(tracker, initial, draft, today);
    if (!edit) {
      setProblem(
        wrongPart(draft, today, tracker) === 'schedule'
          ? 'This schedule has no dates. Check the days it is on.'
          : 'One of these values is out of range.',
      );
      return;
    }
    haptics.success();
    editTracker(tracker.id, edit);
    onClose();
  }

  return (
    <form
      ref={form}
      aria-label={`Edit ${SECTION_NAMES[section].toLowerCase()}`}
      tabIndex={-1}
      onSubmit={save}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        // Leaves this group, not the tracker.
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
      className="flex flex-col gap-4 outline-none"
    >
      {section === 'schedule' && (
        <ScheduleFields
          id={id}
          draft={draft.schedule}
          today={today}
          editing={tracker}
          onChange={setSchedule}
          hideLegend
        />
      )}
      {section === 'effort' && <EffortFields id={id} draft={draft} set={set} />}
      {section === 'timing' && (
        <TimingFields
          id={id}
          draft={draft}
          set={set}
          onScheduleChange={setSchedule}
          calendar={draft.schedule.mode === 'fixed_calendar'}
          help={help}
          onHelpEnd={() => onHelpChange?.(false)}
        />
      )}
      {problem && (
        <p role="alert" className="text-destructive text-sm">
          {problem}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="button" variant="ghost" className="h-11 flex-1" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" className="h-11 flex-1">
          Save
        </Button>
      </div>
    </form>
  );
}
