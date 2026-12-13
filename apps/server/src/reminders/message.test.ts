import { describe, expect, it } from 'vitest';
import { reminderMessage } from './message';

describe('a reminder’s notification', () => {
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
