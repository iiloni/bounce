import { type Completion, type ReminderAlarm, reminderAlarm } from '@bounce/shared';
import { App } from '@capacitor/app';
import {
  completionsCollection,
  homesCollection,
  remindersCollection,
  trackersCollection,
} from './collections';
import { localRowsShown, onLocalRowsShown } from './localRows';
import { engineReminder } from './reminderText';

/**
 * The Android app's alarms for this page's account (ADR 0007), worked out from the rows on the
 * device as the server works out its own: every reminder on a tracker that is not deleted, with
 * its coming rings. This file opens the account's data, so only `nativeReminders` loads it, once
 * the page is the signed-in app's.
 */

const SOURCES = ['homes', 'trackers', 'completions', 'reminders'];

/**
 * How long the last alarms stay with the phone after the list empties. A reconnect that fetches
 * a shape again empties it a moment before its rows return, and the phone would drop every
 * alarm, and withdraw every notification, in between.
 */
export const RESET_HOLD_MS = 5000;
const SETTLE_MS = 250;

/** The alarms, or null until the home is on the device. */
export function reminderAlarms(now: Date): ReminderAlarm[] | null {
  const [home] = homesCollection.values();
  if (!home) return null;
  const byTracker = new Map<string, Completion[]>();
  for (const completion of completionsCollection.values()) {
    const list = byTracker.get(completion.trackerId);
    if (list) list.push(completion);
    else byTracker.set(completion.trackerId, [completion]);
  }
  return [...remindersCollection.values()].flatMap((row) => {
    const tracker = trackersCollection.get(row.trackerId);
    if (!tracker || tracker.deletedAt !== null) return [];
    const completions = (byTracker.get(tracker.id) ?? []).map((completion) => ({
      ...completion,
      createdAt: new Date(completion.createdAt),
    }));
    try {
      const context = { tracker, deleted: false, completions, timeZone: home.timeZone };
      return [reminderAlarm(row, tracker.name, engineReminder(row), context, now)];
    } catch {
      // A zone this device does not know: the server's refresh and check still have it.
      return [];
    }
  });
}

/**
 * Calls back with the alarms whenever what they depend on changes, and when the app returns, by
 * which time rings may have passed. Nothing is said until the device's rows show, and an empty
 * list only once it has stayed empty for `RESET_HOLD_MS`, also at first: this page has not yet
 * seen what the phone holds.
 */
export function watchReminderAlarms(listener: (alarms: ReminderAlarm[]) => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let recheck: ReturnType<typeof setTimeout> | undefined;
  let last: ReminderAlarm[] | null = null;
  let emptySince: number | null = null;
  const tell = () => {
    timer = undefined;
    if (!localRowsShown(...SOURCES)) return;
    const alarms = reminderAlarms(new Date());
    if (alarms === null) return;
    clearTimeout(recheck);
    if (alarms.length === 0 && (last === null || last.length > 0)) {
      emptySince ??= performance.now();
      const left = RESET_HOLD_MS - (performance.now() - emptySince);
      if (left > 0) {
        recheck = setTimeout(changed, left);
        return;
      }
    }
    emptySince = null;
    last = alarms;
    listener(alarms);
  };
  const changed = () => {
    timer ??= setTimeout(tell, SETTLE_MS);
  };
  const subscriptions = [
    homesCollection,
    trackersCollection,
    completionsCollection,
    remindersCollection,
  ].map((collection) => collection.subscribeChanges(changed));
  const stopShown = onLocalRowsShown(changed);
  const resumed = App.addListener('resume', changed);
  changed();
  return () => {
    clearTimeout(timer);
    clearTimeout(recheck);
    for (const subscription of subscriptions) subscription.unsubscribe();
    stopShown();
    void resumed.then((listener) => listener.remove());
  };
}
