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

/** What the phone is told: the alarms, and how far it can take them over its own. */
export interface PhoneAlarms {
  alarms: ReminderAlarm[];
  /**
   * Every row has caught up with the server since the page opened, so the alarms replace the
   * phone's. Until then the rows are the device's copy, which may be older than what the phone's
   * hourly refresh brought.
   */
  complete: boolean;
  /**
   * The reminders whose rows, or whose tracker's, home's or completions', changed while the page
   * was open, by a change made here or one that reached it: the alarms vouch for these, and one
   * of them missing from the alarms is gone.
   */
  changed: string[];
}

/**
 * Calls back with the alarms whenever what they depend on changes, and when the app returns, by
 * which time rings may have passed. Nothing is said until the device's rows show. `refresh` says
 * them at once, as for a change made here.
 */
export function watchReminderAlarms(listener: (alarms: PhoneAlarms) => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const shown = () => localRowsShown(...SOURCES);
  // What changed since the device's rows showed; their first showing is not a change.
  const reminders = new Set<string>();
  const trackers = new Set<string>();
  let home = false;
  let listed = new Set<string>();
  const gone = new Set<string>();

  const tell = () => {
    clearTimeout(timer);
    timer = undefined;
    if (!shown()) return;
    const alarms = reminderAlarms(new Date());
    if (alarms === null) return;
    const ids = new Set(alarms.map(({ reminderId }) => reminderId));
    for (const id of listed) if (!ids.has(id)) gone.add(id);
    listed = ids;
    const changed = new Set([...reminders, ...gone]);
    for (const row of remindersCollection.values()) {
      if (home || trackers.has(row.trackerId)) changed.add(row.id);
    }
    const complete = [
      homesCollection,
      trackersCollection,
      completionsCollection,
      remindersCollection,
    ].every((collection) => collection.isReady());
    listener({ alarms, complete, changed: [...changed] });
  };
  const changed = () => {
    timer ??= setTimeout(tell, SETTLE_MS);
  };
  // Without the rows already there, but with every change to them: by default a subscription
  // leaves out the deletion of a row it was never sent.
  const everyChange = { includeInitialState: false } as const;
  const subscriptions = [
    homesCollection.subscribeChanges(() => {
      if (shown()) home = true;
      changed();
    }, everyChange),
    trackersCollection.subscribeChanges((changes) => {
      if (shown()) for (const { key } of changes) trackers.add(String(key));
      changed();
    }, everyChange),
    completionsCollection.subscribeChanges((changes) => {
      if (shown()) for (const { value } of changes) trackers.add(value.trackerId);
      changed();
    }, everyChange),
    remindersCollection.subscribeChanges((changes) => {
      if (shown()) for (const { key } of changes) reminders.add(String(key));
      changed();
    }, everyChange),
  ];
  const ready = [
    homesCollection,
    trackersCollection,
    completionsCollection,
    remindersCollection,
  ].map((collection) => collection.onFirstReady(changed));
  const stopShown = onLocalRowsShown(changed);
  const resumed = App.addListener('resume', changed);
  changed();
  return {
    refresh: tell,
    stop: () => {
      clearTimeout(timer);
      for (const subscription of subscriptions) subscription.unsubscribe();
      for (const stopReady of ready) stopReady();
      stopShown();
      void resumed.then((listener) => listener.remove());
    },
  };
}
