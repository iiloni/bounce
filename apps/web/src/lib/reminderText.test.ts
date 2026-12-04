import { DEFAULT_REMINDER_TIMES } from '@bounce/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { completion, dueReminder, onceReminder, relativeTracker } from '@/test/trackers';
import { CLOCK_KEY } from './clock';
import {
  dayText,
  defaultOnceStart,
  dueReminderText,
  engineReminder,
  onceInZone,
  quickTimes,
  reminderRing,
  ringText,
  snoozeText,
} from './reminderText';

const TODAY = '2026-12-03';
afterEach(() => localStorage.clear());

describe('reminder words', () => {
  it('names near dates and writes far ones out', () => {
    expect(dayText(TODAY, TODAY)).toBe('Today');
    expect(dayText('2026-12-04', TODAY)).toBe('Tomorrow');
    expect(dayText('2026-12-02', TODAY)).toBe('Yesterday');
    expect(dayText('2026-12-08', TODAY)).toBe('Tue');
    expect(dayText('2026-12-12', TODAY)).toBe('Dec 12');
  });

  it('writes when it rings on the home’s clock, as the clock setting has it', () => {
    localStorage.setItem(CLOCK_KEY, JSON.stringify('12'));
    // 17:00 in Tokyo is 08:00 UTC.
    expect(ringText(new Date('2026-12-08T08:00:00.000Z'), 'Asia/Tokyo', TODAY)).toBe('Tue 5:00 PM');
    expect(ringText(new Date('2026-12-20T08:00:00.000Z'), 'Asia/Tokyo', TODAY)).toBe(
      'Dec 20, 5:00 PM',
    );
    localStorage.setItem(CLOCK_KEY, JSON.stringify('24'));
    expect(ringText(new Date('2026-12-03T08:00:00.000Z'), 'Asia/Tokyo', TODAY)).toBe('Today 17:00');
  });

  it('says what a due reminder is set to', () => {
    localStorage.setItem(CLOCK_KEY, JSON.stringify('12'));
    expect(dueReminderText({ daysBefore: 0, time: '08:00', repeatDaily: false })).toBe(
      'On the due date, 8:00 AM',
    );
    expect(dueReminderText({ daysBefore: 3, time: '18:30', repeatDaily: true })).toBe(
      '3 days before, 6:30 PM, every day until done',
    );
    expect(dueReminderText({ daysBefore: 1, time: '08:00', repeatDaily: false })).toBe(
      '1 day before, 8:00 AM',
    );
  });

  it('writes the snooze length as Settings offers it', () => {
    expect(snoozeText(15)).toBe('15 min');
    expect(snoozeText(60)).toBe('1 hr');
  });
});

describe('a one-off on the home’s clock', () => {
  it('reads one set in another zone as the home shows it', () => {
    expect(onceInZone({ localAt: '2026-12-05T17:00', timeZone: 'UTC' }, 'UTC')).toEqual({
      date: '2026-12-05',
      time: '17:00',
    });
    expect(onceInZone({ localAt: '2026-12-05T20:00', timeZone: 'UTC' }, 'Asia/Tokyo')).toEqual({
      date: '2026-12-06',
      time: '05:00',
    });
  });

  it('starts a new one at the next quick time, or tomorrow’s first', () => {
    expect(defaultOnceStart(TODAY, '10:00', DEFAULT_REMINDER_TIMES)).toEqual({
      date: TODAY,
      time: '13:00',
    });
    expect(defaultOnceStart(TODAY, '19:00', DEFAULT_REMINDER_TIMES)).toEqual({
      date: '2026-12-04',
      time: '08:00',
    });
    // Whatever order the user's times are in.
    const shuffled = { morning: '20:00', afternoon: '07:00', evening: '12:00' };
    expect(defaultOnceStart(TODAY, '21:00', shuffled)).toEqual({
      date: '2026-12-04',
      time: '07:00',
    });
  });

  it('takes the user’s quick times, or the defaults for times it cannot read', () => {
    const mine = { morning: '06:30', afternoon: '12:00', evening: '21:00' };
    expect(quickTimes(mine)).toEqual(mine);
    expect(quickTimes(null)).toEqual(DEFAULT_REMINDER_TIMES);
    expect(quickTimes({ morning: '6' })).toEqual(DEFAULT_REMINDER_TIMES);
  });
});

describe('when a reminder rings next', () => {
  const sheets = relativeTracker('Bed sheets', 14);
  const now = new Date(`${TODAY}T12:00:00.000Z`);
  const done = [completion(sheets.id, '2026-11-25')];

  it('follows the due date, as the server works it out', () => {
    // Due Dec 9; two days before, at 08:00.
    const due = dueReminder(sheets.id, { daysBefore: 2, time: '08:00' });
    expect(reminderRing(engineReminder(due), sheets, done, 'UTC', now)).toEqual({
      at: new Date('2026-12-07T08:00:00.000Z'),
      dueOn: '2026-12-09',
    });
  });

  it('rings a one-off until a completion cancels it', () => {
    const once = onceReminder(sheets.id, '2026-12-05T17:00', TODAY);
    expect(reminderRing(engineReminder(once), sheets, done, 'UTC', now)?.at).toEqual(
      new Date('2026-12-05T17:00:00.000Z'),
    );
    const bounced = [...done, completion(sheets.id, TODAY)];
    expect(reminderRing(engineReminder(once), sheets, bounced, 'UTC', now)).toBeNull();
  });

  it('shows nothing for a zone this device does not know', () => {
    const once = { ...onceReminder(sheets.id, '2026-12-05T17:00', TODAY), timeZone: 'Mars/Base' };
    expect(reminderRing(engineReminder(once), sheets, done, 'UTC', now)).toBeNull();
  });
});
