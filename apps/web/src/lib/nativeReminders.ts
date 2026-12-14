import {
  API_PROTOCOL_VERSION,
  calendarDateSchema,
  idSchema,
  type ReminderAlarm,
} from '@bounce/shared';
import { Capacitor, type PluginListenerHandle, registerPlugin } from '@capacitor/core';
import { z } from 'zod';
import { getAccounts, getAuthToken, getSignedInUser } from './auth';
import { notificationPath } from './notificationLink';
import { loadPage } from './pageLoad';
import { getServerUrl } from './serverUrl';
import { getPendingWriteIds, subscribeToSyncStatus } from './syncStatus';

/**
 * The Android app rings reminders itself (ADR 0007, `ReminderAlarms.java`): the web app hands
 * the phone each reminder's coming rings, and the phone sets exact alarms for them, so they ring
 * offline, with the app closed and after a restart. It is also given the server and a token, to
 * ask before each ring whether it still stands and to refresh the alarms every hour. It keeps
 * these for every account signed in on the device, so each one's reminders ring whichever is in
 * use. This file opens no account's data: the alarms are worked out in `reminderAlarms.ts`.
 *
 * A notification's Bounce and Snooze work with the app closed: the phone keeps them for the
 * account until the page takes them into its outbox (`notificationActions.ts`) and hands the phone
 * a list worked out with them, which acknowledges them.
 */

const statusSchema = z.object({
  enabled: z.boolean(),
  /** Whether notifications were ever turned on or off here. */
  chosen: z.boolean(),
  permission: z.enum(['granted', 'prompt', 'denied']),
  /** Whether Android lets the app ring at the minute. */
  exact: z.boolean(),
});
const openSchema = z.object({ trackerId: z.uuid(), userId: z.string().min(1) });
const actionSchema = z.object({ userId: z.string().min(1) });
const instantSchema = z.number().int().nonnegative();
const pendingBounceSchema = z.object({ id: idSchema, trackerId: idSchema, at: instantSchema });
const pendingSnoozeSchema = z.object({
  reminderId: idSchema,
  trackerId: idSchema,
  until: instantSchema,
  dueOn: calendarDateSchema.nullable(),
  ringAt: instantSchema,
});
/** What the phone kept of a notification's buttons. One it cannot read stays there. */
const pendingSchema = z.object({
  completions: z.array(z.unknown()),
  snoozes: z.array(z.unknown()),
});
export type PendingBounce = z.infer<typeof pendingBounceSchema>;
export type PendingSnooze = z.infer<typeof pendingSnoozeSchema>;

const plugin = registerPlugin<{
  status(): Promise<unknown>;
  enable(): Promise<unknown>;
  disable(): Promise<unknown>;
  test(): Promise<void>;
  openSettings(options: { page: 'notifications' | 'exact' }): Promise<void>;
  sync(options: {
    account: string;
    label: string;
    server: string;
    token: string;
    protocol: string;
    unsent: boolean;
    alarms: ReminderAlarm[];
    complete: boolean;
    changed: string[];
    deleted: string[];
    timeZone: string;
    snoozeMinutes: number;
    /** The notification Bounces this list was worked out with, by completion id. */
    bounced: string[];
    /** The notification Snoozes this list was worked out with, or put aside. */
    snoozed: { reminderId: string; until: number }[];
  }): Promise<void>;
  pendingActions(options: { account: string }): Promise<unknown>;
  retain(options: { accounts: string[] }): Promise<void>;
  clear(options: { account?: string }): Promise<void>;
  addListener(
    event: 'open' | 'action',
    listener: (event: unknown) => void,
  ): Promise<PluginListenerHandle>;
}>('Reminders');

/** Live reload can serve this page to an APK built before the plugin was registered. */
export const nativeRemindersAvailable = () =>
  Capacitor.getPlatform() === 'android' && Capacitor.isPluginAvailable('Reminders');

export interface NativeStatus {
  state: 'on' | 'off' | 'blocked';
  /** Whether notifications were ever turned on or off here, as a browser asks only once. */
  chosen: boolean;
  /** Whether reminders ring at their minute rather than some minutes late. */
  exact: boolean;
}

// The watcher outlives the sign-out that clears the phone, and would hand the token back.
let cleared = false;

export const nativeReminders = {
  async status(): Promise<NativeStatus> {
    const { enabled, chosen, permission, exact } = statusSchema.parse(await plugin.status());
    const state =
      permission === 'denied' ? 'blocked' : enabled && permission === 'granted' ? 'on' : 'off';
    return { state, chosen, exact };
  },
  /** Asks for permission where Android has not been asked yet. */
  enable: () => plugin.enable(),
  disable: () => plugin.disable(),
  test: () => plugin.test(),
  openSettings: (page: 'notifications' | 'exact') => plugin.openSettings({ page }),
  /**
   * An account signing out: the phone forgets its alarms and token, and withdraws its
   * notifications. Without one, the last account is leaving, and everything goes, with
   * notifications off for whoever signs in next. Nothing more is told to the phone for this
   * page's account until the page loads again.
   */
  async clear(userId: string | undefined) {
    if (!userId || userId === getSignedInUser()?.id) cleared = true;
    if (nativeRemindersAvailable()) await plugin.clear(userId ? { account: userId } : {});
  },
  /** A tapped notification, including the one that launched the app. */
  onOpen(open: (trackerId: string, userId: string) => void) {
    if (!nativeRemindersAvailable()) return () => {};
    const listening = plugin.addListener('open', (event) => {
      const parsed = openSchema.safeParse(event);
      if (parsed.success) open(parsed.data.trackerId, parsed.data.userId);
    });
    return () => void listening.then((listener) => listener.remove());
  },
};

/**
 * Opens the tracker of each notification tapped: here when it is this page's account's, or as
 * another account signed in on the device, with a full load. Returns what stops listening.
 */
export function followNativeNotifications(open: (trackerId: string) => void) {
  return nativeReminders.onOpen((trackerId, userId) => {
    if (userId === getSignedInUser()?.id) open(trackerId);
    else if (getAccounts().some(({ user }) => user.id === userId)) {
      loadPage(notificationPath(userId, trackerId));
    }
  });
}

/**
 * Keeps the phone's alarms for this page's account in step with its reminders while the app
 * runs. Only this account's: the page has only its rows. The others' were handed over when they
 * were last in use, and the phone's hourly refresh keeps them.
 */
export function watchNativeReminders() {
  const user = getSignedInUser();
  if (!nativeRemindersAvailable() || !user) return () => {};
  const failed = (error: unknown) => console.error('Reminders did not reach the phone', error);
  let active = true;
  const current = () => active && !cleared && getSignedInUser()?.id === user.id;
  // Accounts signed out without the phone hearing of it, as by a page closed halfway.
  void plugin.retain({ accounts: getAccounts().map((account) => account.user.id) }).catch(failed);
  let stop = () => {};
  void import('./reminderAlarms')
    .then(({ watchReminderAlarms }) => {
      if (!active) return;
      const unsent = () => getPendingWriteIds().length > 0;
      let wasUnsent = unsent();
      let pending = new Set(getPendingWriteIds());
      // Notification buttons the outbox has, to acknowledge with the next list the phone takes.
      const bounced = new Set<string>();
      const snoozed = new Map<string, number>();
      const watcher = watchReminderAlarms(async (phone) => {
        const { alarms, complete, changed, deleted, timeZone, snoozeMinutes } = phone;
        const token = getAuthToken();
        if (!current() || !token) return false;
        wasUnsent = unsent();
        const acknowledged = { bounced: [...bounced], snoozed: [...snoozed] };
        try {
          await plugin.sync({
            account: user.id,
            label: user.name || user.email,
            server: getServerUrl(),
            token,
            protocol: String(API_PROTOCOL_VERSION),
            // While changes made here wait to be sent, the server's word is older than this
            // list, and the phone neither asks it before ringing nor takes its refresh.
            unsent: wasUnsent,
            alarms,
            complete,
            changed,
            deleted,
            timeZone,
            snoozeMinutes,
            bounced: acknowledged.bounced,
            snoozed: acknowledged.snoozed.map(([reminderId, until]) => ({ reminderId, until })),
          });
          for (const id of acknowledged.bounced) bounced.delete(id);
          for (const [id, until] of acknowledged.snoozed) {
            if (snoozed.get(id) === until) snoozed.delete(id);
          }
          // Rows that arrived since may let the page take what it had to leave.
          void settle().catch(failed);
          return true;
        } catch (error) {
          failed(error);
          return false;
        }
      });
      const actions = import('./notificationActions');
      const taking = new Set<string>();
      /**
       * Takes what the account's notifications did into the outbox, each once, and has the phone
       * acknowledge it with a list worked out after it is stored.
       */
      const settle = async () => {
        if (!current()) return;
        const { settleBounce, settleSnooze, stored } = await actions;
        const kept = pendingSchema.parse(await plugin.pendingActions({ account: user.id }));
        if (!current()) return;
        const take = (
          key: string,
          settled: ReturnType<typeof settleBounce>,
          done: () => void,
          also: { trackers?: string[]; reminders?: string[] },
        ) => {
          if (settled === null) return;
          taking.add(key);
          const written = settled === 'done' ? Promise.resolve() : stored(settled, current);
          void written
            .then(() => {
              if (!current()) return;
              done();
              watcher.refresh(also);
            })
            .catch(failed)
            .finally(() => taking.delete(key));
        };
        for (const given of kept.completions) {
          const parsed = pendingBounceSchema.safeParse(given);
          if (!parsed.success) continue;
          const bounce = parsed.data;
          const key = `bounce:${bounce.id}`;
          if (taking.has(key) || bounced.has(bounce.id)) continue;
          take(key, settleBounce(bounce), () => bounced.add(bounce.id), {
            trackers: [bounce.trackerId],
          });
        }
        for (const given of kept.snoozes) {
          const parsed = pendingSnoozeSchema.safeParse(given);
          if (!parsed.success) continue;
          const snooze = parsed.data;
          const key = `snooze:${snooze.reminderId}:${snooze.until}`;
          if (taking.has(key) || snoozed.get(snooze.reminderId) === snooze.until) continue;
          take(key, settleSnooze(snooze), () => snoozed.set(snooze.reminderId, snooze.until), {
            reminders: [snooze.reminderId],
          });
        }
      };
      // A button tapped while the page is open reaches the outbox without waiting for a resume.
      const acted = plugin.addListener('action', (event) => {
        const parsed = actionSchema.safeParse(event);
        if (parsed.success && parsed.data.userId === user.id) void settle().catch(failed);
      });
      void settle().catch(failed);
      // A change made here is in the rows before it waits to be sent, so the phone hears of
      // both at once, also among others still to send: it must not ring, unasked, what the change
      // took away. So does the last of them sent, after which the server's word counts again.
      const stopFollowing = subscribeToSyncStatus(() => {
        const ids = getPendingWriteIds();
        const made = ids.some((id) => !pending.has(id));
        pending = new Set(ids);
        if (made || unsent() !== wasUnsent) watcher.refresh();
      });
      stop = () => {
        watcher.stop();
        stopFollowing();
        void acted.then((listener) => listener.remove());
      };
    })
    .catch(failed);
  return () => {
    active = false;
    stop();
  };
}
