import {
  addDays,
  type CalendarDate,
  daysInMonth,
  FIRST_CALENDAR_DATE,
  isSameRule,
  occurrenceAfter,
  type Tag,
  type TrackerSchedule,
  tagPath,
} from '@bounce/shared';
import { CircleHelp, Minus, Plus } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { type ReactNode, useState } from 'react';
import { type Choice, ChoiceGroup, ChoiceToggles } from '@/components/ChoiceGroup/ChoiceGroup';
import { ColorTagPicker } from '@/components/ColorTagPicker/ColorTagPicker';
import { DatePicker } from '@/components/DatePicker/DatePicker';
import { IconButton } from '@/components/IconButton/IconButton';
import { type NewTagRequest, NewTagSheet } from '@/components/NewTag/NewTag';
import { TagPicker } from '@/components/TagPicker/TagPicker';
import { Button } from '@/components/ui/button';
import { haptics } from '@/lib/haptics';
import { springs } from '@/lib/motion';
import { SCHEDULE_TYPE_ICONS } from '@/lib/scheduleIcons';
import { useTags } from '@/lib/tags';
import {
  durationText,
  ENERGY_NAMES,
  ESCALATION_NAMES,
  fullDate,
  MONTHS,
  MONTHS_SHORT,
  ORDINAL_NAMES,
  ordinal,
  PRIORITY_NAMES,
  SCHEDULE_TYPE_TEXT,
  WEEKDAYS_LONG,
  WEEKDAYS_SHORT,
} from '@/lib/trackerText';
import { cn } from '@/lib/utils';
import {
  type Frequency,
  type LastDone,
  type MonthlyBy,
  type Ordinal,
  type ScheduleDraft,
  type ScheduleMode,
  scheduleOf,
  type TrackerDraft,
} from './trackerDraft';

/**
 * A tracker's fields, shared by the new tracker form and the panels of its view
 * (`TrackerSectionForm`): every choice is a row of pills and every number a stepper, so the two
 * look and work alike.
 */

const PERIODS: Record<Frequency, string> = {
  daily: 'day',
  weekly: 'week',
  monthly: 'month',
  yearly: 'year',
};
const plural = (word: string, count: string) => (count.trim() === '1' ? word : `${word}s`);

const SCHEDULE_MODES: readonly ScheduleMode[] = ['relative', 'fixed_calendar', 'usage', 'none'];

const CUSTOM = 'custom';
const UNSET = '';

/** The intervals most trackers have, a tap each; any other is a stepper away. */
const INTERVALS = [
  { every: '3', unit: 'day' },
  { every: '1', unit: 'week' },
  { every: '2', unit: 'week' },
  { every: '1', unit: 'month' },
  { every: '3', unit: 'month' },
  { every: '6', unit: 'month' },
] as const satisfies ReadonlyArray<Pick<ScheduleDraft, 'every' | 'unit'>>;
const intervalKey = ({ every, unit }: Pick<ScheduleDraft, 'every' | 'unit'>) =>
  `${every.trim()}-${unit}`;
const presetOf = (draft: ScheduleDraft) =>
  INTERVALS.find((each) => intervalKey(each) === intervalKey(draft));

/** The counts most usage trackers have, a tap each: a razor blade, a filter, running shoes. */
const USE_COUNTS = ['3', '5', '10', '20', '50', '100'] as const;

export function ScheduleFields({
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
  const calendar = draft.mode === 'fixed_calendar';
  const kept = editing && calendar ? scheduleOf(draft, today, editing) : null;
  // A new rule starts today, as saving it does.
  const schedule = !calendar
    ? null
    : kept && editing && isSameRule(kept, editing)
      ? kept
      : scheduleOf({ ...draft, startsOn: today }, today);
  const next =
    schedule?.scheduleType === 'fixed_calendar'
      ? occurrenceAfter(schedule.schedule, addDays(today, -1))
      : null;
  return (
    <div className="flex flex-col gap-5">
      <ChoiceGroup<ScheduleMode>
        legend="Schedule"
        hideLegend={hideLegend}
        name={`${id}-mode`}
        value={draft.mode}
        onChange={(mode) => onChange({ mode })}
        // All four across on a phone too, each name wrapping under its mark as it must.
        optionsClassName="grid grid-cols-4 gap-1.5 [&>label]:px-1 [&>label]:py-2"
        options={SCHEDULE_MODES.map((mode) => {
          const Mark = SCHEDULE_TYPE_ICONS[mode];
          return {
            value: mode,
            label: (
              <span className="flex flex-col items-center gap-1 leading-tight">
                <Mark className="size-4 shrink-0 opacity-70" aria-hidden />
                {SCHEDULE_TYPE_TEXT[mode].name}
              </span>
            ),
            name: SCHEDULE_TYPE_TEXT[mode].name,
          };
        })}
        description={SCHEDULE_TYPE_TEXT[draft.mode].explained}
      />
      {draft.mode === 'none' ? null : draft.mode === 'usage' ? (
        <UseCount id={id} draft={draft} onChange={onChange} />
      ) : relative ? (
        <RelativeInterval id={id} draft={draft} onChange={onChange} />
      ) : (
        <>
          <div className="flex flex-col gap-2">
            <ChoiceGroup<Frequency>
              legend="Repeats"
              name={`${id}-frequency`}
              value={draft.frequency}
              onChange={(frequency) => onChange({ frequency })}
              options={(['daily', 'weekly', 'monthly', 'yearly'] as const).map((frequency) => ({
                value: frequency,
                label: frequency.charAt(0).toUpperCase() + frequency.slice(1),
              }))}
            />
            <NumberStepper
              label="Every"
              before="Every"
              unit={plural(PERIODS[draft.frequency], draft.interval)}
              value={draft.interval}
              onChange={(interval) => onChange({ interval })}
              min={1}
              max={999}
            />
          </div>
          <CalendarRule id={id} draft={draft} onChange={onChange} />
        </>
      )}
      {next && (
        <p className="-mt-2 text-muted-foreground text-xs">
          Next on <time dateTime={next}>{fullDate(next)}</time>
        </p>
      )}
    </div>
  );
}

/** The common intervals as pills, and Other for a number and a period of one's own. */
function RelativeInterval({
  id,
  draft,
  onChange,
}: {
  id: string;
  draft: ScheduleDraft;
  onChange: (changes: Partial<ScheduleDraft>) => void;
}) {
  const [custom, setCustom] = useState(() => !presetOf(draft));
  return (
    <ChoiceGroup
      legend="Every"
      name={`${id}-every-preset`}
      value={custom ? CUSTOM : intervalKey(draft)}
      // Other has the last row to itself.
      optionsClassName="grid grid-cols-3 gap-1.5 [&>label]:px-1 [&>label:last-child]:col-span-3"
      onChange={(value) => {
        const preset = INTERVALS.find((each) => intervalKey(each) === value);
        setCustom(!preset);
        if (preset) onChange({ every: preset.every, unit: preset.unit });
      }}
      options={[
        ...INTERVALS.map((each) => ({
          value: intervalKey(each),
          label: each.every === '1' ? `1 ${each.unit}` : `${each.every} ${each.unit}s`,
          name: each.every === '1' ? `Every ${each.unit}` : `Every ${each.every} ${each.unit}s`,
        })),
        { value: CUSTOM, label: 'Other', name: 'Other interval' },
      ]}
      below={
        <Reveal shown={custom}>
          <div className="flex flex-col gap-1.5 pt-0.5">
            <NumberStepper
              label="Every"
              before="Every"
              unit={plural(draft.unit, draft.every)}
              value={draft.every}
              onChange={(every) => onChange({ every })}
              min={1}
              max={999}
            />
            <ChoiceGroup<ScheduleDraft['unit']>
              legend="Period"
              hideLegend
              name={`${id}-unit`}
              value={draft.unit}
              onChange={(unit) => onChange({ unit })}
              options={(['day', 'week', 'month'] as const).map((unit) => ({
                value: unit,
                label: `${unit.charAt(0).toUpperCase()}${unit.slice(1)}s`,
              }))}
            />
          </div>
        </Reveal>
      }
    />
  );
}

/** A usage tracker's count: the common ones as pills, and Other for any. */
function UseCount({
  id,
  draft,
  onChange,
}: {
  id: string;
  draft: ScheduleDraft;
  onChange: (changes: Partial<ScheduleDraft>) => void;
}) {
  const preset = (USE_COUNTS as readonly string[]).includes(draft.uses.trim());
  const [custom, setCustom] = useState(() => !preset);
  return (
    <ChoiceGroup
      legend="Due again after"
      name={`${id}-uses-preset`}
      value={custom ? CUSTOM : draft.uses.trim()}
      optionsClassName="grid grid-cols-3 gap-1.5 [&>label]:px-1 [&>label:last-child]:col-span-3"
      onChange={(value) => {
        setCustom(value === CUSTOM);
        if (value !== CUSTOM) onChange({ uses: value });
      }}
      options={[
        ...USE_COUNTS.map((count) => ({
          value: count,
          label: `${count} uses`,
          name: `Every ${count} uses`,
        })),
        { value: CUSTOM, label: 'Other', name: 'Other count' },
      ]}
      description="+1 counts a use. Bounce when it is replaced, cleaned or serviced, and the count starts again."
      below={
        <Reveal shown={custom}>
          <div className="pt-0.5">
            <NumberStepper
              label="Uses"
              before="Every"
              unit={plural('use', draft.uses)}
              value={draft.uses}
              onChange={(uses) => onChange({ uses })}
              min={1}
              max={999}
            />
          </div>
        </Reveal>
      }
    />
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
const ordinalChoices: Choice<string>[] = ([1, 2, 3, 4, -1] as const).map((each) => ({
  value: String(each),
  label: each === -1 ? 'Last' : ordinal(each),
  name: `${ORDINAL_NAMES[each].charAt(0).toUpperCase()}${ORDINAL_NAMES[each].slice(1)}`,
}));
const monthChoices: Choice<string>[] = MONTHS_SHORT.map((short, index) => ({
  value: String(index + 1),
  label: short,
  name: MONTHS[index],
}));
const grid7 = 'grid grid-cols-7 gap-1 [&>label]:px-0';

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
          optionsClassName={grid7}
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
              optionsClassName={grid7}
              description="A day past the end of a month falls on its last day."
              onChange={(days) => onChange({ monthDays: days.map(Number) })}
            />
          ) : (
            <div className="flex flex-col gap-1.5">
              <ChoiceGroup
                legend="Which one"
                hideLegend
                name={`${id}-ordinal`}
                value={String(draft.ordinal)}
                onChange={(value) => onChange({ ordinal: Number(value) as Ordinal })}
                options={ordinalChoices}
              />
              <ChoiceGroup
                legend="Weekday"
                hideLegend
                name={`${id}-ordinal-weekday`}
                value={String(draft.ordinalWeekday)}
                optionsClassName={grid7}
                onChange={(value) => onChange({ ordinalWeekday: Number(value) })}
                options={weekdayChoices}
              />
            </div>
          )}
        </div>
      );
    case 'yearly': {
      // A leap year, so February offers the 29th, which falls on the 28th in other years.
      const days = daysInMonth(2000, draft.month);
      return (
        <div className="flex flex-col gap-3">
          <ChoiceGroup
            legend="Month"
            name={`${id}-month`}
            value={String(draft.month)}
            optionsClassName="grid grid-cols-6 gap-1 [&>label]:px-0"
            onChange={(value) => {
              const month = Number(value);
              onChange({ month, day: Math.min(draft.day, daysInMonth(2000, month)) });
            }}
            options={monthChoices}
          />
          <ChoiceGroup
            legend="Day"
            name={`${id}-day`}
            value={String(draft.day)}
            optionsClassName={grid7}
            onChange={(value) => onChange({ day: Number(value) })}
            options={monthDayChoices.slice(0, days)}
          />
        </div>
      );
    }
  }
}

export function LastDoneField({
  id,
  value,
  date,
  today,
  onChange,
  onDateChange,
  scheduled = true,
  counted = false,
}: {
  id: string;
  value: LastDone;
  date: CalendarDate;
  today: CalendarDate;
  onChange: (value: LastDone) => void;
  onDateChange: (date: CalendarDate) => void;
  /** False for a tracker with no schedule, which is never due and so never needs a Bounce. */
  scheduled?: boolean;
  /** A usage tracker, whose uses count from its last Bounce. */
  counted?: boolean;
}) {
  return (
    <ChoiceGroup<LastDone>
      legend={counted ? 'Last bounced' : 'Last done'}
      hideLegend
      name={`${id}-last-done`}
      value={value}
      onChange={onChange}
      options={[
        { value: 'today', label: 'Today' },
        { value: 'past', label: 'Pick a date', name: 'Pick a past date' },
        { value: 'never', label: 'Never', name: 'Unknown / Never' },
      ]}
      description={
        value === 'never'
          ? scheduled
            ? 'It starts in Needs Bounce, with nothing logged.'
            : 'It starts with nothing logged.'
          : value === 'past'
            ? `${counted ? 'Bounced' : 'Done'} on ${fullDate(date)}.`
            : counted
              ? 'Its uses count from then.'
              : undefined
      }
      below={
        <Reveal shown={value === 'past'}>
          <DatePicker
            value={date}
            min={FIRST_CALENDAR_DATE}
            max={today}
            today={today}
            onChange={onDateChange}
            className="mt-1"
          />
        </Reveal>
      }
    />
  );
}

/**
 * The tracker's primary tag, picked by its color, and its other tags from the tree, with
 * New tag in both to make one in place and pick it at once.
 */
export function TagFields({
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

export type SetField = <K extends keyof TrackerDraft>(field: K, value: TrackerDraft[K]) => void;

const DURATIONS = ['1', '5', '15', '30', '60', '120'];

export function EffortFields({
  id,
  draft,
  set,
}: {
  id: string;
  draft: TrackerDraft;
  set: SetField;
}) {
  const preset = draft.durationMinutes === UNSET || DURATIONS.includes(draft.durationMinutes);
  const [custom, setCustom] = useState(!preset);
  return (
    <div className="flex flex-col gap-4">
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
          <Reveal shown={custom}>
            <NumberStepper
              label="Duration in minutes"
              unit="minutes"
              value={draft.durationMinutes}
              onChange={(value) => set('durationMinutes', value)}
              min={1}
              max={1440}
              step={5}
            />
          </Reveal>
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

/** The tags a draft has, in a few words: "Kitchen and 2 more". */
export function tagSummary(draft: TrackerDraft, tags: readonly Tag[]) {
  const primary = draft.primaryTagId ? tagPath(tags, draft.primaryTagId).at(-1) : undefined;
  const others = draft.tagIds.filter((id) => id !== draft.primaryTagId).length;
  if (!primary) return others ? `${others} ${others === 1 ? 'tag' : 'tags'}` : null;
  return others ? `${primary.name} and ${others} more` : primary.name;
}

/** "15 min · Low energy", or null when neither is set. */
export function effortSummary(draft: TrackerDraft) {
  const minutes = Number(draft.durationMinutes);
  const parts = [
    draft.durationMinutes.trim() && Number.isInteger(minutes) && minutes > 0
      ? durationText(minutes)
      : null,
    draft.energy && `${ENERGY_NAMES[draft.energy]} energy`,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}

/** What differs from the defaults in Timing & Severity, or null when nothing does. */
export function timingSummary(draft: TrackerDraft) {
  const calendar = draft.schedule.mode === 'fixed_calendar';
  const counted = draft.schedule.mode === 'usage';
  const lead = (counted ? draft.schedule.useLead : draft.leadDays).trim();
  const parts = [
    lead && (counted ? `Lead ${lead} ${plural('use', lead)}` : `Lead ${lead}d`),
    draft.escalation !== 'standard' && ESCALATION_NAMES[draft.escalation],
    draft.priority !== 'normal' && `${PRIORITY_NAMES[draft.priority]} priority`,
    calendar && (draft.schedule.earlyDays || draft.schedule.lateDays) && 'Windows set',
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}

/**
 * Lead time, escalation and priority, and a calendar schedule's windows, bare: what each means is
 * in the explainer that `help` shows in their place. The fields stay mounted beneath it, so
 * nothing changed is lost, and a field the form finds wrong brings them back (`onHelpEnd`).
 */
export function TimingFields({
  id,
  draft,
  set,
  onScheduleChange,
  calendar,
  help = false,
  onHelpEnd,
}: {
  id: string;
  draft: TrackerDraft;
  set: SetField;
  onScheduleChange: (changes: Partial<ScheduleDraft>) => void;
  calendar: boolean;
  help?: boolean;
  onHelpEnd?: () => void;
}) {
  const reduced = useReducedMotion();
  // A usage tracker comes due by its count, so its lead is in uses.
  const counted = draft.schedule.mode === 'usage';
  return (
    <>
      <AnimatePresence initial={false}>
        {help && (
          <motion.div
            key="help"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, transition: { duration: 0 } }}
            transition={{ duration: reduced ? 0 : 0.15 }}
          >
            <TimingHelp calendar={calendar} counted={counted} />
          </motion.div>
        )}
      </AnimatePresence>
      <motion.div
        hidden={help}
        onInvalidCapture={onHelpEnd}
        initial={false}
        animate={{ opacity: help ? 0 : 1 }}
        transition={{ duration: reduced ? 0 : 0.15 }}
        className="flex flex-col gap-4"
      >
        <OverrideField
          id={`${id}-lead`}
          legend={counted ? 'Lead' : 'Lead time'}
          value={counted ? draft.schedule.useLead : draft.leadDays}
          onChange={(value) =>
            counted ? onScheduleChange({ useLead: value }) : set('leadDays', value)
          }
          min={1}
          max={counted ? 999 : 365}
          inputLabel={counted ? 'Lead in uses' : 'Lead time in days'}
          unit={counted ? 'uses before due' : 'days before due'}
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
              unit="days before due"
            />
            <OverrideField
              id={`${id}-late`}
              legend="Late window"
              value={draft.schedule.lateDays}
              onChange={(lateDays) => onScheduleChange({ lateDays })}
              min={0}
              max={999}
              inputLabel="Late window in days"
              unit="days after due"
            />
          </>
        )}
      </motion.div>
    </>
  );
}

/** Shows the timing explainer in place of the fields, and the fields again. */
export function TimingHelpToggle({
  shown,
  onChange,
  className,
}: {
  shown: boolean;
  onChange: (shown: boolean) => void;
  className?: string;
}) {
  return (
    <IconButton
      type="button"
      label="What these mean"
      aria-pressed={shown}
      className={cn(
        'size-11 shrink-0 [&_svg]:size-5',
        shown && 'bg-foreground/[0.08] text-foreground',
        className,
      )}
      onClick={() => {
        haptics.toggle();
        onChange(!shown);
      }}
    >
      <CircleHelp aria-hidden />
    </IconButton>
  );
}

/** What each of Timing & Severity's fields does, and what it does when left to its default. */
export function TimingHelp({
  calendar,
  counted = false,
}: {
  calendar: boolean;
  /** A usage tracker, which comes due by its count. */
  counted?: boolean;
}) {
  const items: [string, ReactNode][] = [
    counted
      ? [
          'Lead',
          'How many uses before it is due it moves to Coming Up. By default a quarter of its count, and at most 7.',
        ]
      : [
          'Lead time',
          'How many days before it is due it moves to Coming Up. By default a week, or a quarter of the way through a shorter interval.',
        ],
    [
      'Escalation',
      counted
        ? 'How fast it grows urgent with each use past its count: Gentle slowly, Standard at a steady pace, Steep quickly.'
        : 'How fast it grows urgent once overdue: Gentle slowly, Standard at a steady pace, Steep quickly.',
    ],
    ['Priority', 'How much it weighs in Home Freshness and in the order of Needs Bounce.'],
  ];
  if (calendar) {
    items.push(
      [
        'Early window',
        'How many days before a date doing it counts for that date. By default from halfway there, or from the date itself when the last one was not done.',
      ],
      [
        'Late window',
        'How many days after a date doing it still counts for that date before it shows as missed. By default until the next date.',
      ],
    );
  }
  return (
    <dl aria-label="What these mean" className="flex flex-col gap-3 text-sm">
      {items.map(([term, text]) => (
        <div key={term} className="flex flex-col gap-0.5">
          <dt className="font-medium">{term}</dt>
          <dd className="text-muted-foreground">{text}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * What a choice reveals below it, easing open and shut so the fields under it slide rather than
 * jump.
 */
export function Reveal({ shown, children }: { shown: boolean; children: ReactNode }) {
  const reduced = useReducedMotion();
  return (
    <AnimatePresence initial={false}>
      {shown && (
        <motion.div
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={reduced ? { duration: 0 } : springs.pane}
          className="-m-1 overflow-hidden p-1"
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/**
 * A number on a row as wide and tall as the choices above it, with a step down and up either
 * side: the custom value a choice reveals, or a schedule's interval.
 */
export function NumberStepper({
  label,
  before,
  unit,
  value,
  onChange,
  min,
  max,
  step = 1,
}: {
  label: string;
  /** Words before the number, such as "Every". */
  before?: string;
  unit: string;
  value: string;
  onChange: (value: string) => void;
  min: number;
  max: number;
  step?: number;
}) {
  const current = value === '' ? null : Number(value);
  const by = (direction: 1 | -1) => {
    haptics.selection();
    const from = current === null || Number.isNaN(current) ? min - direction * step : current;
    // A step lands on the step's multiples, so 7 goes to 10 rather than 12.
    const next =
      direction > 0 ? Math.floor(from / step) * step + step : Math.ceil(from / step) * step - step;
    onChange(String(Math.min(max, Math.max(min, next))));
  };
  return (
    <div className="mt-0.5 flex h-11 items-center rounded-xl bg-foreground/[0.05]">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={`Fewer ${unit}`}
        disabled={current !== null && current <= min}
        className="size-11 shrink-0 rounded-xl"
        onClick={() => by(-1)}
      >
        <Minus aria-hidden />
      </Button>
      <label className="flex min-w-0 flex-1 items-center justify-center gap-1 text-sm">
        {before && <span className="text-muted-foreground">{before}</span>}
        <input
          type="number"
          inputMode="numeric"
          required
          min={min}
          max={max}
          aria-label={label}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          // As wide as its digits, so the number and its unit read as one.
          style={{ width: `${Math.max(1, value.length) + 1.5}ch` }}
          className="min-w-0 rounded-md bg-transparent py-1 text-center font-medium text-base tabular-nums outline-none [appearance:textfield] placeholder:text-muted-foreground/60 focus-visible:ring-2 focus-visible:ring-ring/70 md:text-sm [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
        />
        <span className="truncate text-muted-foreground">{unit}</span>
      </label>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={`More ${unit}`}
        disabled={current !== null && current >= max}
        className="size-11 shrink-0 rounded-xl"
        onClick={() => by(1)}
      >
        <Plus aria-hidden />
      </Button>
    </div>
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
}: {
  id: string;
  legend: string;
  value: string;
  onChange: (value: string) => void;
  min: number;
  max: number;
  inputLabel: string;
  unit: string;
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
        <Reveal shown={custom}>
          <NumberStepper
            label={inputLabel}
            unit={unit}
            value={value}
            onChange={onChange}
            min={min}
            max={max}
          />
        </Reveal>
      }
    />
  );
}
