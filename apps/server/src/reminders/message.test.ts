import { describe, expect, it } from 'vitest';
import { dueText, reminderMessage } from './message';

describe('a reminder’s notification', () => {
  it.each([
    ['2026-12-01', 'Due today'],
    ['2026-12-02', 'Due tomorrow'],
    ['2026-12-11', 'Due in 10 days'],
    ['2026-11-30', 'Overdue since yesterday'],
    ['2026-11-01', 'Overdue by 30 days'],
    [null, 'Reminder'],
  ])('says when %s is due', (dueOn, text) => expect(dueText(dueOn, '2026-12-01')).toBe(text));

  it('is titled with the tracker, whose id a tap opens', () => {
    const tracker = { id: '019bd4c0-0000-7000-8000-000000000001', name: 'Bed sheets' };
    expect(reminderMessage(tracker, '2026-12-01', '2026-12-01')).toEqual({
      type: 'reminder',
      trackerId: tracker.id,
      title: 'Bed sheets',
      body: 'Due today',
    });
  });
});
