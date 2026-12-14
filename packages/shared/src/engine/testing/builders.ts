import {
  type CompletionChange,
  type CompletionTarget,
  type EngineCompletion,
  recomputeCompletions,
} from '../completions';
import type { CalendarDate } from '../dates';
import type { EngineTracker, FixedCalendarSchedule, RelativeSchedule } from '../schedule';

/** Short ways to write trackers and histories in tests. */

type Settings = Partial<Pick<EngineTracker, 'leadDays' | 'escalation'>>;
type CalendarSettings = Partial<
  Pick<FixedCalendarSchedule, 'interval' | 'anchor' | 'startsOn' | 'earlyDays' | 'lateDays'>
>;

export function tracker(
  schedule: RelativeSchedule | FixedCalendarSchedule,
  settings: Settings = {},
): EngineTracker {
  const rest = { leadDays: null, escalation: 'standard' as const, ...settings };
  return 'frequency' in schedule
    ? { scheduleType: 'fixed_calendar', schedule, ...rest }
    : { scheduleType: 'relative', schedule, ...rest };
}

export const every = (count: number, unit: RelativeSchedule['unit'], settings?: Settings) =>
  tracker({ every: count, unit }, settings);

/** A tracker due after so many uses, with its lead in uses when given. */
export const usage = (
  count: number,
  settings: Settings = {},
  lead: number | null = null,
): EngineTracker => ({
  scheduleType: 'usage',
  schedule: { every: count, lead },
  leadDays: null,
  escalation: 'standard',
  ...settings,
});

/** A use on a date, at noon UTC unless told otherwise. */
export const used = (completedOn: CalendarDate, fields: RowFields = {}): EngineCompletion => ({
  ...row(completedOn, null, fields),
  id: fields.id ?? `use-${completedOn}-${fields.completedAt?.toISOString() ?? ''}`,
  kind: 'use',
});

/** A tracker with no schedule, which is only logged. */
export const unscheduled = (settings: Settings = {}): EngineTracker => ({
  scheduleType: 'none',
  schedule: {},
  leadDays: null,
  escalation: 'standard',
  ...settings,
});

const calendarFields = {
  interval: 1,
  anchor: '2026-01-01',
  startsOn: '2026-01-01',
  earlyDays: null,
  lateDays: null,
};

export const daily = (fields: CalendarSettings = {}): FixedCalendarSchedule => ({
  frequency: 'daily',
  ...calendarFields,
  ...fields,
});

export const weekly = (
  weekdays: number[],
  fields: CalendarSettings = {},
): FixedCalendarSchedule => ({ frequency: 'weekly', ...calendarFields, ...fields, weekdays });

export const monthly = (
  monthDays: number[],
  fields: CalendarSettings = {},
): FixedCalendarSchedule => ({ frequency: 'monthly', ...calendarFields, ...fields, monthDays });

export const nthWeekday = (
  ordinal: 1 | 2 | 3 | 4 | -1,
  weekday: number,
  fields: CalendarSettings = {},
): FixedCalendarSchedule => ({
  frequency: 'monthly',
  ...calendarFields,
  ...fields,
  weekdayOfMonth: { ordinal, weekday },
});

export const yearly = (anchor: CalendarDate, fields: CalendarSettings = {}) =>
  ({ frequency: 'yearly', ...calendarFields, ...fields, anchor }) satisfies FixedCalendarSchedule;

type RowFields = Partial<Pick<EngineCompletion, 'id' | 'completedAt' | 'initial'>>;

/** A stored completion, at noon UTC on its date unless told otherwise. */
export function row(
  completedOn: CalendarDate,
  target: CalendarDate | null | CompletionTarget = null,
  fields: RowFields = {},
): EngineCompletion {
  return {
    id: completedOn,
    completedOn,
    completedAt: new Date(`${completedOn}T12:00:00Z`),
    initial: false,
    ...(typeof target === 'object' && target !== null
      ? target
      : { dueOn: target, outsideWindow: false }),
    ...fields,
  };
}

/** A history after a change, as the server leaves it. */
export function apply(
  to: EngineTracker,
  rows: readonly EngineCompletion[],
  change: CompletionChange,
): EngineCompletion[] {
  const { own, others } = recomputeCompletions(to, rows, change);
  const targets = new Map(others.map((other) => [other.id, other]));
  const result = rows.map((existing) => ({ ...existing, ...targets.get(existing.id) }));
  if (change.type === 'remove') return result.filter(({ id }) => id !== change.id);
  if (change.type === 'add' || change.type === 'restore') {
    return [...result, { ...change.completion, ...own! }];
  }
  const { id, completedOn, completedAt } = change;
  return result.map((existing) =>
    existing.id === id ? { ...existing, completedOn, completedAt, ...own! } : existing,
  );
}

/** A history after a tap on a date. */
export function log(
  to: EngineTracker,
  rows: readonly EngineCompletion[],
  completedOn: CalendarDate,
  fields: RowFields = {},
): EngineCompletion[] {
  const { dueOn: _, outsideWindow: __, ...completion } = row(completedOn, null, fields);
  return apply(to, rows, { type: 'add', completion });
}

/** A history without one of its completions, and how to undo that: it returns as `newId`. */
export function remove(to: EngineTracker, rows: readonly EngineCompletion[], id: string) {
  const { removed } = recomputeCompletions(to, rows, { type: 'remove', id });
  const { dueOn: _, outsideWindow: __, ...entry } = rows.find((each) => each.id === id)!;
  return {
    rows: apply(to, rows, { type: 'remove', id }),
    restore: (after: EngineTracker, now: readonly EngineCompletion[], newId: string) =>
      apply(after, now, {
        type: 'restore',
        completion: { ...entry, id: newId },
        removed: removed!,
      }),
  };
}

/** A history of taps that arrived in the order given. */
export const logAll = (to: EngineTracker, dates: readonly CalendarDate[]) =>
  dates.reduce<EngineCompletion[]>((rows, date) => log(to, rows, date), []);

/** The targets of a history, by id. */
export const targets = (rows: readonly EngineCompletion[]) =>
  Object.fromEntries(
    rows.map(({ id, dueOn, outsideWindow }) => [id, outsideWindow ? `${dueOn}!` : dueOn]),
  );
