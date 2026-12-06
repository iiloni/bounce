import {
  addDays,
  type CalendarDate,
  type Completion,
  type EngineReminder,
  instantInZone,
  MAX_DAYS_BEFORE,
  REMINDER_GRACE_MS,
  type Reminder,
  type ReminderTimes,
  type Tracker,
  timeInZone,
  trackerState,
} from '@bounce/shared';
import { AlarmClock, Check, Minus, Plus, Trash2 } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { toast } from 'sonner';
import { AnimatedHeight } from '@/components/AnimatedHeight/AnimatedHeight';
import { ChoiceGroup } from '@/components/ChoiceGroup/ChoiceGroup';
import { DatePicker } from '@/components/DatePicker/DatePicker';
import { ManagementSurface } from '@/components/ManagementSurface/ManagementSurface';
import { TimePicker } from '@/components/TimePicker/TimePicker';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { formatTimeOfDay, useHour12 } from '@/lib/clock';
import { haptics } from '@/lib/haptics';
import { askForPushOnReminder } from '@/lib/push';
import {
  addDueReminder,
  addOnceReminder,
  editDueReminder,
  moveOnceReminder,
  removeReminder,
  snoozeReminder,
} from '@/lib/reminders';
import {
  dayText,
  defaultOnceStart,
  onceInZone,
  QUICK_TIMES,
  quickTimes,
  reminderRing,
  ringText,
  snoozeText,
} from '@/lib/reminderText';
import { snoozeMinutesOf, useUserSettings } from '@/lib/userSettings';
import { cn } from '@/lib/utils';

/** What the sheet is for: a new reminder, or one already set. */
export type ReminderRequest = { kind: 'new' } | { kind: 'edit'; reminderId: string };

interface Context {
  tracker: Tracker;
  completions: readonly Completion[];
  /** The home's zone, which every time here is read in. */
  zone: string;
  today: CalendarDate;
  /** The clock, to the minute. */
  now: Date;
}

export interface ReminderSheetProps extends Context {
  request: ReminderRequest | null;
  /** The tracker's reminders, which the one being edited is found among. */
  reminders: readonly Reminder[];
  onClose: () => void;
  /** A reminder was removed, with what it was, to offer Undo. */
  onRemoved?: (reminder: Reminder) => void;
}

/** A reminder set, seen or changed in a sheet over the tracker's detail. */
export function ReminderSheet({
  request,
  reminders,
  onClose,
  onRemoved,
  ...context
}: ReminderSheetProps) {
  const reminder =
    request?.kind === 'edit' ? reminders.find(({ id }) => id === request.reminderId) : undefined;
  const title = request?.kind === 'edit' ? 'Reminder' : 'New reminder';
  return (
    <ManagementSurface open={request !== null} title={title} onClose={onClose}>
      {request?.kind === 'edit' && !reminder ? (
        <p className="pb-1 text-muted-foreground text-sm">This reminder is no longer set.</p>
      ) : (
        request && (
          <ReminderPanel
            key={reminder?.id ?? 'new'}
            {...context}
            reminder={reminder ?? null}
            onDone={onClose}
            onRemoved={onRemoved}
          />
        )
      )}
    </ManagementSurface>
  );
}

type Kind = Reminder['kind'];

interface Draft {
  kind: Kind;
  daysBefore: number;
  /** The `due` reminder's time. */
  dueTime: string;
  repeatDaily: boolean;
  /** The one-off's date and time, on the home's clock. */
  date: CalendarDate;
  onceTime: string;
}

function initialDraft(reminder: Reminder | null, context: Context, times: ReminderTimes): Draft {
  const start = defaultOnceStart(context.today, timeInZone(context.now, context.zone), times);
  const blank: Draft = {
    kind: 'due',
    daysBefore: 0,
    dueTime: times.morning,
    repeatDaily: false,
    date: start.date,
    onceTime: start.time,
  };
  if (!reminder) return blank;
  if (reminder.kind === 'due') {
    const { daysBefore, time, repeatDaily } = reminder;
    return { ...blank, kind: 'due', daysBefore, dueTime: time, repeatDaily };
  }
  const { date, time } = onceInZone(reminder, context.zone);
  return { ...blank, kind: 'once', date, onceTime: time };
}

/** The reminder a draft describes, as the engine reads it, for when it would ring. */
function draftReminder(draft: Draft, reminder: Reminder | null, context: Context): EngineReminder {
  if (draft.kind === 'due') {
    return {
      kind: 'due',
      daysBefore: draft.daysBefore,
      time: draft.dueTime,
      repeatDaily: draft.repeatDaily,
      snoozedFor: null,
      snoozedUntil: null,
      firedAt: reminder?.firedAt ? new Date(reminder.firedAt) : null,
    };
  }
  return {
    kind: 'once',
    localAt: `${draft.date}T${draft.onceTime}`,
    timeZone: context.zone,
    setOn: context.today,
    setAt: context.now,
    snoozedUntil: null,
    firedAt: null,
  };
}

const sameDraft = (a: Draft, b: Draft) =>
  a.kind === b.kind &&
  (a.kind === 'due'
    ? a.daysBefore === b.daysBefore && a.dueTime === b.dueTime && a.repeatDaily === b.repeatDaily
    : a.date === b.date && a.onceTime === b.onceTime);

const DAY_CHOICES = [0, 1, 7] as const;
const CUSTOM = 'custom';

const message = (error: unknown) =>
  error instanceof Error && error.message ? error.message : 'Try again in a moment.';

/**
 * One reminder: before each due date at a time, optionally every day until done, or once at a
 * date and time. Its quick times are the user's (Settings, Notifications); anything else is a
 * custom day or a time on the dial. Above it says when it rings next, as the server will.
 */
export function ReminderPanel({
  reminder,
  onDone,
  onRemoved,
  ...context
}: Context & {
  reminder: Reminder | null;
  onDone: () => void;
  onRemoved?: (reminder: Reminder) => void;
}) {
  // Redraws the times below when the clock setting changes.
  useHour12();
  const { tracker, completions, zone, today, now } = context;
  const settings = useUserSettings();
  const times = quickTimes(settings.reminderTimes);
  const snooze = snoozeMinutesOf(settings.snoozeMinutes);
  const [opened] = useState(() => initialDraft(reminder, context, times));
  const [draft, setDraft] = useState(opened);
  const update = (changes: Partial<Draft>) => setDraft((current) => ({ ...current, ...changes }));
  const quick = Object.values(times);
  const time = draft.kind === 'due' ? draft.dueTime : draft.onceTime;
  const [customTime, setCustomTime] = useState(!quick.includes(time));
  const [customDays, setCustomDays] = useState(
    !(DAY_CHOICES as readonly number[]).includes(draft.daysBefore),
  );
  const tomorrow = addDays(today, 1);
  const [customDate, setCustomDate] = useState(draft.date !== today && draft.date !== tomorrow);
  const setTime = (next: string) =>
    update(draft.kind === 'due' ? { dueTime: next } : { onceTime: next });

  const untouched = reminder !== null && sameDraft(draft, opened);
  const passed = (date: CalendarDate, at: string) =>
    instantInZone(date, at, zone).getTime() < now.getTime() - REMINDER_GRACE_MS;
  // One left as it was set may have rung already; it is moved, not set again.
  const past = draft.kind === 'once' && !untouched && passed(draft.date, draft.onceTime);
  const ring = reminderRing(
    draftReminder(draft, reminder, context),
    tracker,
    completions,
    zone,
    now,
  );
  const state = trackerState(tracker, [...completions], today);
  const snoozedUntil =
    reminder?.snoozedUntil && new Date(reminder.snoozedUntil) > now
      ? new Date(reminder.snoozedUntil)
      : null;
  const summary = past
    ? 'That time has passed'
    : untouched && snoozedUntil
      ? `Snoozed until ${ringText(snoozedUntil, zone, today)}`
      : ring
        ? `Rings ${ringText(ring.at, zone, today)}`
        : draft.kind === 'once'
          ? 'Nothing left to ring for'
          : state.dueOn === null
            ? 'Rings once it has a due date'
            : 'Rings again after the next Bounce';

  // Put off one that has just rung, without setting it again. Not one already put off, which
  // this would bring forward, nor a due one with no due date to name.
  const rang =
    reminder?.firedAt !== null &&
    reminder?.firedAt !== undefined &&
    now.getTime() - new Date(reminder.firedAt).getTime() < 24 * 60 * 60 * 1000;
  const canSnooze =
    reminder !== null &&
    untouched &&
    rang &&
    snoozedUntil === null &&
    (reminder.kind === 'once' || state.dueOn !== null);

  function save(event: FormEvent) {
    event.preventDefault();
    if (past) return;
    if (untouched) {
      onDone();
      return;
    }
    try {
      if (!reminder) {
        // Permission is asked for now, within the tap, the first time a reminder is set.
        askForPushOnReminder()?.catch((error: unknown) => {
          toast.error('Notifications could not be turned on', { description: message(error) });
        });
        if (draft.kind === 'due') {
          const { daysBefore, dueTime, repeatDaily } = draft;
          addDueReminder(tracker.id, { daysBefore, time: dueTime, repeatDaily });
        } else {
          addOnceReminder(tracker.id, `${draft.date}T${draft.onceTime}`, zone);
        }
      } else if (reminder.kind === 'due') {
        editDueReminder(reminder.id, {
          ...(draft.daysBefore !== reminder.daysBefore && { daysBefore: draft.daysBefore }),
          ...(draft.dueTime !== reminder.time && { time: draft.dueTime }),
          ...(draft.repeatDaily !== reminder.repeatDaily && { repeatDaily: draft.repeatDaily }),
        });
      } else {
        moveOnceReminder(reminder.id, `${draft.date}T${draft.onceTime}`, zone);
      }
    } catch (error) {
      toast.error('The reminder was not saved', { description: message(error) });
      return;
    }
    haptics.success();
    onDone();
  }

  function remove() {
    if (!reminder) return;
    haptics.warning();
    removeReminder(reminder.id);
    onRemoved?.(reminder);
    onDone();
  }

  function snoozeNow() {
    if (!reminder) return;
    haptics.success();
    snoozeReminder(
      reminder.id,
      new Date(Date.now() + snooze * 60_000),
      reminder.kind === 'due' ? state.dueOn : null,
    );
    onDone();
  }

  const timeChoice = customTime
    ? CUSTOM
    : (QUICK_TIMES.find(({ key }) => times[key] === time)?.key ?? CUSTOM);

  return (
    <form aria-label="Reminder" onSubmit={save} className="flex flex-col gap-4 pb-1">
      <p
        role="status"
        className={cn('font-medium text-sm', past ? 'text-destructive' : 'text-muted-foreground')}
      >
        {summary}
      </p>

      {/* The kind is fixed once set: the server keeps each its own fields. */}
      {!reminder && (
        <ChoiceGroup<Kind>
          legend="Remind me"
          name="kind"
          value={draft.kind}
          onChange={(kind) => {
            update({ kind });
            const next = kind === 'due' ? draft.dueTime : draft.onceTime;
            setCustomTime(!quick.includes(next));
          }}
          options={[
            { value: 'due', label: 'Before it’s due' },
            { value: 'once', label: 'Just once' },
          ]}
        />
      )}

      {draft.kind === 'due' ? (
        <ChoiceGroup
          legend="Day"
          name="days-before"
          value={customDays ? CUSTOM : String(draft.daysBefore)}
          onChange={(choice) => {
            setCustomDays(choice === CUSTOM);
            if (choice !== CUSTOM) update({ daysBefore: Number(choice) });
          }}
          options={[
            { value: '0', label: 'On the day' },
            { value: '1', label: 'Day before' },
            { value: '7', label: 'Week before' },
            { value: CUSTOM, label: 'Custom', name: 'Custom days before' },
          ]}
          below={
            customDays && (
              <Stepper
                label="Days before"
                value={draft.daysBefore}
                min={0}
                max={MAX_DAYS_BEFORE}
                onChange={(daysBefore) => update({ daysBefore })}
              />
            )
          }
        />
      ) : (
        <ChoiceGroup
          legend="Day"
          name="date"
          value={customDate ? CUSTOM : draft.date === today ? 'today' : 'tomorrow'}
          onChange={(choice) => {
            setCustomDate(choice === CUSTOM);
            if (choice === 'today') update({ date: today });
            if (choice === 'tomorrow') update({ date: tomorrow });
          }}
          options={[
            { value: 'today', label: 'Today' },
            { value: 'tomorrow', label: 'Tomorrow' },
            {
              value: CUSTOM,
              name: 'Custom day',
              label:
                customDate && draft.date !== today && draft.date !== tomorrow ? (
                  <TwoLines top="Custom" bottom={dayText(draft.date, today)} />
                ) : (
                  'Custom'
                ),
            },
          ]}
          below={
            customDate && (
              <DatePicker
                value={draft.date}
                min={today}
                today={today}
                onChange={(date) => update({ date })}
                className="mt-1"
              />
            )
          }
        />
      )}

      <ChoiceGroup
        legend="Time"
        name="time"
        value={timeChoice}
        onChange={(choice) => {
          setCustomTime(choice === CUSTOM);
          if (choice !== CUSTOM) setTime(times[choice as keyof ReminderTimes]);
        }}
        optionsClassName="grid grid-cols-2 sm:grid-cols-4"
        options={[
          ...QUICK_TIMES.map(({ key, label }) => ({
            value: key,
            name: `${label}, ${formatTimeOfDay(times[key])}`,
            label: <TwoLines top={label} bottom={formatTimeOfDay(times[key])} />,
          })),
          {
            value: CUSTOM,
            name: customTime ? `Custom, ${formatTimeOfDay(time)}` : 'Custom time',
            label: <TwoLines top="Custom" bottom={customTime ? formatTimeOfDay(time) : '…'} />,
          },
        ]}
        below={
          <AnimatedHeight anchor="top">
            {customTime && <TimePicker value={time} onChange={setTime} className="pt-2" />}
          </AnimatedHeight>
        }
      />

      {draft.kind === 'due' && (
        // biome-ignore lint/a11y/noLabelWithoutControl: the control is its child.
        <label className="flex min-h-11 items-center gap-3 text-sm">
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="font-medium">Every day until done</span>
            <span className="text-muted-foreground text-xs">
              From its first ring until the tracker is bounced
            </span>
          </span>
          <Switch
            aria-label="Every day until done"
            checked={draft.repeatDaily}
            onCheckedChange={(repeatDaily) => {
              haptics.toggle();
              update({ repeatDaily });
            }}
          />
        </label>
      )}

      <div className="flex gap-2">
        {canSnooze && (
          <Button type="button" variant="outline" className="h-11 flex-1" onClick={snoozeNow}>
            <AlarmClock aria-hidden />
            Snooze {snoozeText(snooze)}
          </Button>
        )}
        <Button type="submit" className="h-11 flex-1" disabled={past}>
          <Check aria-hidden />
          {reminder ? 'Save' : 'Set reminder'}
        </Button>
      </div>
      {reminder && (
        <Button type="button" variant="ghost" className="h-11 text-destructive" onClick={remove}>
          <Trash2 aria-hidden />
          Remove reminder
        </Button>
      )}
    </form>
  );
}

function TwoLines({ top, bottom }: { top: string; bottom: string }) {
  return (
    <span className="flex min-w-0 flex-col py-1 leading-tight">
      <span className="truncate">{top}</span>
      <span className="truncate text-xs opacity-75 tabular-nums">{bottom}</span>
    </span>
  );
}

/** Days before, set by tapping, so it does not bring up the keyboard over the sheet. Catch's. */
function Stepper({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}) {
  const button =
    'flex size-11 items-center justify-center rounded-lg outline-none hover:bg-foreground/[0.08] focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:ring-inset disabled:opacity-40';
  const step = (by: number) => {
    haptics.selection();
    onChange(Math.min(max, Math.max(min, value + by)));
  };
  return (
    <div className="mt-1 flex h-12 items-center gap-1 rounded-xl bg-foreground/[0.05] px-0.5">
      <button
        type="button"
        aria-label={`${label}: fewer`}
        disabled={value <= min}
        onClick={() => step(-1)}
        className={button}
      >
        <Minus className="size-4" aria-hidden />
      </button>
      <output aria-label={label} className="min-w-0 flex-1 truncate text-center text-sm">
        {value === 0 ? (
          'On the due date'
        ) : (
          <>
            <span className="font-medium tabular-nums">{value}</span> {value === 1 ? 'day' : 'days'}{' '}
            before
          </>
        )}
      </output>
      <button
        type="button"
        aria-label={`${label}: more`}
        disabled={value >= max}
        onClick={() => step(1)}
        className={button}
      >
        <Plus className="size-4" aria-hidden />
      </button>
    </div>
  );
}
