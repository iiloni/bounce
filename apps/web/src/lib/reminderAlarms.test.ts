import type { Home } from '@bounce/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { completion, dueReminder, onceReminder, relativeTracker, use } from '@/test/trackers';

const mocks = vi.hoisted(() => ({
  shown: true,
  /** Collections whose rows are still loading, while others show. */
  loading: new Set<string>(),
  shownListeners: new Set<() => void>(),
  resumed: new Set<() => void>(),
}));
vi.mock('@capacitor/app', () => ({
  App: {
    addListener: async (_event: 'resume', listener: () => void) => {
      mocks.resumed.add(listener);
      return { remove: async () => void mocks.resumed.delete(listener) };
    },
  },
}));
vi.mock('./localRows', () => ({
  localRowsShown: (...ids: string[]) => mocks.shown && !ids.some((id) => mocks.loading.has(id)),
  onLocalRowsShown: (listener: () => void) => {
    mocks.shownListeners.add(listener);
    return () => void mocks.shownListeners.delete(listener);
  },
}));
// In memory, as the device's rows.
vi.mock('./collections', async () => {
  const { createCollection, localOnlyCollectionOptions } = await import('@tanstack/react-db');
  const { completionSchema, homeSchema, reminderSchema, trackerSchema, userSettingsSchema } =
    await import('@bounce/shared');
  return {
    homesCollection: createCollection(
      localOnlyCollectionOptions({ id: 'homes', schema: homeSchema, getKey: ({ id }) => id }),
    ),
    trackersCollection: createCollection(
      localOnlyCollectionOptions({ id: 'trackers', schema: trackerSchema, getKey: ({ id }) => id }),
    ),
    completionsCollection: createCollection(
      localOnlyCollectionOptions({
        id: 'completions',
        schema: completionSchema,
        getKey: ({ id }) => id,
      }),
    ),
    remindersCollection: createCollection(
      localOnlyCollectionOptions({
        id: 'reminders',
        schema: reminderSchema,
        getKey: ({ id }) => id,
      }),
    ),
    userSettingsCollection: createCollection(
      localOnlyCollectionOptions({
        id: 'userSettings',
        schema: userSettingsSchema,
        getKey: ({ userId }) => userId,
      }),
    ),
  };
});
const {
  completionsCollection,
  homesCollection,
  remindersCollection,
  trackersCollection,
  userSettingsCollection,
} = await import('./collections');
const { reminderAlarms, watchReminderAlarms } = await import('./reminderAlarms');

const home: Home = {
  id: '00000000-0000-7000-8000-00000000a000',
  timeZone: 'UTC',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};
// Done on Nov 30, so due on Dec 7.
const weekly = relativeTracker('Water the plants', 7);
const done = completion(weekly.id, '2026-11-30');
const dayBefore = dueReminder(weekly.id, { daysBefore: 1, time: '09:00' });
const NOW = new Date('2026-12-03T00:00:00.000Z');

function clear() {
  for (const collection of [
    homesCollection,
    trackersCollection,
    completionsCollection,
    remindersCollection,
    userSettingsCollection,
  ] as const) {
    const keys = [...collection.keys()];
    if (keys.length > 0) collection.delete(keys);
  }
}

beforeEach(() => {
  vi.useFakeTimers({
    now: NOW,
    toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'],
  });
  mocks.shown = true;
  mocks.loading.clear();
  mocks.shownListeners.clear();
  mocks.resumed.clear();
  clear();
});
afterEach(() => vi.useRealTimers());

describe('the alarms a phone sets', () => {
  it('are each reminder’s coming rings, in the words the server would send', () => {
    expect(reminderAlarms(NOW)).toBeNull();
    homesCollection.insert(home);
    trackersCollection.insert(weekly);
    completionsCollection.insert(done);
    remindersCollection.insert(dayBefore);
    expect(reminderAlarms(NOW)).toEqual([
      {
        reminderId: dayBefore.id,
        trackerId: weekly.id,
        title: 'Water the plants',
        rings: [
          {
            at: Date.parse('2026-12-06T09:00:00.000Z'),
            body: 'Due tomorrow',
            dueOn: '2026-12-07',
            satisfies: true,
          },
        ],
      },
    ]);
  });

  it('keep a reminder with nothing left to ring, which withdraws its notification', () => {
    homesCollection.insert(home);
    trackersCollection.insert(weekly);
    const passed = onceReminder(weekly.id, '2026-12-01T09:00', '2026-11-30');
    remindersCollection.insert(passed);
    expect(reminderAlarms(NOW)).toEqual([
      { reminderId: passed.id, trackerId: weekly.id, title: 'Water the plants', rings: [] },
    ]);
  });

  it('leave out deleted trackers and reminders whose tracker is not here', () => {
    homesCollection.insert(home);
    const deleted = relativeTracker('Old', 7, { deletedAt: '2026-12-01T00:00:00.000Z' });
    trackersCollection.insert(deleted);
    remindersCollection.insert(dueReminder(deleted.id, { daysBefore: 0, time: '09:00' }));
    remindersCollection.insert(dueReminder(weekly.id, { daysBefore: 0, time: '09:00' }));
    expect(reminderAlarms(NOW)).toEqual([]);
  });
});

describe('telling the phone', () => {
  const told = vi.fn<(alarms: unknown) => Promise<boolean>>();
  beforeEach(() => {
    told.mockReset();
    told.mockResolvedValue(true);
  });
  // biome-ignore lint/suspicious/noExplicitAny: what the phone was told, as the tests read it.
  const last = (): any => told.mock.lastCall?.[0];

  it('waits for the device’s rows, then says once things settle', async () => {
    mocks.shown = false;
    homesCollection.insert(home);
    trackersCollection.insert(weekly);
    remindersCollection.insert(dayBefore);
    const { stop } = watchReminderAlarms(told);
    await vi.advanceTimersByTimeAsync(1000);
    expect(told).not.toHaveBeenCalled();
    mocks.shown = true;
    for (const listener of mocks.shownListeners) listener();
    await vi.advanceTimersByTimeAsync(300);
    expect(told).toHaveBeenCalledOnce();
    // The rows as the device kept them vouch for nothing yet.
    expect(last()).toMatchObject({ complete: true, changed: [] });
    expect(last().alarms).toHaveLength(1);
    stop();
  });

  it('says a reminder taken away at once, as gone', async () => {
    homesCollection.insert(home);
    trackersCollection.insert(weekly);
    remindersCollection.insert(dayBefore);
    const { stop } = watchReminderAlarms(told);
    await vi.advanceTimersByTimeAsync(300);
    remindersCollection.delete(dayBefore.id);
    await vi.advanceTimersByTimeAsync(300);
    expect(told).toHaveBeenCalledTimes(2);
    expect(last()).toMatchObject({ alarms: [], changed: [dayBefore.id] });
    stop();
  });

  it('vouches for what changed while it watched, and says whether the rows caught up', async () => {
    homesCollection.insert(home);
    trackersCollection.insert(weekly);
    const other = relativeTracker('Change the filter', 30);
    trackersCollection.insert(other);
    const filter = dueReminder(other.id, { daysBefore: 0, time: '09:00' });
    remindersCollection.insert(dayBefore);
    remindersCollection.insert(filter);
    const caughtUp = vi.spyOn(completionsCollection, 'isReady').mockReturnValue(false);
    const { stop } = watchReminderAlarms(told);
    await vi.advanceTimersByTimeAsync(300);
    expect(last()).toMatchObject({ complete: false, changed: [] });

    // A use moves no ring, so it changes no reminder.
    completionsCollection.insert(use(weekly.id, '2026-12-01'));
    await vi.advanceTimersByTimeAsync(300);
    expect(last()).toMatchObject({ complete: false, changed: [] });
    // A completion of the tracker changes its reminders, and only those.
    completionsCollection.insert(done);
    await vi.advanceTimersByTimeAsync(300);
    expect(last()).toMatchObject({ complete: false, changed: [dayBefore.id] });
    // Once the phone has those, only what changed since.
    caughtUp.mockReturnValue(true);
    trackersCollection.update(other.id, (draft) => {
      draft.name = 'Change the water filter';
    });
    await vi.advanceTimersByTimeAsync(300);
    expect(last()).toMatchObject({ complete: true, changed: [filter.id], deleted: [] });
    caughtUp.mockRestore();
    stop();
  });

  it('tells again what the phone did not take', async () => {
    homesCollection.insert(home);
    trackersCollection.insert(weekly);
    remindersCollection.insert(dayBefore);
    const { stop } = watchReminderAlarms(told);
    await vi.advanceTimersByTimeAsync(300);
    await vi.waitFor(() => expect(mocks.resumed.size).toBe(1));
    told.mockResolvedValueOnce(false);
    remindersCollection.update(dayBefore.id, (draft) => {
      if (draft.kind === 'due') draft.time = '10:00';
    });
    await vi.advanceTimersByTimeAsync(300);
    expect(last().changed).toEqual([dayBefore.id]);
    for (const listener of mocks.resumed) listener();
    await vi.advanceTimersByTimeAsync(300);
    expect(last().changed).toEqual([dayBefore.id]);
    for (const listener of mocks.resumed) listener();
    await vi.advanceTimersByTimeAsync(300);
    expect(last().changed).toEqual([]);
    stop();
  });

  it('says which trackers were deleted, until one is restored', async () => {
    homesCollection.insert(home);
    trackersCollection.insert(weekly);
    remindersCollection.insert(dayBefore);
    const { stop } = watchReminderAlarms(told);
    await vi.advanceTimersByTimeAsync(300);
    await vi.waitFor(() => expect(mocks.resumed.size).toBe(1));
    trackersCollection.update(weekly.id, (draft) => {
      draft.deletedAt = '2026-12-03T00:00:00.000Z';
    });
    await vi.advanceTimersByTimeAsync(300);
    expect(last()).toMatchObject({ alarms: [], changed: [dayBefore.id], deleted: [weekly.id] });
    told.mockResolvedValueOnce(false);
    trackersCollection.update(weekly.id, (draft) => {
      draft.deletedAt = null;
    });
    await vi.advanceTimersByTimeAsync(300);
    expect(last()).toMatchObject({ changed: [dayBefore.id], deleted: [] });
    // Not taken, and told again as restored.
    for (const listener of mocks.resumed) listener();
    await vi.advanceTimersByTimeAsync(300);
    expect(last()).toMatchObject({ changed: [dayBefore.id], deleted: [] });
    stop();
  });

  it('vouches for every reminder once the home changes', async () => {
    homesCollection.insert(home);
    trackersCollection.insert(weekly);
    remindersCollection.insert(dayBefore);
    const { stop } = watchReminderAlarms(told);
    await vi.advanceTimersByTimeAsync(300);
    homesCollection.update(home.id, (draft) => {
      draft.timeZone = 'Europe/Berlin';
    });
    await vi.advanceTimersByTimeAsync(300);
    expect(last().changed).toEqual([dayBefore.id]);
    stop();
  });

  it('counts nothing as changed before the device’s rows show', async () => {
    mocks.shown = false;
    homesCollection.insert(home);
    trackersCollection.insert(weekly);
    const { stop } = watchReminderAlarms(told);
    remindersCollection.insert(dayBefore);
    mocks.shown = true;
    for (const listener of mocks.shownListeners) listener();
    await vi.advanceTimersByTimeAsync(300);
    expect(last()).toMatchObject({ changed: [] });
    stop();
  });

  it('counts a change made while other rows still load, once they show', async () => {
    homesCollection.insert(home);
    trackersCollection.insert(weekly);
    remindersCollection.insert(dayBefore);
    mocks.loading.add('reminders');
    const { stop } = watchReminderAlarms(told);
    // Deleted from the catalog, whose trackers show before the reminders do.
    trackersCollection.update(weekly.id, (draft) => {
      draft.deletedAt = '2026-12-03T00:00:00.000Z';
    });
    await vi.advanceTimersByTimeAsync(300);
    expect(told).not.toHaveBeenCalled();
    mocks.loading.clear();
    for (const listener of mocks.shownListeners) listener();
    await vi.advanceTimersByTimeAsync(300);
    expect(last()).toMatchObject({ alarms: [], changed: [dayBefore.id], deleted: [weekly.id] });
    stop();
  });

  it('does not tell a deletion again once the tracker is restored', async () => {
    homesCollection.insert(home);
    trackersCollection.insert(weekly);
    remindersCollection.insert(dayBefore);
    const { stop } = watchReminderAlarms(told);
    await vi.advanceTimersByTimeAsync(300);
    await vi.waitFor(() => expect(mocks.resumed.size).toBe(1));
    let settle: (taken: boolean) => void = () => {};
    told.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          settle = resolve;
        }),
    );
    trackersCollection.update(weekly.id, (draft) => {
      draft.deletedAt = '2026-12-03T00:00:00.000Z';
    });
    await vi.advanceTimersByTimeAsync(300);
    expect(last()).toMatchObject({ deleted: [weekly.id] });
    // Restored, and that is told, before the phone turns the deletion down.
    trackersCollection.update(weekly.id, (draft) => {
      draft.deletedAt = null;
    });
    await vi.advanceTimersByTimeAsync(300);
    settle(false);
    await vi.advanceTimersByTimeAsync(0);
    for (const listener of mocks.resumed) listener();
    await vi.advanceTimersByTimeAsync(300);
    expect(last()).toMatchObject({ changed: [dayBefore.id], deleted: [] });
    stop();
  });

  it('says them at once when asked, as for a change made here', () => {
    homesCollection.insert(home);
    const { refresh, stop } = watchReminderAlarms(told);
    refresh();
    expect(told).toHaveBeenCalledOnce();
    stop();
  });

  it('vouches for what a refresh names, as a Bounce taken from a notification', () => {
    homesCollection.insert(home);
    trackersCollection.insert(weekly);
    remindersCollection.insert(dayBefore);
    const other = dueReminder(weekly.id, { daysBefore: 0, time: '18:00' });
    remindersCollection.insert(other);
    const { refresh, stop } = watchReminderAlarms(told);
    refresh({ trackers: [weekly.id] });
    expect(new Set(last().changed)).toEqual(new Set([dayBefore.id, other.id]));
    refresh({ reminders: [other.id] });
    expect(last().changed).toEqual([other.id]);
    stop();
  });

  it('gives the home’s zone and the user’s snooze length, and says them again when it changes', async () => {
    homesCollection.insert(home);
    const { stop } = watchReminderAlarms(told);
    await vi.advanceTimersByTimeAsync(300);
    expect(last()).toMatchObject({ timeZone: 'UTC', snoozeMinutes: 30 });
    userSettingsCollection.insert({
      userId: 'ada',
      showHomeFreshness: true,
      sound: true,
      snoozeMinutes: 15,
      reminderTimes: null,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    });
    await vi.advanceTimersByTimeAsync(300);
    expect(told).toHaveBeenCalledTimes(2);
    expect(last()).toMatchObject({ snoozeMinutes: 15 });
    // A length this device does not offer reads as the default.
    userSettingsCollection.update('ada', (draft) => {
      draft.snoozeMinutes = 45;
    });
    await vi.advanceTimersByTimeAsync(300);
    expect(last()).toMatchObject({ snoozeMinutes: 30 });
    stop();
  });

  it('looks again when the app comes back, and stops listening when told', async () => {
    homesCollection.insert(home);
    trackersCollection.insert(weekly);
    remindersCollection.insert(dayBefore);
    const { stop } = watchReminderAlarms(told);
    await vi.advanceTimersByTimeAsync(300);
    await vi.waitFor(() => expect(mocks.resumed.size).toBe(1));
    for (const listener of mocks.resumed) listener();
    await vi.advanceTimersByTimeAsync(300);
    expect(told).toHaveBeenCalledTimes(2);
    stop();
    remindersCollection.delete(dayBefore.id);
    await vi.advanceTimersByTimeAsync(1000);
    expect(told).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => expect(mocks.resumed.size).toBe(0));
    expect(mocks.shownListeners.size).toBe(0);
  });
});
