import type { CalendarDate, Completion, Reminder, Tracker } from '@bounce/shared';

/** Short ways to write trackers, completions and reminders in the web app's tests. */

let next = 0;
const id = () => `00000000-0000-7000-8000-${String(++next).padStart(12, '0')}`;

const times = {
  deletedAt: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const fields = {
  notes: null,
  primaryTagId: null,
  leadDays: null,
  escalation: 'standard',
  priority: 'normal',
  durationMinutes: null,
  energy: null,
} as const;

type Changes = Partial<Omit<Tracker, 'scheduleType' | 'schedule'>>;

/** A tracker due every `every` days after it was done. */
export function relativeTracker(name: string, every: number, changes: Changes = {}): Tracker {
  return {
    id: id(),
    name,
    scheduleType: 'relative',
    schedule: { every, unit: 'day' },
    ...fields,
    ...times,
    ...changes,
  };
}

/** A tracker with no schedule, which is only logged. */
export function unscheduledTracker(name: string, changes: Changes = {}): Tracker {
  return {
    id: id(),
    name,
    scheduleType: 'none',
    schedule: {},
    ...fields,
    ...times,
    ...changes,
  };
}

/** A tracker due after so many uses, which counts them from its last Bounce. */
export function usageTracker(name: string, every: number, changes: Changes = {}): Tracker {
  return {
    id: id(),
    name,
    scheduleType: 'usage',
    schedule: { every },
    ...fields,
    ...times,
    ...changes,
  };
}

/** A use of a usage tracker on a date. */
export function use(
  trackerId: string,
  completedOn: CalendarDate,
  changes: Partial<Completion> = {},
): Completion {
  return completion(trackerId, completedOn, null, { kind: 'use', ...changes });
}

/** A tracker due on the given days of each month, tracked from `startsOn`. */
export function monthlyTracker(
  name: string,
  monthDays: number[],
  startsOn: CalendarDate,
  changes: Changes = {},
): Tracker {
  return {
    id: id(),
    name,
    scheduleType: 'fixed_calendar',
    schedule: {
      frequency: 'monthly',
      interval: 1,
      anchor: '2026-01-01',
      startsOn,
      earlyDays: null,
      lateDays: null,
      monthDays,
    },
    ...fields,
    ...times,
    ...changes,
  };
}

/** A completion on a date, for what it was judged to be for. */
export function completion(
  trackerId: string,
  completedOn: CalendarDate,
  dueOn: CalendarDate | null = null,
  changes: Partial<Completion> = {},
): Completion {
  return {
    id: id(),
    trackerId,
    completedOn,
    completedAt: `${completedOn}T12:00:00.000Z`,
    timeKnown: true,
    zone: 'UTC',
    dueOn,
    outsideWindow: false,
    initial: false,
    kind: 'complete',
    note: null,
    completedBy: 'user-1',
    createdAt: `${completedOn}T12:00:00.000Z`,
    ...changes,
  };
}

/** A one-off reminder at `localAt` (`YYYY-MM-DDTHH:MM`) in UTC, set on `setOn`. */
export function onceReminder(trackerId: string, localAt: string, setOn: CalendarDate): Reminder {
  return {
    id: id(),
    trackerId,
    userId: 'user-1',
    kind: 'once',
    localAt,
    timeZone: 'UTC',
    setOn,
    setAt: `${setOn}T08:00:00.000Z`,
    snoozedUntil: null,
    snoozedFor: null,
    firedAt: null,
    createdAt: `${setOn}T08:00:00.000Z`,
    updatedAt: `${setOn}T08:00:00.000Z`,
  };
}

/** A `due` reminder of the user's, set at the start of `setOn`. */
export function dueReminder(
  trackerId: string,
  fields: { daysBefore: number; time: string; repeatDaily?: boolean },
  changes: Partial<Extract<Reminder, { kind: 'due' }>> = {},
): Reminder {
  return {
    id: id(),
    trackerId,
    userId: 'user-1',
    kind: 'due',
    repeatDaily: false,
    ...fields,
    snoozedUntil: null,
    snoozedFor: null,
    firedAt: null,
    createdAt: '2026-11-01T08:00:00.000Z',
    updatedAt: '2026-11-01T08:00:00.000Z',
    ...changes,
  };
}

/** Completions grouped by tracker, as `useCompletions` has them. */
export function byTracker(...rows: Completion[]) {
  const groups = new Map<string, Completion[]>();
  for (const row of rows) groups.set(row.trackerId, [...(groups.get(row.trackerId) ?? []), row]);
  return groups;
}
