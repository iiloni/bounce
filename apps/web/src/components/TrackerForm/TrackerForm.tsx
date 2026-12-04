import {
  addDays,
  type CalendarDate,
  daysInMonth,
  FIRST_CALENDAR_DATE,
  isSameRule,
  occurrenceAfter,
  type Tracker,
  type TrackerSchedule,
} from '@bounce/shared';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  type FormEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { type Choice, ChoiceGroup, ChoiceToggles } from '@/components/ChoiceGroup/ChoiceGroup';
import { ColorTagPicker } from '@/components/ColorTagPicker/ColorTagPicker';
import { DatePicker } from '@/components/DatePicker/DatePicker';
import { type NewTagRequest, NewTagSheet } from '@/components/NewTag/NewTag';
import { TagPicker } from '@/components/TagPicker/TagPicker';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useBackHandler } from '@/lib/backButton';
import { haptics } from '@/lib/haptics';
import { springs } from '@/lib/motion';
import { useTags } from '@/lib/tags';
import { createTracker, editTracker } from '@/lib/trackers';
import {
  durationText,
  ENERGY_NAMES,
  ESCALATION_NAMES,
  fullDate,
  MONTHS,
  ORDINAL_NAMES,
  ordinal,
  PRIORITY_NAMES,
  SCHEDULE_TYPE_TEXT,
  WEEKDAYS_LONG,
  WEEKDAYS_SHORT,
} from '@/lib/trackerText';
import { holdUpdateReload } from '@/lib/useUpdateReloadBlocked';
import { cn } from '@/lib/utils';
import {
  draftOf,
  type Frequency,
  fieldsOf,
  type LastDone,
  type MonthlyBy,
  newDraft,
  type Ordinal,
  type ScheduleDraft,
  type ScheduleMode,
  scheduleOf,
  type TrackerDraft,
  wrongPart,
} from './trackerDraft';

const select =
  'h-11 min-w-0 rounded-md border border-input bg-background px-2 text-base text-foreground outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 md:text-sm';
const number = 'w-20 text-center tabular-nums';

const PERIODS: Record<Frequency, string> = {
  daily: 'day',
  weekly: 'week',
  monthly: 'month',
  yearly: 'year',
};
const plural = (word: string, count: string) => (count.trim() === '1' ? word : `${word}s`);

const DURATIONS = ['5', '15', '30', '60', '120'];
const CUSTOM = 'custom';
const UNSET = '';

/**
 * Making a tracker asks one thing at a time: what, how often, and when it was last done, which
 * is enough to make it. The details after that are all optional.
 */
const STEPS = [
  { question: 'What needs doing?', hint: 'Something that comes round again, like the bed sheets.' },
  { question: 'How often?', hint: null },
  { question: 'When did you last do it?', hint: null },
  { question: 'Details', hint: 'All optional, and you can change them later.' },
] as const;
const NAME = 0;
const SCHEDULE = 1;
const LAST_DONE = 2;
const DETAILS = 3;
/** The steps a tracker needs, which the progress counts. */
const NEEDED = 3;
/**
 * How long Create waits on a step that was just moved to: it is where Next was, so a double tap
 * on Next would otherwise make the tracker from a step that was never seen.
 */
const STEP_SETTLE_MS = 400;

/**
 * A tracker's form, to make one or to change one. Only a name and a schedule are needed; the
 * rest has the spec's defaults. A new tracker's form goes one step at a time; an edit's shows
 * the same groups together, each on its own card.
 */
export function TrackerForm({
  tracker,
  tagIds = [],
  today,
  nameRef,
  onDone,
  onCancel,
}: {
  /** The tracker being changed. Without one, the form makes a tracker. */
  tracker?: Tracker;
  tagIds?: string[];
  today: CalendarDate;
  nameRef?: RefObject<HTMLInputElement | null>;
  /** After it was saved, with the tracker's id. */
  onDone: (id: string) => void;
  /** The way out without saving. */
  onCancel?: () => void;
}) {
  const ids = useId();
  const [initial] = useState(() => (tracker ? draftOf(tracker, tagIds, today) : newDraft(today)));
  const [draft, setDraft] = useState(initial);
  const set = <K extends keyof TrackerDraft>(field: K, value: TrackerDraft[K]) =>
    setDraft((previous) => ({ ...previous, [field]: value }));
  const setSchedule = (changes: Partial<ScheduleDraft>) =>
    setDraft((previous) => ({ ...previous, schedule: { ...previous.schedule, ...changes } }));
  // Saved, it is no longer holding anything while its page leaves.
  const [saved, setSaved] = useState(false);
  const changed = tracker
    ? JSON.stringify(draft) !== JSON.stringify(initial)
    : draft.name.trim() !== '';
  const dirty = !saved && changed;
  useEffect(() => (dirty ? holdUpdateReload() : undefined), [dirty]);

  const [step, setStep] = useState(NAME);
  const [forward, setForward] = useState(true);
  // A step that was moved to takes focus; the first one leaves it to the page.
  const moved = useRef(false);
  const [settled, setSettled] = useState(true);
  function goTo(next: number) {
    if (next === step) return;
    haptics.selection();
    moved.current = true;
    setSettled(false);
    setForward(next > step);
    setStep(next);
  }
  useEffect(() => {
    if (settled) return;
    const timer = setTimeout(() => setSettled(true), STEP_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [settled]);
  const creating = !tracker && step >= LAST_DONE;
  const back = () => goTo(step === DETAILS ? LAST_DONE : step - 1);
  useBackHandler(!tracker && step > NAME, back);

  const [timingOpen, setTimingOpen] = useState(false);
  // Something wrong that was out of sight is pointed out once it is shown.
  const form = useRef<HTMLFormElement>(null);
  const reporting = useRef(false);
  const reportOnceShown = () => {
    const shown = form.current;
    if (!reporting.current || !shown || shown.checkValidity()) return;
    reporting.current = false;
    shown.reportValidity();
  };
  useEffect(reportOnceShown);

  // The page stays a moment after saving, while it leaves; a second press must not save again.
  const saving = useRef(false);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current) return;
    if (creating && !settled) return;
    if (!event.currentTarget.reportValidity()) return;
    if (!tracker && step < LAST_DONE) return goTo(step + 1);
    const fields = fieldsOf(draft);
    const schedule = scheduleOf(draft.schedule, today, tracker);
    if (!fields || !schedule) {
      const wrong = wrongPart(draft, today, tracker);
      if (wrong === 'timing') setTimingOpen(true);
      if (!tracker) {
        goTo(wrong === 'name' ? NAME : wrong === 'schedule' ? SCHEDULE : DETAILS);
      }
      reporting.current = true;
      return;
    }
    saving.current = true;
    haptics.success();
    setSaved(true);
    if (tracker) {
      // Only what this form changed, so a change another device made meanwhile stays.
      const before = fieldsOf(initial) ?? {};
      editTracker(tracker.id, {
        changes: Object.fromEntries(
          Object.entries(fields).filter(
            ([field, value]) =>
              JSON.stringify(before[field as keyof typeof before]) !== JSON.stringify(value),
          ),
        ),
        schedule:
          JSON.stringify(draft.schedule) !== JSON.stringify(initial.schedule)
            ? schedule
            : undefined,
        tags: {
          added: draft.tagIds.filter((id) => !initial.tagIds.includes(id)),
          removed: initial.tagIds.filter((id) => !draft.tagIds.includes(id)),
        },
      });
      onDone(tracker.id);
      return;
    }
    const lastDone =
      draft.lastDone === 'today' ? today : draft.lastDone === 'past' ? draft.lastDoneOn : null;
    onDone(createTracker({ ...schedule, ...fields, name: fields.name! }, lastDone, draft.tagIds));
  }

  const name = (
    // biome-ignore lint/a11y/noLabelWithoutControl: the control is its child.
    <label className="flex flex-col gap-1 text-muted-foreground text-xs">
      <span className={cn(!tracker && 'sr-only')}>Name</span>
      <Input
        ref={nameRef}
        required
        pattern=".*\S.*"
        value={draft.name}
        maxLength={200}
        enterKeyHint={tracker ? 'done' : 'next'}
        className={cn('text-foreground', !tracker && 'h-12 text-lg md:text-lg')}
        onChange={(event) => set('name', event.target.value)}
      />
    </label>
  );
  const setSecondary = (id: string, present: boolean) =>
    setDraft((previous) => ({
      ...previous,
      tagIds: present
        ? [...previous.tagIds.filter((each) => each !== id), id]
        : previous.tagIds.filter((each) => each !== id),
    }));
  const details = (
    <>
      <Card title="Organize">
        <TagFields
          primaryTagId={draft.primaryTagId}
          secondaryTagIds={draft.tagIds}
          onPrimaryChange={(id) => set('primaryTagId', id)}
          onSecondaryChange={setSecondary}
        />
      </Card>
      <Card title="Effort">
        <EffortFields id={ids} draft={draft} set={set} />
      </Card>
      <TimingPanel
        id={ids}
        open={timingOpen}
        onOpenChange={setTimingOpen}
        draft={draft}
        set={set}
        onScheduleChange={setSchedule}
        calendar={draft.schedule.mode === 'fixed_calendar'}
      />
    </>
  );

  if (tracker) {
    return (
      <form
        ref={form}
        aria-label={`Edit ${tracker.name}`}
        onSubmit={submit}
        className="flex flex-col gap-3 pb-1"
      >
        <Card title="Basics">
          {name}
          <ScheduleFields
            id={ids}
            draft={draft.schedule}
            today={today}
            editing={tracker}
            onChange={setSchedule}
          />
        </Card>
        {details}
        <div className="mt-2 flex gap-2">
          {onCancel && (
            <Button type="button" variant="ghost" className="flex-1" onClick={onCancel}>
              Cancel
            </Button>
          )}
          <Button type="submit" className="flex-1">
            Save
          </Button>
        </div>
      </form>
    );
  }

  const { question, hint } = STEPS[step]!;
  return (
    <form
      ref={form}
      aria-label="New tracker"
      onSubmit={submit}
      className="flex flex-col gap-6 pb-1"
    >
      <StepProgress step={step} />
      <StepSlide step={step} forward={forward} onShown={reportOnceShown}>
        <div className="flex flex-col gap-1">
          {step > NAME && (
            <p className="truncate text-muted-foreground text-sm">{draft.name.trim()}</p>
          )}
          <StepHeading focus={moved}>
            <span className="sr-only">
              {step < NEEDED ? `Step ${step + 1} of ${NEEDED}:` : 'Optional:'}
            </span>{' '}
            {question}
          </StepHeading>
          {hint && <p className="text-muted-foreground text-sm">{hint}</p>}
        </div>
        {step === NAME && name}
        {step === SCHEDULE && (
          <ScheduleFields
            id={ids}
            draft={draft.schedule}
            today={today}
            onChange={setSchedule}
            hideLegend
          />
        )}
        {step === LAST_DONE && (
          <LastDoneField
            id={ids}
            value={draft.lastDone}
            date={draft.lastDoneOn}
            today={today}
            onChange={(lastDone) => set('lastDone', lastDone)}
            onDateChange={(date) => set('lastDoneOn', date)}
          />
        )}
        {step === DETAILS && <div className="flex flex-col gap-3">{details}</div>}
      </StepSlide>
      <div className="flex flex-col gap-2">
        <div className="flex gap-2">
          {step === NAME ? (
            onCancel && (
              <Button type="button" variant="ghost" className="flex-1" onClick={onCancel}>
                Cancel
              </Button>
            )
          ) : (
            <Button type="button" variant="ghost" className="flex-1" onClick={back}>
              <ChevronLeft aria-hidden />
              Back
            </Button>
          )}
          <Button type="submit" className="flex-1" disabled={creating && !settled}>
            {step < LAST_DONE ? (
              <>
                Next
                <ChevronRight aria-hidden />
              </>
            ) : (
              'Create tracker'
            )}
          </Button>
        </div>
        {step === LAST_DONE && (
          <Button type="button" variant="outline" onClick={() => goTo(DETAILS)}>
            Add details
            <span className="font-normal text-muted-foreground">tags, effort, timing</span>
          </Button>
        )}
      </div>
    </form>
  );
}

/** How far through the steps a tracker needs the form is. Its details are past the end. */
function StepProgress({ step }: { step: number }) {
  return (
    <div aria-hidden className="flex gap-1.5">
      {Array.from({ length: NEEDED }, (_, index) => (
        <motion.span
          // biome-ignore lint/suspicious/noArrayIndexKey: the steps are fixed.
          key={index}
          className="h-1 flex-1 rounded-full bg-foreground"
          initial={false}
          animate={{ opacity: index <= step ? 0.7 : 0.1 }}
          transition={springs.smooth}
        />
      ))}
    </div>
  );
}

/** A step slides in the way the form is going, and fades alone with reduced motion. */
function StepSlide({
  step,
  forward,
  onShown,
  children,
}: {
  step: number;
  forward: boolean;
  /** Once a step's fields are in the page, after the last one has gone. */
  onShown: () => void;
  children: ReactNode;
}) {
  const reduced = useReducedMotion();
  const offset = reduced ? 0 : forward ? 24 : -24;
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={step}
        className="flex flex-col gap-5"
        initial={{ opacity: 0, x: offset }}
        animate={{ opacity: 1, x: 0 }}
        exit={{ opacity: 0, x: -offset }}
        transition={{ duration: reduced ? 0.12 : 0.18, ease: 'easeOut' }}
      >
        {children}
        <OnMount run={onShown} />
      </motion.div>
    </AnimatePresence>
  );
}

function OnMount({ run }: { run: () => void }) {
  const ref = useRef(run);
  ref.current = run;
  useEffect(() => ref.current(), []);
  return null;
}

/** The step's question, which takes focus when the form moves to it, so it is read out. */
function StepHeading({ focus, children }: { focus: RefObject<boolean>; children: ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const heading = ref.current;
    if (focus.current) heading?.focus({ preventScroll: true });
  }, [focus]);
  return (
    <h2
      ref={ref}
      tabIndex={-1}
      className="font-display font-semibold text-2xl tracking-[-0.01em] outline-none"
    >
      {children}
    </h2>
  );
}

/**
 * The tracker's primary tag, picked by its color, and its other tags from the tree, with
 * New tag in both to make one in place and pick it at once.
 */
function TagFields({
  primaryTagId,
  secondaryTagIds,
  onPrimaryChange,
  onSecondaryChange,
}: {
  primaryTagId: string | null;
  secondaryTagIds: readonly string[];
  onPrimaryChange: (id: string | null) => void;
  onSecondaryChange: (id: string, present: boolean) => void;
}) {
  const { tags } = useTags();
  const [newTag, setNewTag] = useState<NewTagRequest | null>(null);
  return (
    <>
      <div className="flex flex-col gap-1">
        <p aria-hidden className="text-muted-foreground text-xs">
          Primary tag
        </p>
        <ColorTagPicker
          tags={tags}
          primaryTagId={primaryTagId}
          onChange={onPrimaryChange}
          onNewTag={({ parentId, color }) =>
            setNewTag({ parentId, color, onCreated: onPrimaryChange })
          }
          className="-mx-3"
        />
      </div>
      <div className="flex flex-col gap-1">
        <p aria-hidden className="text-muted-foreground text-xs">
          Secondary tags
        </p>
        <TagPicker
          tags={tags}
          primaryTagId={primaryTagId}
          secondaryTagIds={secondaryTagIds}
          onChange={onSecondaryChange}
          onNewTag={() =>
            setNewTag({ parentId: null, onCreated: (id) => onSecondaryChange(id, true) })
          }
        />
      </div>
      <NewTagSheet request={newTag} tags={tags} onClose={() => setNewTag(null)} />
    </>
  );
}

/** A group of the form's fields under its name. */
function Card({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className="flex flex-col gap-5 rounded-2xl border border-border/70 p-4"
    >
      <h2 id={id} className="font-medium text-sm">
        {title}
      </h2>
      {children}
    </section>
  );
}

function ScheduleFields({
  id,
  draft,
  today,
  editing,
  onChange,
  hideLegend = false,
}: {
  id: string;
  draft: ScheduleDraft;
  today: CalendarDate;
  /** The schedule being edited, whose rule keeps its own anchor while it stays the same. */
  editing?: TrackerSchedule;
  onChange: (changes: Partial<ScheduleDraft>) => void;
  /** Where a question above already asks for it. */
  hideLegend?: boolean;
}) {
  const relative = draft.mode === 'relative';
  const kept = editing && !relative ? scheduleOf(draft, today, editing) : null;
  // A new rule starts today, as saving it does.
  const schedule = relative
    ? null
    : kept && editing && isSameRule(kept, editing)
      ? kept
      : scheduleOf({ ...draft, startsOn: today }, today);
  const next =
    schedule?.scheduleType === 'fixed_calendar'
      ? occurrenceAfter(schedule.schedule, addDays(today, -1))
      : null;
  return (
    <div className="flex flex-col gap-3">
      <ChoiceGroup<ScheduleMode>
        legend="Schedule"
        hideLegend={hideLegend}
        name={`${id}-mode`}
        value={draft.mode}
        onChange={(mode) => onChange({ mode })}
        options={[
          { value: 'relative', label: SCHEDULE_TYPE_TEXT.relative.name },
          { value: 'fixed_calendar', label: SCHEDULE_TYPE_TEXT.fixed_calendar.name },
        ]}
        description={SCHEDULE_TYPE_TEXT[draft.mode].explained}
      />
      <div className="flex items-center gap-2 text-sm">
        <label htmlFor={`${id}-every`}>Every</label>
        {relative ? (
          <>
            <Input
              id={`${id}-every`}
              type="number"
              inputMode="numeric"
              required
              min={1}
              max={999}
              value={draft.every}
              className={number}
              onChange={(event) => onChange({ every: event.target.value })}
            />
            <select
              aria-label="Period"
              value={draft.unit}
              className={select}
              onChange={(event) => onChange({ unit: event.target.value as ScheduleDraft['unit'] })}
            >
              {(['day', 'week', 'month'] as const).map((unit) => (
                <option key={unit} value={unit}>
                  {plural(unit, draft.every)}
                </option>
              ))}
            </select>
          </>
        ) : (
          <>
            <Input
              id={`${id}-every`}
              type="number"
              inputMode="numeric"
              required
              min={1}
              max={999}
              value={draft.interval}
              className={number}
              onChange={(event) => onChange({ interval: event.target.value })}
            />
            <select
              aria-label="Period"
              value={draft.frequency}
              className={select}
              onChange={(event) => onChange({ frequency: event.target.value as Frequency })}
            >
              {(Object.keys(PERIODS) as Frequency[]).map((frequency) => (
                <option key={frequency} value={frequency}>
                  {plural(PERIODS[frequency], draft.interval)}
                </option>
              ))}
            </select>
          </>
        )}
      </div>
      {!relative && <CalendarRule id={id} draft={draft} onChange={onChange} />}
      {next && (
        <p className="text-muted-foreground text-xs">
          Next on <time dateTime={next}>{fullDate(next)}</time>
        </p>
      )}
    </div>
  );
}

const weekdayChoices: Choice<string>[] = WEEKDAYS_SHORT.map((short, day) => ({
  value: String(day),
  label: short.slice(0, 2),
  name: WEEKDAYS_LONG[day],
}));
const monthDayChoices: Choice<string>[] = Array.from({ length: 31 }, (_, index) => ({
  value: String(index + 1),
  label: String(index + 1),
  name: ordinal(index + 1),
}));

function CalendarRule({
  id,
  draft,
  onChange,
}: {
  id: string;
  draft: ScheduleDraft;
  onChange: (changes: Partial<ScheduleDraft>) => void;
}) {
  switch (draft.frequency) {
    case 'daily':
      return null;
    case 'weekly':
      return (
        <ChoiceToggles
          legend="On"
          options={weekdayChoices}
          values={draft.weekdays.map(String)}
          minimum={1}
          optionsClassName="grid grid-cols-7 gap-1 [&>label]:px-0"
          onChange={(days) => onChange({ weekdays: days.map(Number) })}
        />
      );
    case 'monthly':
      return (
        <div className="flex flex-col gap-3">
          <ChoiceGroup<MonthlyBy>
            legend="On"
            name={`${id}-monthly`}
            value={draft.monthlyBy}
            onChange={(monthlyBy) => onChange({ monthlyBy })}
            options={[
              { value: 'days', label: 'Days of the month' },
              { value: 'weekday', label: 'A weekday' },
            ]}
          />
          {draft.monthlyBy === 'days' ? (
            <ChoiceToggles
              legend="Days of the month"
              hideLegend
              options={monthDayChoices}
              values={draft.monthDays.map(String)}
              minimum={1}
              optionsClassName="grid grid-cols-7 gap-1 [&>label]:px-0"
              description="A day past the end of a month falls on its last day."
              onChange={(days) => onChange({ monthDays: days.map(Number) })}
            />
          ) : (
            <div className="flex items-center gap-2 text-sm">
              <span>The</span>
              <select
                aria-label="Which one"
                value={draft.ordinal}
                className={select}
                onChange={(event) => onChange({ ordinal: Number(event.target.value) as Ordinal })}
              >
                {([1, 2, 3, 4, -1] as const).map((each) => (
                  <option key={each} value={each}>
                    {ORDINAL_NAMES[each]}
                  </option>
                ))}
              </select>
              <select
                aria-label="Weekday"
                value={draft.ordinalWeekday}
                className={cn(select, 'flex-1')}
                onChange={(event) => onChange({ ordinalWeekday: Number(event.target.value) })}
              >
                {WEEKDAYS_LONG.map((name, day) => (
                  <option key={name} value={day}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      );
    case 'yearly': {
      // A leap year, so February offers the 29th, which falls on the 28th in other years.
      const days = daysInMonth(2000, draft.month);
      return (
        <div className="flex items-center gap-2 text-sm">
          <span>On</span>
          <select
            aria-label="Month"
            value={draft.month}
            className={cn(select, 'flex-1')}
            onChange={(event) => {
              const month = Number(event.target.value);
              onChange({ month, day: Math.min(draft.day, daysInMonth(2000, month)) });
            }}
          >
            {MONTHS.map((name, index) => (
              <option key={name} value={index + 1}>
                {name}
              </option>
            ))}
          </select>
          <select
            aria-label="Day"
            value={draft.day}
            className={select}
            onChange={(event) => onChange({ day: Number(event.target.value) })}
          >
            {Array.from({ length: days }, (_, index) => index + 1).map((day) => (
              <option key={day} value={day}>
                {day}
              </option>
            ))}
          </select>
        </div>
      );
    }
  }
}

function LastDoneField({
  id,
  value,
  date,
  today,
  onChange,
  onDateChange,
}: {
  id: string;
  value: LastDone;
  date: CalendarDate;
  today: CalendarDate;
  onChange: (value: LastDone) => void;
  onDateChange: (date: CalendarDate) => void;
}) {
  return (
    <ChoiceGroup<LastDone>
      legend="Last done"
      hideLegend
      name={`${id}-last-done`}
      value={value}
      onChange={onChange}
      options={[
        { value: 'today', label: 'Today' },
        { value: 'past', label: 'Pick a date', name: 'Pick a past date' },
        { value: 'never', label: 'Unknown / Never' },
      ]}
      description={
        value === 'never'
          ? 'It starts in Needs Bounce, with nothing logged.'
          : value === 'past'
            ? `Done on ${fullDate(date)}.`
            : undefined
      }
      below={
        value === 'past' && (
          <DatePicker
            value={date}
            min={FIRST_CALENDAR_DATE}
            max={today}
            today={today}
            onChange={onDateChange}
            className="mt-1"
          />
        )
      }
    />
  );
}

type SetField = <K extends keyof TrackerDraft>(field: K, value: TrackerDraft[K]) => void;

function EffortFields({ id, draft, set }: { id: string; draft: TrackerDraft; set: SetField }) {
  const preset = draft.durationMinutes === UNSET || DURATIONS.includes(draft.durationMinutes);
  const [custom, setCustom] = useState(!preset);
  return (
    <div className="flex flex-col gap-3">
      <ChoiceGroup
        legend="Duration"
        name={`${id}-duration`}
        stretch={false}
        value={custom ? CUSTOM : draft.durationMinutes}
        onChange={(value) => {
          setCustom(value === CUSTOM);
          set('durationMinutes', value === CUSTOM ? '' : value);
        }}
        options={[
          { value: UNSET, label: 'Not set', name: 'No duration' },
          ...DURATIONS.map((minutes) => ({
            value: minutes,
            label: durationText(Number(minutes)),
          })),
          { value: CUSTOM, label: 'Other' },
        ]}
        below={
          custom && (
            // biome-ignore lint/a11y/noLabelWithoutControl: the control is its child.
            <label className="mt-1 flex items-center gap-2 text-sm">
              <Input
                type="number"
                inputMode="numeric"
                required
                min={1}
                max={1440}
                aria-label="Duration in minutes"
                value={draft.durationMinutes}
                className={number}
                onChange={(event) => set('durationMinutes', event.target.value)}
              />
              minutes
            </label>
          )
        }
      />
      <ChoiceGroup
        legend="Energy"
        name={`${id}-energy`}
        value={draft.energy ?? UNSET}
        onChange={(value) =>
          set('energy', value === UNSET ? null : (value as TrackerDraft['energy']))
        }
        options={[
          { value: UNSET, label: 'Not set', name: 'No energy level' },
          ...(['low', 'medium', 'high'] as const).map((energy) => ({
            value: energy,
            label: ENERGY_NAMES[energy],
          })),
        ]}
      />
    </div>
  );
}

const ESCALATION_TEXT = {
  gentle: 'Once overdue, it grows urgent slowly.',
  standard: 'Once overdue, it grows urgent at a steady pace.',
  steep: 'Once overdue, it grows urgent quickly.',
} as const;

function TimingPanel({
  id,
  open,
  onOpenChange: setOpen,
  draft,
  set,
  onScheduleChange,
  calendar,
}: {
  id: string;
  /** The form opens it to show a value of its own that is wrong. */
  open: boolean;
  onOpenChange: (open: boolean) => void;
  draft: TrackerDraft;
  set: SetField;
  onScheduleChange: (changes: Partial<ScheduleDraft>) => void;
  calendar: boolean;
}) {
  const reduced = useReducedMotion();
  const summary = [
    draft.leadDays && `Lead ${draft.leadDays}d`,
    draft.escalation !== 'standard' && ESCALATION_NAMES[draft.escalation],
    draft.priority !== 'normal' && `${PRIORITY_NAMES[draft.priority]} priority`,
    calendar && (draft.schedule.earlyDays || draft.schedule.lateDays) && 'Windows set',
  ].filter(Boolean);
  return (
    <section className="flex flex-col rounded-2xl bg-foreground/[0.04]">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={`${id}-timing`}
        onClick={() => {
          haptics.toggle();
          setOpen(!open);
        }}
        className="flex min-h-12 items-center gap-2 rounded-2xl px-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:ring-inset"
      >
        <span className="min-w-0 flex-1">
          <span className="block font-medium text-sm">Timing &amp; Severity</span>
          <span className="block truncate text-muted-foreground text-xs">
            {summary.length ? summary.join(' · ') : 'Defaults'}
          </span>
        </span>
        <ChevronDown
          aria-hidden
          className={cn('size-4 shrink-0 transition-transform duration-200', open && 'rotate-180')}
        />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            id={`${id}-timing`}
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={reduced ? { duration: 0 } : springs.pane}
            className="overflow-hidden"
          >
            <div className="flex flex-col gap-4 px-3 pt-1 pb-3">
              <OverrideField
                id={`${id}-lead`}
                legend="Lead time"
                value={draft.leadDays}
                onChange={(value) => set('leadDays', value)}
                min={1}
                max={365}
                inputLabel="Lead time in days"
                unit="days before it is due"
                defaultText="It moves to Coming Up a week before it is due, or a quarter of the way through a shorter interval."
                customText="It moves to Coming Up this many days before it is due."
              />
              <ChoiceGroup
                legend="Escalation"
                name={`${id}-escalation`}
                value={draft.escalation}
                onChange={(value) => set('escalation', value)}
                options={(['gentle', 'standard', 'steep'] as const).map((value) => ({
                  value,
                  label: ESCALATION_NAMES[value],
                }))}
                description={ESCALATION_TEXT[draft.escalation]}
              />
              <ChoiceGroup
                legend="Priority"
                name={`${id}-priority`}
                value={draft.priority}
                onChange={(value) => set('priority', value)}
                options={(['low', 'normal', 'high'] as const).map((value) => ({
                  value,
                  label: PRIORITY_NAMES[value],
                }))}
                description="How much it weighs in Home Freshness and in the order of Needs Bounce."
              />
              {calendar && (
                <>
                  <OverrideField
                    id={`${id}-early`}
                    legend="Early window"
                    value={draft.schedule.earlyDays}
                    onChange={(earlyDays) => onScheduleChange({ earlyDays })}
                    min={0}
                    max={999}
                    inputLabel="Early window in days"
                    unit="days before the due date"
                    defaultText="Doing it counts for the next date from halfway there, or from that date when the last one was not done."
                    customText="Doing it counts for the next date from this many days before it."
                  />
                  <OverrideField
                    id={`${id}-late`}
                    legend="Late window"
                    value={draft.schedule.lateDays}
                    onChange={(lateDays) => onScheduleChange({ lateDays })}
                    min={0}
                    max={999}
                    inputLabel="Late window in days"
                    unit="days after the due date"
                    defaultText="Doing it late still counts for that date until the next one."
                    customText="After this many days a date that was not done shows as missed."
                  />
                </>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}

/** A number that is either the default (empty) or the user's own. */
function OverrideField({
  id,
  legend,
  value,
  onChange,
  min,
  max,
  inputLabel,
  unit,
  defaultText,
  customText,
}: {
  id: string;
  legend: string;
  value: string;
  onChange: (value: string) => void;
  min: number;
  max: number;
  inputLabel: string;
  unit: ReactNode;
  defaultText: string;
  customText: string;
}) {
  const [custom, setCustom] = useState(value !== '');
  return (
    <ChoiceGroup
      legend={legend}
      name={id}
      value={custom ? CUSTOM : UNSET}
      onChange={(choice) => {
        setCustom(choice === CUSTOM);
        if (choice === UNSET) onChange('');
      }}
      options={[
        { value: UNSET, label: 'Default', name: `Default ${legend.toLowerCase()}` },
        { value: CUSTOM, label: 'Custom', name: `Custom ${legend.toLowerCase()}` },
      ]}
      below={
        custom && (
          // biome-ignore lint/a11y/noLabelWithoutControl: the control is its child.
          <label className="mt-1 flex items-center gap-2 text-sm">
            <Input
              type="number"
              inputMode="numeric"
              required
              min={min}
              max={max}
              aria-label={inputLabel}
              value={value}
              className={number}
              onChange={(event) => onChange(event.target.value)}
            />
            {unit}
          </label>
        )
      }
      description={custom ? customText : defaultText}
    />
  );
}
