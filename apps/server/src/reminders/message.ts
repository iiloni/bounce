import { type CalendarDate, dueText, type PushMessage } from '@bounce/shared';

/** The notification for a reminder. A tap opens its tracker. The phone's alarms say the same. */
export function reminderMessage(
  tracker: { id: string; name: string },
  dueOn: CalendarDate | null,
  today: CalendarDate,
): PushMessage {
  return {
    type: 'reminder',
    trackerId: tracker.id,
    title: tracker.name,
    body: dueText(dueOn, today),
  };
}
