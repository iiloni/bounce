import {
  type Completion,
  DEFAULT_USER_SETTINGS,
  isUse,
  type ReminderAlarm,
  reminderAlarm,
  type SnoozeMinutes,
  snoozeMinutesSchema,
} from '@bounce/shared';
import { App } from '@capacitor/app';
import {
  completionsCollection,
  homesCollection,
  remindersCollection,
  trackersCollection,
  userSettingsCollection,
} from './collections';
import { localRowsShown, onLocalRowsShown } from './localRows';
import { engineReminder } from './reminderText';

/**
 * The Android app's alarms for this page's account (ADR 0007), worked out from the rows on the
 * device as the server works out its own: every reminder on a tracker that is not deleted, with
 * its coming rings. This file opens the account's data, so only `nativeReminders` loads it, once
 * the page is the signed-in app's.
 */

const SOURCES = ['homes', 'trackers', 'completions', 'reminders'] as const;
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
   * The reminders whose rows, or whose tracker's, home's or completions', changed since the phone
   * last took a list, by a change made here or one that reached the page: the alarms vouch for
   * these, and one of them missing from the alarms is gone.
   */
  changed: string[];
  /**
   * The trackers deleted since then: none of their reminders ring, also one this device has no
   * row of, which the phone's refresh brought.
   */
  deleted: string[];
  /** The home's zone, which a notification's Bounce dates its completion in. */
  timeZone: string;
  /** How long a notification's Snooze puts the reminder off: the user's, or the default. */
  snoozeMinutes: SnoozeMinutes;
}

/** What `refresh` says changed besides what the watcher saw, such as a Bounce taken from the phone. */
export interface Changed {
  trackers?: readonly string[];
  reminders?: readonly string[];
}

function snoozeMinutes(): SnoozeMinutes {
  const [settings] = userSettingsCollection.values();
  const parsed = snoozeMinutesSchema.safeParse(settings?.snoozeMinutes);
  return parsed.success ? parsed.data : DEFAULT_USER_SETTINGS.snoozeMinutes;
}

/**
 * Calls back with the alarms whenever what they depend on changes, and when the app returns, by
 * which time rings may have passed. Nothing is said until the device's rows show. `refresh` says
 * them at once, as for a change made here, with what else it names as changed. The listener
 * answers whether the phone took them: what changed is told again until it does.
 */
export function watchReminderAlarms(listener: (alarms: PhoneAlarms) => Promise<boolean>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const shown = () => localRowsShown(...SOURCES);
  // What changed since the phone last took a list; the rows' first showing is not a change. Each
  // collection's changes count once its own rows show, so one made while others still load, as a
  // tracker deleted from the catalog, is told once they have.
  const counts = (collection: (typeof SOURCES)[number]) => localRowsShown(collection);
  const reminders = new Set<string>();
  const trackers = new Set<string>();
  const deleted = new Set<string>();
  let home = false;
  let listed = new Set<string>();

  const tell = () => {
    clearTimeout(timer);
    timer = undefined;
    if (!shown()) return;
    const alarms = reminderAlarms(new Date());
    const [shownHome] = homesCollection.values();
    if (alarms === null || !shownHome) return;
    const ids = new Set(alarms.map(({ reminderId }) => reminderId));
    for (const id of listed) if (!ids.has(id)) reminders.add(id);
    listed = ids;
    const sent = {
      reminders: [...reminders],
      trackers: new Set(trackers),
      deleted: [...deleted],
      home,
    };
    reminders.clear();
    trackers.clear();
    deleted.clear();
    home = false;
    const changed = new Set(sent.reminders);
    for (const row of remindersCollection.values()) {
      if (sent.home || sent.trackers.has(row.trackerId)) changed.add(row.id);
    }
    const complete = [
      homesCollection,
      trackersCollection,
      completionsCollection,
      remindersCollection,
    ].every((collection) => collection.isReady());
    const giveBack = () => {
      // Unless it changed again since, or was restored, which a list told meanwhile may have said.
      for (const id of sent.deleted) {
        const tracker = trackersCollection.get(id);
        if (!trackers.has(id) && (tracker === undefined || tracker.deletedAt !== null)) {
          deleted.add(id);
        }
      }
      for (const id of sent.reminders) reminders.add(id);
      for (const id of sent.trackers) trackers.add(id);
      home ||= sent.home;
    };
    listener({
      alarms,
      complete,
      changed: [...changed],
      deleted: sent.deleted,
      timeZone: shownHome.timeZone,
      snoozeMinutes: snoozeMinutes(),
    }).then((taken) => {
      if (!taken) giveBack();
    }, giveBack);
  };
  const changed = () => {
    timer ??= setTimeout(tell, SETTLE_MS);
  };
  // Without the rows already there, but with every change to them: by default a subscription
  // leaves out the deletion of a row it was never sent.
  const everyChange = { includeInitialState: false } as const;
  const subscriptions = [
    homesCollection.subscribeChanges(() => {
      if (counts('homes')) home = true;
      changed();
    }, everyChange),
    trackersCollection.subscribeChanges((changes) => {
      if (counts('trackers')) {
        for (const { key, type, value } of changes) {
          const id = String(key);
          trackers.add(id);
          if (type === 'delete' || value.deletedAt !== null) deleted.add(id);
          else deleted.delete(id);
        }
      }
      changed();
    }, everyChange),
    completionsCollection.subscribeChanges((changes) => {
      // A use moves no ring, so it never lets this page's rows stand for the phone's alarms.
      if (counts('completions')) {
        for (const { value } of changes) if (!isUse(value)) trackers.add(value.trackerId);
      }
      changed();
    }, everyChange),
    remindersCollection.subscribeChanges((changes) => {
      if (counts('reminders')) for (const { key } of changes) reminders.add(String(key));
      changed();
    }, everyChange),
    // The snooze length goes with the alarms.
    userSettingsCollection.subscribeChanges(changed, everyChange),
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
    refresh: (also: Changed = {}) => {
      for (const id of also.trackers ?? []) trackers.add(id);
      for (const id of also.reminders ?? []) reminders.add(id);
      tell();
    },
    stop: () => {
      clearTimeout(timer);
      for (const subscription of subscriptions) subscription.unsubscribe();
      for (const stopReady of ready) stopReady();
      stopShown();
      void resumed.then((listener) => listener.remove());
    },
  };
}
