import {
  type CalendarDate,
  type Energy,
  type Escalation,
  type FixedCalendarSchedule,
  isSameRule,
  monthDayDate,
  type Priority,
  partsOf,
  type RelativeSchedule,
  type Tracker,
  type TrackerSchedule,
  trackerScheduleSchema,
  weekdayOf,
  weekdayOrdinalOf,
} from '@bounce/shared';
import type { TrackerChanges, TrackerEdit } from '@/lib/trackers';

/**
 * What the tracker form holds while it is filled in, and the tracker it makes. Numbers are
 * kept as typed, so a field can be empty on the way to a value; an empty override is the
 * default.
 */

export type ScheduleMode = TrackerSchedule['scheduleType'];
export type Frequency = FixedCalendarSchedule['frequency'];
export type MonthlyBy = 'days' | 'weekday';
export type Ordinal = 1 | 2 | 3 | 4 | -1;
export type LastDone = 'today' | 'past' | 'never';

export interface ScheduleDraft {
  mode: ScheduleMode;
  every: string;
  unit: RelativeSchedule['unit'];
  frequency: Frequency;
  interval: string;
  weekdays: number[];
  monthlyBy: MonthlyBy;
  monthDays: number[];
  ordinal: Ordinal;
  ordinalWeekday: number;
  /** 1 to 12. */
  month: number;
  day: number;
  /** Kept from the schedule being edited, so the same rule stays the same. */
  anchor: CalendarDate | null;
  startsOn: CalendarDate | null;
  earlyDays: string;
  lateDays: string;
  /** A usage tracker's uses before it is due again. */
  uses: string;
  /** A usage tracker's lead in uses, which its schedule holds: `leadDays` is in days. */
  useLead: string;
}

export interface TrackerDraft {
  name: string;
  schedule: ScheduleDraft;
  lastDone: LastDone;
  lastDoneOn: CalendarDate;
  primaryTagId: string | null;
  tagIds: string[];
  durationMinutes: string;
  energy: Energy | null;
  leadDays: string;
  escalation: Escalation;
  priority: Priority;
}

/** A form for a new tracker: every week, done today, and the spec's defaults for the rest. */
export function newDraft(today: CalendarDate): TrackerDraft {
  const { month, dayOfMonth: day } = partsOf(today);
  const weekday = weekdayOf(today);
  return {
    name: '',
    schedule: {
      mode: 'relative',
      every: '1',
      unit: 'week',
      frequency: 'weekly',
      interval: '1',
      weekdays: [weekday],
      monthlyBy: 'days',
      monthDays: [day],
      ordinal: weekdayOrdinalOf(today),
      ordinalWeekday: weekday,
      month,
      day,
      anchor: null,
      startsOn: null,
      earlyDays: '',
      lateDays: '',
      uses: '10',
      useLead: '',
    },
    lastDone: 'today',
    lastDoneOn: today,
    primaryTagId: null,
    tagIds: [],
    durationMinutes: '',
    energy: null,
    leadDays: '',
    escalation: 'standard',
    priority: 'normal',
  };
}

const text = (value: number | null) => (value === null ? '' : String(value));

/** A form holding a tracker as it is, with its tags. */
export function draftOf(tracker: Tracker, tagIds: string[], today: CalendarDate): TrackerDraft {
  const draft = newDraft(today);
  const schedule = { ...draft.schedule };
  if (tracker.scheduleType === 'relative') {
    schedule.mode = 'relative';
    schedule.every = String(tracker.schedule.every);
    schedule.unit = tracker.schedule.unit;
  } else if (tracker.scheduleType === 'none') {
    // The other modes keep the new form's choices, ready for a switch back to a schedule.
    schedule.mode = 'none';
  } else if (tracker.scheduleType === 'usage') {
    schedule.mode = 'usage';
    schedule.uses = String(tracker.schedule.every);
    schedule.useLead = text(tracker.schedule.lead ?? null);
  } else {
    const rule = tracker.schedule;
    schedule.mode = 'fixed_calendar';
    schedule.frequency = rule.frequency;
    schedule.interval = String(rule.interval);
    schedule.anchor = rule.anchor;
    schedule.startsOn = rule.startsOn;
    schedule.earlyDays = text(rule.earlyDays);
    schedule.lateDays = text(rule.lateDays);
    if (rule.frequency === 'weekly') schedule.weekdays = [...rule.weekdays];
    if (rule.frequency === 'monthly' && 'monthDays' in rule) {
      schedule.monthlyBy = 'days';
      schedule.monthDays = [...rule.monthDays];
    }
    if (rule.frequency === 'monthly' && 'weekdayOfMonth' in rule) {
      schedule.monthlyBy = 'weekday';
      schedule.ordinal = rule.weekdayOfMonth.ordinal;
      schedule.ordinalWeekday = rule.weekdayOfMonth.weekday;
    }
    if (rule.frequency === 'yearly') {
      const { month, dayOfMonth } = partsOf(rule.anchor);
      schedule.month = month;
      schedule.day = dayOfMonth;
    }
  }
  return {
    ...draft,
    name: tracker.name,
    schedule,
    primaryTagId: tracker.primaryTagId,
    tagIds,
    durationMinutes: text(tracker.durationMinutes),
    energy: tracker.energy,
    leadDays: text(tracker.leadDays),
    escalation: tracker.escalation,
    priority: tracker.priority,
  };
}

/** A whole number typed into a field, or null when it is not one within the bounds. */
export function wholeNumber(value: string, min: number, max: number): number | null {
  if (!/^\d+$/.test(value.trim())) return null;
  const number = Number(value);
  return number >= min && number <= max ? number : null;
}

/** An override typed into a field: null for the default when it is empty, undefined when wrong. */
function override(value: string, min: number, max: number): number | null | undefined {
  if (value.trim() === '') return null;
  return wholeNumber(value, min, max) ?? undefined;
}

function calendarRule(draft: ScheduleDraft, anchor: CalendarDate, startsOn: CalendarDate) {
  const interval = wholeNumber(draft.interval, 1, 999);
  const earlyDays = override(draft.earlyDays, 0, 999);
  const lateDays = override(draft.lateDays, 0, 999);
  if (interval === null || earlyDays === undefined || lateDays === undefined) return null;
  const fields = { interval, anchor, startsOn, earlyDays, lateDays };
  switch (draft.frequency) {
    case 'daily':
      return { frequency: 'daily', ...fields };
    case 'weekly':
      return { frequency: 'weekly', ...fields, weekdays: draft.weekdays };
    case 'monthly':
      return draft.monthlyBy === 'days'
        ? { frequency: 'monthly', ...fields, monthDays: draft.monthDays }
        : {
            frequency: 'monthly',
            ...fields,
            weekdayOfMonth: { ordinal: draft.ordinal, weekday: draft.ordinalWeekday },
          };
    case 'yearly':
      return {
        frequency: 'yearly',
        ...fields,
        anchor: monthDayDate(draft.month, draft.day, anchor),
      };
  }
}

/**
 * The schedule a form describes, or null while it describes none. A calendar rule counts its
 * intervals from today, unless it is the rule being edited, which keeps its own anchor. When
 * the tracker is saved, `startsOn` is set as the data model says (`lib/trackers.ts`).
 */
export function scheduleOf(
  draft: ScheduleDraft,
  today: CalendarDate,
  editing?: TrackerSchedule,
): TrackerSchedule | null {
  if (draft.mode === 'none') return { scheduleType: 'none', schedule: {} };
  if (draft.mode === 'usage') {
    const every = wholeNumber(draft.uses, 1, 999);
    const lead = override(draft.useLead, 1, 999);
    if (every === null || lead === undefined) return null;
    return { scheduleType: 'usage', schedule: { every, lead } };
  }
  if (draft.mode === 'relative') {
    const every = wholeNumber(draft.every, 1, 999);
    if (every === null) return null;
    const relative = { scheduleType: 'relative', schedule: { every, unit: draft.unit } };
    return trackerScheduleSchema.safeParse(relative).data ?? null;
  }
  const startsOn = draft.startsOn ?? today;
  const parse = (anchor: CalendarDate) => {
    const schedule = calendarRule(draft, anchor, startsOn);
    return schedule
      ? (trackerScheduleSchema.safeParse({ scheduleType: 'fixed_calendar', schedule }).data ?? null)
      : null;
  };
  if (draft.anchor !== null && editing) {
    const kept = parse(draft.anchor);
    if (kept && isSameRule(kept, editing)) return kept;
  }
  return parse(today);
}

/** The fields besides the schedule, or null while one of them is wrong. */
export function fieldsOf(draft: TrackerDraft): TrackerChanges | null {
  const name = draft.name.trim();
  // A lead in days is out of sight with no schedule, and on a usage tracker, whose lead in uses is
  // its schedule's: a wrong one there is the default rather than something to fix.
  const lead = override(draft.leadDays, 1, 365);
  const days = draft.schedule.mode !== 'none' && draft.schedule.mode !== 'usage';
  const leadDays = lead === undefined && !days ? null : lead;
  const durationMinutes = override(draft.durationMinutes, 1, 1440);
  if (!name || name.length > 200 || leadDays === undefined || durationMinutes === undefined) {
    return null;
  }
  return {
    name,
    primaryTagId: draft.primaryTagId,
    leadDays,
    escalation: draft.escalation,
    priority: draft.priority,
    durationMinutes,
    energy: draft.energy,
  };
}

/**
 * Which part of the form holds what keeps a draft from being saved, so the form can show it:
 * a step may be out of sight, or a closed panel.
 */
export function wrongPart(
  draft: TrackerDraft,
  today: CalendarDate,
  editing?: TrackerSchedule,
): 'name' | 'schedule' | 'effort' | 'timing' | null {
  const name = draft.name.trim();
  if (!name || name.length > 200) return 'name';
  const { earlyDays, lateDays, mode, useLead } = draft.schedule;
  if (mode === 'usage' && override(useLead, 1, 999) === undefined) return 'timing';
  const dated = mode === 'relative' || mode === 'fixed_calendar';
  if (dated && override(draft.leadDays, 1, 365) === undefined) return 'timing';
  const calendar = mode === 'fixed_calendar';
  if (calendar && override(earlyDays, 0, 999) === undefined) return 'timing';
  if (calendar && override(lateDays, 0, 999) === undefined) return 'timing';
  if (override(draft.durationMinutes, 1, 1440) === undefined) return 'effort';
  return scheduleOf(draft.schedule, today, editing) ? null : 'schedule';
}

/**
 * What saving a draft of `tracker`, opened as `initial`, changes, or null while the draft is
 * wrong. Only what the draft changed, so a change another device made meanwhile stays.
 */
export function trackerEdit(
  tracker: Tracker,
  initial: TrackerDraft,
  draft: TrackerDraft,
  today: CalendarDate,
): TrackerEdit | null {
  const fields = fieldsOf(draft);
  const schedule = scheduleOf(draft.schedule, today, tracker);
  if (!fields || !schedule) return null;
  const before = fieldsOf(initial) ?? {};
  return {
    changes: Object.fromEntries(
      Object.entries(fields).filter(
        ([field, value]) =>
          JSON.stringify(before[field as keyof typeof before]) !== JSON.stringify(value),
      ),
    ),
    schedule:
      JSON.stringify(draft.schedule) !== JSON.stringify(initial.schedule) ? schedule : undefined,
    tags: {
      added: draft.tagIds.filter((id) => !initial.tagIds.includes(id)),
      removed: initial.tagIds.filter((id) => !draft.tagIds.includes(id)),
    },
  };
}
