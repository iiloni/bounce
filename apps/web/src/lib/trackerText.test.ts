import type { FixedCalendarSchedule, TrackerState } from '@bounce/shared';
import { describe, expect, it } from 'vitest';
import {
  durationText,
  missedText,
  ordinal,
  relativeDate,
  scheduleText,
  shortDate,
  statusText,
  timingText,
} from './trackerText';

const TODAY = '2026-12-02';
const calendar = {
  interval: 1,
  anchor: '2026-03-04',
  startsOn: '2026-11-01',
  earlyDays: null,
  lateDays: null,
} as const;
const fixed = (schedule: Partial<FixedCalendarSchedule>) =>
  ({
    scheduleType: 'fixed_calendar',
    schedule: { ...calendar, ...schedule } as FixedCalendarSchedule,
  }) as const;

const state = (overrides: Partial<TrackerState>): TrackerState => ({
  phase: 'fresh',
  status: 'fresh',
  lastCompletedOn: null,
  dueOn: null,
  daysUntilDue: null,
  elapsedDays: null,
  intervalDays: null,
  occurrence: null,
  window: null,
  missedOn: null,
  lead: 1,
  severity: 0,
  freshness: null,
  usage: null,
  ...overrides,
});

describe('relative dates', () => {
  it('says how far a date is from today, in days, then weeks, months and years', () => {
    const today = '2026-12-06';
    expect(relativeDate('2026-12-06', today)).toBe('Today');
    expect(relativeDate('2026-12-07', today)).toBe('Tomorrow');
    expect(relativeDate('2026-12-05', today)).toBe('Yesterday');
    expect(relativeDate('2026-12-18', today)).toBe('In 12 days');
    expect(relativeDate('2026-11-21', today)).toBe('2 weeks ago');
    expect(relativeDate('2027-01-10', today)).toBe('In 5 weeks');
    expect(relativeDate('2026-08-06', today)).toBe('4 months ago');
    expect(relativeDate('2029-12-06', today)).toBe('In 3 years');
  });
});

describe('dates', () => {
  it('leaves out this year', () => {
    expect(shortDate('2026-11-08', TODAY)).toBe('Nov 8');
    expect(shortDate('2027-01-01', TODAY)).toBe('Jan 1, 2027');
  });

  it('counts in English', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 31].map(ordinal)).toEqual([
      '1st',
      '2nd',
      '3rd',
      '4th',
      '11th',
      '12th',
      '13th',
      '21st',
      '22nd',
      '23rd',
      '31st',
    ]);
  });
});

describe('schedules', () => {
  it.each([
    [{ scheduleType: 'relative', schedule: { every: 1, unit: 'day' } }, 'Every day'],
    [{ scheduleType: 'relative', schedule: { every: 2, unit: 'week' } }, 'Every 2 weeks'],
    [fixed({ frequency: 'daily', interval: 3 }), 'Every 3 days'],
    [fixed({ frequency: 'weekly', weekdays: [5, 2] }), 'Every week on Tue and Fri'],
    [fixed({ frequency: 'monthly', monthDays: [15, 1] }), 'Every month on the 1st and 15th'],
    [
      fixed({ frequency: 'monthly', interval: 3, weekdayOfMonth: { ordinal: -1, weekday: 5 } }),
      'Every 3 months on the last Friday',
    ],
    [fixed({ frequency: 'yearly' }), 'Every year on Mar 4'],
  ] as const)('reads %j as %s', (schedule, text) => expect(scheduleText(schedule)).toBe(text));
});

describe('status', () => {
  it.each([
    [{ status: 'fresh', daysUntilDue: 19 }, 'In 19d'],
    [{ status: 'comingUp', daysUntilDue: 2 }, 'Due in 2d'],
    [{ status: 'dueToday', daysUntilDue: 0 }, 'Due today'],
    [{ status: 'overdue', daysUntilDue: -3 }, '3d overdue'],
    [{ status: 'missed', daysUntilDue: -8, missedOn: '2026-12-01' }, 'Missed Dec 1'],
    [{ status: 'neverLogged', daysUntilDue: null }, 'Not logged yet'],
  ] as const)('reads %j as %s', (given, text) =>
    expect(statusText({ missedOn: null, elapsedDays: null, ...given }, TODAY)).toBe(text),
  );

  it.each([
    [null, 'Not logged yet'],
    [0, 'Done today'],
    [1, 'Done yesterday'],
    [5, '5d ago'],
  ] as const)('reads a tracker with no schedule %j days on as %s', (elapsedDays, text) =>
    expect(
      statusText({ status: 'unscheduled', daysUntilDue: null, missedOn: null, elapsedDays }, TODAY),
    ).toBe(text),
  );

  it('gives a tracker with no schedule its last date and no due date', () => {
    const none = { scheduleType: 'none', schedule: {} } as const;
    expect(scheduleText(none)).toBe('No schedule');
    const logged = state({ status: 'unscheduled', phase: null, lastCompletedOn: '2026-11-14' });
    expect(timingText(none, logged, TODAY)).toBe('No schedule · Last Nov 14');
    expect(timingText(none, state({ status: 'unscheduled', phase: null }), TODAY)).toBe(
      'No schedule',
    );
  });

  it('pairs elapsed time with the last date, or the rule with the next one', () => {
    const relative = { scheduleType: 'relative', schedule: { every: 14, unit: 'day' } } as const;
    expect(
      timingText(
        relative,
        state({ elapsedDays: 18, intervalDays: 14, lastCompletedOn: '2026-11-14' }),
        TODAY,
      ),
    ).toBe('18d / 14d · Last Nov 14');
    expect(timingText(relative, state({ status: 'neverLogged' }), TODAY)).toBe('Every 14 days');
    expect(
      timingText(
        fixed({ frequency: 'monthly', monthDays: [1] }),
        state({ dueOn: '2027-01-01' }),
        TODAY,
      ),
    ).toBe('Every month on the 1st · Next Jan 1, 2027');
  });

  it('names a miss below the status only when the status does not', () => {
    expect(missedText({ status: 'dueToday', missedOn: '2026-12-01' }, TODAY)).toBe('Missed Dec 1');
    expect(missedText({ status: 'missed', missedOn: '2026-12-01' }, TODAY)).toBeNull();
  });
});

it('reads durations', () => {
  expect([1, 5, 60, 90].map(durationText)).toEqual(['1 min', '5 min', '1 h', '1 h 30 min']);
});
