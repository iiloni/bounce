import { createFileRoute } from '@tanstack/react-router';
import { NotificationSettings } from '@/components/NotificationSettings/NotificationSettings';
import { ReminderSettings } from '@/components/ReminderSettings/ReminderSettings';

export const Route = createFileRoute('/_app/settings/notifications')({
  component: NotificationsPage,
});

/** Whether this device rings, and how reminders behave on every device. */
function NotificationsPage() {
  return (
    <div className="flex flex-col gap-6">
      <NotificationSettings />
      <ReminderSettings />
    </div>
  );
}
