import {
  addDays,
  type CalendarDate,
  type CompletionKind,
  type CreateTracker,
  type FixedCalendarSchedule,
  instantInZone,
  type RelativeSchedule,
  type TrackerSchedule,
  weekdayOf,
} from '@bounce/shared';

export interface DemoTracker extends Omit<CreateTracker, 'id' | 'primaryTagId' | 'schedule'> {
  primaryTag: string | null;
  tags: string[];
  schedule: TrackerSchedule['schedule'];
  /** When it was done, earliest first. */
  done: DemoCompletion[];
  deleted: boolean;
}

export interface DemoCompletion {
  completedOn: CalendarDate;
  /** Without one, only the day is known. */
  completedAt: Date | null;
  initial: boolean;
  note: string | null;
  /** A use of a usage tracker, or by default the tracker done. */
  kind?: CompletionKind;
}

export const DEMO_PRIMARY_TAGS = [
  { name: 'Kitchen', icon: 'cooking-pot', color: 'amber' },
  { name: 'Bedroom', icon: 'bed', color: 'violet' },
  { name: 'Car', icon: 'car', color: 'blue' },
] as const;

export const DEMO_TAGS = ['Upstairs', 'Quick', 'Outdoors'] as const;

/**
 * A home to try the app on, as of a day: every schedule type, every phase and status, misses,
 * a tracker that was never logged, one whose history starts with its Last Done entry, usage
 * counters near and past their count, and a deleted one.
 */
export function demoTrackers(today: CalendarDate, zone: string): DemoTracker[] {
  const daysAgo = (days: number) => addDays(today, -days);
  const done = (...ago: number[]): DemoCompletion[] =>
    ago.map((days) => ({
      completedOn: daysAgo(days),
      completedAt: instantInZone(daysAgo(days), '09:30', zone),
      initial: false,
      note: null,
    }));
  const onDay = (days: number, changes: Partial<DemoCompletion> = {}): DemoCompletion => ({
    completedOn: daysAgo(days),
    completedAt: null,
    initial: false,
    note: null,
    ...changes,
  });
  const base = {
    notes: null,
    primaryTag: null,
    tags: [],
    leadDays: null,
    escalation: 'standard',
    priority: 'normal',
    durationMinutes: null,
    energy: null,
    done: [],
    deleted: false,
  } satisfies Partial<DemoTracker>;
  const every = (count: number, unit: RelativeSchedule['unit']) =>
    ({ scheduleType: 'relative', schedule: { every: count, unit } }) as const;
  const calendar = (schedule: FixedCalendarSchedule) =>
    ({ scheduleType: 'fixed_calendar', schedule }) as const;
  const uses = (count: number) => ({ scheduleType: 'usage', schedule: { every: count } }) as const;
  /** Bounced so many days ago, then used on each of the days after it. */
  const counted = (bouncedAgo: number, ...usedAgo: number[]): DemoCompletion[] => [
    ...done(bouncedAgo),
    ...usedAgo.map((days) => ({
      completedOn: daysAgo(days),
      completedAt: instantInZone(daysAgo(days), '07:15', zone),
      initial: false,
      note: null,
      kind: 'use' as const,
    })),
  ];
  /** Every so many weeks, tracked since an occurrence so many days ago. */
  const weeks = (interval: number, firstAgo: number, earlyDays: number | null = null) =>
    calendar({
      frequency: 'weekly',
      interval,
      anchor: daysAgo(firstAgo),
      weekdays: [weekdayOf(daysAgo(firstAgo))],
      startsOn: daysAgo(firstAgo),
      earlyDays,
      lateDays: earlyDays,
    });

  return [
    {
      ...base,
      ...every(14, 'day'),
      name: 'Bed sheets',
      primaryTag: 'Bedroom',
      tags: ['Upstairs'],
      durationMinutes: 20,
      energy: 'medium',
      // Overdue, after being late, early and done twice on one day.
      done: [...done(64, 48, 33, 33), onDay(17, { note: 'The flannel ones' })],
    },
    {
      ...base,
      ...every(90, 'day'),
      name: 'Toothbrush heads',
      tags: ['Upstairs', 'Quick'],
      durationMinutes: 2,
      energy: 'low',
      done: done(183, 90),
    },
    {
      ...base,
      ...every(8, 'day'),
      name: 'Water the plants',
      tags: ['Quick'],
      escalation: 'steep',
      done: done(24, 15, 7),
    },
    {
      ...base,
      ...every(6, 'month'),
      name: 'Refrigerator water filter',
      notes: [
        {
          type: 'paragraph',
          props: {},
          content: [{ type: 'text', text: 'Part 4396841', styles: {} }],
          children: [],
        },
      ],
      primaryTag: 'Kitchen',
      priority: 'high',
      escalation: 'gentle',
      done: [onDay(40, { initial: true })],
    },
    {
      ...base,
      ...every(1, 'month'),
      name: 'Clean the gutters',
      tags: ['Outdoors'],
      priority: 'low',
      energy: 'high',
    },
    {
      ...base,
      scheduleType: 'none',
      schedule: {},
      name: 'Dish sponge',
      primaryTag: 'Kitchen',
      tags: ['Quick'],
      durationMinutes: 1,
      energy: 'low',
      done: done(41, 19, 6),
    },
    {
      ...base,
      ...weeks(1, 32),
      name: 'Recycling bins',
      primaryTag: 'Kitchen',
      tags: ['Outdoors', 'Quick'],
      // The one before last was missed, and the last was a day late.
      done: done(32, 25, 18, 3),
    },
    {
      ...base,
      ...weeks(4, 79),
      name: 'Check the tire pressure',
      primaryTag: 'Car',
      done: done(79, 51, 23),
    },
    {
      ...base,
      ...weeks(4, 76, 3),
      name: 'Descale the kettle',
      primaryTag: 'Kitchen',
      escalation: 'gentle',
      // Missed, and the next one is not open yet.
      done: done(76, 49),
    },
    {
      ...base,
      ...weeks(2, 28),
      name: 'Pay the gardener',
      tags: ['Outdoors'],
      done: done(28, 14),
    },
    {
      ...base,
      ...calendar({
        frequency: 'monthly',
        interval: 1,
        anchor: today,
        startsOn: daysAgo(100),
        earlyDays: null,
        lateDays: null,
        weekdayOfMonth: { ordinal: 1, weekday: 6 },
      }),
      name: 'Test the smoke alarms',
      tags: ['Upstairs'],
      priority: 'high',
      done: done(95, 61, 30),
    },
    {
      ...base,
      ...calendar({
        frequency: 'yearly',
        interval: 1,
        anchor: daysAgo(330),
        startsOn: daysAgo(340),
        earlyDays: null,
        lateDays: null,
      }),
      name: 'Boiler service',
      done: [onDay(331, { note: 'Next time ask about the valve' })],
    },
    {
      ...base,
      ...uses(5),
      name: 'Razor blade',
      tags: ['Upstairs', 'Quick'],
      durationMinutes: 1,
      // One use left.
      done: counted(12, 10, 7, 4, 1),
    },
    {
      ...base,
      ...uses(8),
      name: 'Deep clean the air fryer',
      primaryTag: 'Kitchen',
      durationMinutes: 20,
      energy: 'medium',
      // A use past its count.
      done: counted(30, 27, 24, 21, 17, 14, 10, 7, 5, 2),
    },
    {
      ...base,
      ...every(3, 'month'),
      name: 'Clean the fish tank',
      done: done(200, 120),
      deleted: true,
    },
  ];
}
