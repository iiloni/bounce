# Reminders and notifications: where the code is

A map of reminders in the app and on the server, and Web Push. [The index](README.md) says how
paths are shortened.

Decision: [ADR 0007](../decisions/0007-reminders.md). Android's alarms are in
[android.md](../android.md#reminders).

## Web Push

Web Push is Catch's (ADR 0007): `apps/server/src/push` sends it, `/api/push` keeps each user's
browser subscriptions, and `lib/push.ts` subscribes the device for every account signed in on it
and takes an account off as it signs out. The service worker shows a message, wearing the app icon
chosen in Appearance, which `useApplyAppIcon` keeps in the Cache API for it
(`rememberNotificationIcon` in `lib/notifications.ts`, the channel rules in
`lib/appIconChannels.ts`), and a tap opens its account on its tracker's detail, Bounce one tap
away: a new window at `/?account=<id>&tracker=<id>` (`lib/notificationLink.ts`), or a message to a
window already showing the account. The link is the view's own address, which the router reads;
`lib/trackerLinks.ts` hears the message, and `_app.tsx` opens the detail. Settings › Notifications
(`NotificationSettings`) turns notifications on and sends a test.

## Setting reminders

Reminders (ADR 0007) have `/api/reminders`, with snooze, and operations in the web app's
`lib/reminders.ts`. Tracker detail lists a tracker's reminders under its details
(`TrackerReminders`, each a `ReminderChip` saying what it is set to and when it rings next) and
sets, changes, snoozes and removes them, with Undo, in its dock's Reminders panel
(`RemindersPanel`, `ReminderPanel`): before each due date (days before, a quick time or one on the
dial, `TimePicker`, and Every day until done), or just once (Today, Tomorrow or a custom day).
None is on by default. Setting the first one asks for notification permission
(`askForPushOnReminder` in `lib/push.ts`) in a browser never asked; a device that will not ring
says so quietly under the list. When one rings next, and its words, are in `lib/reminderText.ts`,
from the engine, in the home's zone; Pulse's quiet "Reminder Tue 5:00 PM" line uses it too.
Settings › Notifications sets the user's snooze length (`SnoozePicker`, `snoozeMinutes`) and quick
times (`reminderTimes`, `ReminderSettings`), which go with the account through
`lib/userSettings.ts`.

## On the server

The server keeps when each rings next as `fire_at`, never synced, and recomputes it
(`lib/reminders.ts`) in the transaction of every write it depends on, under the tracker's lock.
`apps/server/src/reminders` is the scheduler, which rings them through Web Push. When the server
stops, it moves no more of them on and waits for the notifications already on their way
(`lib/shutdown.ts`, `index.ts`). Its first pass after a start also works out every reminder that waits
for nothing (`rescheduleSilent`), which a restore that was cut off leaves behind.

## On Android

The app has no Web Push. `lib/push.ts` drives `RemindersPlugin` (`lib/nativeReminders.ts`) in its
place, with the rings that `lib/reminderAlarms.ts` works out through the engine's `upcomingRings`,
and `lib/localData.ts` clears an account's. A tap on a notification opens the tracker as its
account (`followNativeNotifications`), and its Bounce and Snooze reach the outbox through
`lib/notificationActions.ts`. [android.md](../android.md#reminders) has the native classes, which
list wins, the check before a ring and how to try it on a phone.
