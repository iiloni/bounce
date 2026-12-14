import { describe, expect, it } from 'vitest';
import type { ReminderContext } from './engine/reminders';
import { every } from './engine/testing/builders';
import { ALARM_RINGS, dueText, reminderAlarm, reminderAlarmSchema } from './reminders';

const ids = {
  id: '019bd4c0-0000-7000-8000-000000000001',
  trackerId: '019bd4c0-0000-7000-8000-000000000002',
};
const at = (iso: string) => new Date(iso);

describe('a reminder’s words', () => {
  it.each([
    ['2026-12-01', 'Due today'],
    ['2026-12-02', 'Due tomorrow'],
    ['2026-12-11', 'Due in 10 days'],
    ['2026-11-30', 'Overdue since yesterday'],
    ['2026-11-01', 'Overdue by 30 days'],
    [null, 'Reminder'],
  ])('say when %s is due', (dueOn, text) => expect(dueText(dueOn, '2026-12-01')).toBe(text));
});

describe('a phone’s alarm for a reminder', () => {
  // Every 14 days, done Nov 1: due Nov 15, in Berlin.
  const context: ReminderContext = {
    tracker: every(14, 'day'),
    deleted: false,
    completions: [{ completedOn: '2026-11-01', dueOn: null, createdAt: at('2026-11-01T12:00Z') }],
    timeZone: 'Europe/Berlin',
  };
  const daily = {
    kind: 'due',
    daysBefore: 1,
    time: '09:00',
    repeatDaily: true,
    snoozedFor: null,
    snoozedUntil: null,
    firedAt: null,
  } as const;

  it('lists its rings with what each says on the day it rings', () => {
    const alarm = reminderAlarm(ids, 'Bed sheets', daily, context, at('2026-11-14T07:00:00Z'));
    expect(reminderAlarmSchema.parse(alarm)).toEqual(alarm);
    expect(alarm).toMatchObject({
      reminderId: ids.id,
      trackerId: ids.trackerId,
      title: 'Bed sheets',
    });
    expect(alarm.rings.slice(0, 3)).toEqual([
      {
        at: at('2026-11-14T08:00:00Z').getTime(),
        body: 'Due tomorrow',
        dueOn: '2026-11-15',
        satisfies: true,
      },
      {
        at: at('2026-11-15T08:00:00Z').getTime(),
        body: 'Due today',
        dueOn: '2026-11-15',
        satisfies: true,
      },
      {
        at: at('2026-11-16T08:00:00Z').getTime(),
        body: 'Overdue since yesterday',
        dueOn: '2026-11-15',
        satisfies: true,
      },
    ]);
    expect(alarm.rings).toHaveLength(ALARM_RINGS);
  });

  it('starts at the ring the server waits for', () => {
    const waiting = at('2026-11-14T08:00:00Z');
    const alarm = reminderAlarm(
      ids,
      'Bed sheets',
      daily,
      context,
      at('2026-11-14T08:05:00Z'),
      waiting,
    );
    expect(alarm.rings[0]?.at).toBe(waiting.getTime());
  });

  it('has no rings when nothing is left to ring for', () => {
    const rang = { ...daily, repeatDaily: false, firedAt: at('2026-11-14T08:00:01Z') };
    expect(
      reminderAlarm(ids, 'Bed sheets', rang, context, at('2026-11-14T09:00:00Z')).rings,
    ).toEqual([]);
  });
});
