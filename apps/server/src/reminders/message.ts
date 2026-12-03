import { type CalendarDate, daysBetween, type PushMessage } from '@bounce/shared';

/** What a reminder says, beside the tracker's name: when the due date it rang for is. */
export function dueText(dueOn: CalendarDate | null, today: CalendarDate) {
  if (dueOn === null) return 'Reminder';
  const days = daysBetween(today, dueOn);
  if (days === 0) return 'Due today';
  if (days === 1) return 'Due tomorrow';
  if (days > 1) return `Due in ${days} days`;
  if (days === -1) return 'Overdue since yesterday';
  return `Overdue by ${-days} days`;
}

/** The notification for a reminder. A tap opens its tracker. */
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
