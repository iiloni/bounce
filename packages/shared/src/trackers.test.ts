import { describe, expect, it } from 'vitest';
import type { TrackerSchedule } from './engine/schedule';
import {
  createTrackerSchema,
  editedSchedule,
  isSameRule,
  newSchedule,
  notesSchema,
  trackerSchema,
  updateTrackerSchema,
} from './trackers';

const relative = {
  scheduleType: 'relative',
  schedule: { every: 14, unit: 'day' },
} satisfies TrackerSchedule;
const calendar = {
  scheduleType: 'fixed_calendar',
  schedule: {
    frequency: 'monthly',
    interval: 1,
    anchor: '2026-01-01',
    startsOn: '2026-11-01',
    earlyDays: null,
    lateDays: 2,
    monthDays: [1, 15],
  },
} satisfies TrackerSchedule;
const none = { scheduleType: 'none', schedule: {} } satisfies TrackerSchedule;
const fields = {
  name: 'Bed sheets',
  notes: null,
  primaryTagId: null,
  leadDays: null,
  escalation: 'standard',
  priority: 'normal',
  durationMinutes: null,
  energy: null,
} as const;
const id = '01980000-0000-7000-8000-000000000001';
const created = { id, ...fields, ...relative };
const times = {
  deletedAt: null,
  createdAt: '2026-11-30T09:00:00.000Z',
  updatedAt: '2026-11-30T09:00:00.000Z',
};

describe('trackers', () => {
  it.each([relative, calendar, none])(
    'of type $scheduleType are read with their schedule',
    (pair) => {
      const tracker = { id, ...fields, ...pair, ...times };
      expect(trackerSchema.parse(tracker)).toEqual(tracker);
      expect(createTrackerSchema.parse(tracker)).toEqual({ id, ...fields, ...pair });
    },
  );

  it.each([
    [{ scheduleType: 'relative', schedule: calendar.schedule }],
    [{ scheduleType: 'fixed_calendar', schedule: relative.schedule }],
    [{ scheduleType: 'rolling_frequency' }],
    [{ scheduleType: 'none', schedule: relative.schedule }],
    [{ scheduleType: 'none', schedule: null }],
    [{ scheduleType: 'relative', schedule: {} }],
    [{ schedule: null }],
    [{ name: ' ' }],
    [{ name: 'x'.repeat(201) }],
    [{ notes: undefined }],
    [{ primaryTagId: 'kitchen' }],
    [{ leadDays: 366 }],
    [{ leadDays: 1.5 }],
    [{ escalation: 'slow' }],
    [{ priority: 'urgent' }],
    [{ durationMinutes: 0 }],
    [{ durationMinutes: 1441 }],
    [{ energy: 'none' }],
  ])('refuse %j', (changes) => {
    expect(createTrackerSchema.safeParse({ ...created, ...changes }).success).toBe(false);
    expect(trackerSchema.safeParse({ ...created, ...times, ...changes }).success).toBe(false);
  });
});

describe('tracker updates', () => {
  it.each([
    [{ name: 'Sheets' }],
    [{ notes: null }],
    [{ energy: 'low', durationMinutes: null }],
    [{ deleted: true }],
    [{ deleted: false, name: 'Back' }],
    [relative],
    [{ ...calendar, name: 'Bins' }],
    [none],
  ])('carry only the fields given: %j', (changes) => {
    expect(updateTrackerSchema.parse(changes)).toEqual(changes);
  });

  it.each([
    [{}],
    [{ id }],
    [{ createdAt: times.createdAt }],
    [{ deletedAt: times.createdAt }],
    [{ deleted: null }],
    [{ scheduleType: 'relative' }],
    [{ schedule: relative.schedule }],
    [{ ...relative, schedule: calendar.schedule }],
    [{ ...calendar, schedule: relative.schedule }],
    [{ ...calendar, schedule: { ...calendar.schedule, monthDays: [32] } }],
    [{ scheduleType: 'none' }],
    [{ schedule: {} }],
    [{ ...none, schedule: { every: 1 } }],
    [{ ...relative, schedule: {} }],
  ])('refuse %j', (changes) => {
    expect(updateTrackerSchema.safeParse(changes).success).toBe(false);
  });
});

describe('notes', () => {
  it('lose what Postgres cannot store in JSON, however deep, and nothing else', () => {
    const block = (text: string, key = 'text') => ({
      type: 'paragraph',
      props: { level: 2, open: true, none: null },
      content: [{ type: 'text', [key]: text, styles: {} }],
      children: [],
    });
    expect(notesSchema.parse([block('Bolt\u0000s 🔩 \udd29 \ud83d')])).toEqual([
      block('Bolts 🔩 � �'),
    ]);
    expect(notesSchema.parse([block('x', 'te\u0000xt')])).toEqual([block('x')]);
    const plain = [block('Left, then right'), block('')];
    expect(notesSchema.parse(plain)).toEqual(plain);
    expect(notesSchema.parse([])).toEqual([]);
  });

  it.each(['text', [['nested']], [null], {}, 1])('refuse %j', (notes) => {
    expect(notesSchema.safeParse(notes).success).toBe(false);
  });
});

describe('when a schedule starts', () => {
  const today = '2026-11-30';
  const starting = (startsOn: string, changes: object = {}): typeof calendar => ({
    ...calendar,
    schedule: { ...calendar.schedule, ...changes, startsOn },
  });

  it('is the day after a new tracker was last done, or today', () => {
    expect(newSchedule(calendar, '2026-02-28', today)).toEqual(starting('2026-03-01'));
    expect(newSchedule(calendar, today, today)).toEqual(starting('2026-12-01'));
    expect(newSchedule(calendar, null, today)).toEqual(starting(today));
    expect(newSchedule(relative, null, today)).toEqual(relative);
  });

  it('stays when an edit changes only the windows, and is today for a new rule', () => {
    const edited = (changes: object) =>
      editedSchedule(starting('1999-01-01', changes), calendar, today).schedule.startsOn;
    for (const changes of [{}, { lateDays: null }, { earlyDays: 9 }, { monthDays: [15, 1] }]) {
      expect(edited(changes)).toBe(calendar.schedule.startsOn);
    }
    expect(edited({ monthDays: [1, 16] })).toBe(today);
    expect(edited({ interval: 2 })).toBe(today);
    expect(edited({ anchor: '2026-01-02' })).toBe(today);
    const nth = { monthDays: undefined, weekdayOfMonth: { ordinal: 1, weekday: 2 } };
    expect(edited(nth)).toBe(today);
    expect(editedSchedule(calendar, relative, today).schedule.startsOn).toBe(today);
    expect(editedSchedule(relative, calendar, today)).toEqual(relative);
  });

  it('is nothing to a tracker with no schedule, and today for a rule that replaces none', () => {
    expect(newSchedule(none, '2026-02-28', today)).toEqual(none);
    expect(editedSchedule(none, calendar, today)).toEqual(none);
    expect(editedSchedule(calendar, none, today).schedule.startsOn).toBe(today);
    expect(editedSchedule(relative, none, today)).toEqual(relative);
    expect(isSameRule(none, { scheduleType: 'none', schedule: {} })).toBe(true);
    expect(isSameRule(none, relative)).toBe(false);
  });

  it('does not depend on the order in which a rule was written', () => {
    const { frequency, interval, anchor, startsOn, earlyDays, lateDays, monthDays } =
      calendar.schedule;
    const reordered = { monthDays, lateDays, anchor, earlyDays, startsOn, interval, frequency };
    const from = { ...calendar, schedule: reordered };
    expect(editedSchedule(calendar, from, today)).toEqual(calendar);
  });
});

describe('usage counters', () => {
  const usage = { scheduleType: 'usage', schedule: { every: 5 } } satisfies TrackerSchedule;

  it('are read and made with their count', () => {
    const tracker = { id, ...fields, ...usage, ...times };
    expect(trackerSchema.parse(tracker)).toEqual(tracker);
    expect(updateTrackerSchema.parse(usage)).toEqual(usage);
    expect(newSchedule(usage, null, '2026-11-30')).toEqual(usage);
    expect(isSameRule(usage, { scheduleType: 'usage', schedule: { every: 5 } })).toBe(true);
    expect(isSameRule(usage, { scheduleType: 'usage', schedule: { every: 6 } })).toBe(false);
  });

  it.each([[{ every: 0 }], [{ every: 1000 }], [{ every: 2.5 }], [{ every: 5, unit: 'day' }], [{}]])(
    'refuse a count of %j',
    (schedule) => {
      expect(trackerSchema.safeParse({ id, ...fields, ...times, ...usage, schedule }).success).toBe(
        false,
      );
      expect(updateTrackerSchema.safeParse({ scheduleType: 'usage', schedule }).success).toBe(
        false,
      );
    },
  );
});
