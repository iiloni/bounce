package org.iloni.bounce;

import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.UserManager;
import android.service.notification.StatusBarNotification;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ThreadLocalRandom;
import java.util.function.Consumer;
import java.util.function.LongSupplier;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The phone's reminders (ADR 0007). The app has no Web Push, so it rings them itself: it keeps
 * the coming rings of every reminder of every account signed in on it, as the web app or the
 * server last gave them, and sets one exact alarm for the soonest. That works offline, with the
 * app closed, and from a restart before the phone is first unlocked. As a ring comes due, the
 * server is asked whether it still stands (`ReminderCheck`).
 *
 * A notification's Bounce and Snooze are kept here too, per account, until the web app has them
 * in its outbox (`pending`, acknowledged with its next list): Bounce silences what it satisfied
 * (`held`), and Snooze rings again (`effective`), offline and with the app closed.
 *
 * The alarms are kept in device protected storage, which the phone can read before it is first
 * unlocked; each account's server and token in credential storage, which it cannot. Every change
 * goes through here, under this class's lock.
 */
final class ReminderAlarms {
    static final String ACTION_RING = "org.iloni.bounce.REMINDER_RING";
    static final String ACTION_OPEN = "org.iloni.bounce.OPEN_TRACKER";
    static final String ACTION_BOUNCE = "org.iloni.bounce.REMINDER_BOUNCE";
    static final String ACTION_SNOOZE = "org.iloni.bounce.REMINDER_SNOOZE";
    static final String REMINDER = "reminderId";
    static final String TRACKER = "trackerId";
    /** Whose reminder it is: the phone rings for every account signed in on it. */
    static final String ACCOUNT = "account";
    /** The ring a notification shows, the due date it rang for, and the account as it was then. */
    static final String RING = "ring";
    static final String DUE_ON = "dueOn";
    /** Whether a Bounce on the day the ring falls on counts for its due date (`AlarmRing`). */
    static final String SATISFIES = "satisfies";
    static final String INCARNATION = "incarnation";
    static final String BODY = "body";

    private static final String PREFERENCES = "reminders";
    private static final String SESSIONS = "reminder-sessions";
    private static final String CHANNEL = "reminders";
    /** Notifications are told apart by their account and reminder, as their tag (`key`). */
    private static final int NOTIFICATION = 0;
    private static final String TEST = "test";
    private static final int REFRESH_JOB = 0xb0c28;
    private static final long REFRESH_MS = 60L * 60 * 1000;

    /** An id as `idSchema` has it, so a garbled one never reaches a request's path. */
    private static final Pattern ID = Pattern.compile(
            "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}"
                    + "|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff");
    /** As `ALARM_RINGS`. */
    private static final int MOST_RINGS = 16;
    /** JavaScript's `Number.MAX_SAFE_INTEGER`, the most an instant from the app can be. */
    private static final double SAFE = 9_007_199_254_740_991d;
    /** A calendar date, as `calendarDateSchema` has it. */
    private static final Pattern DATE = Pattern.compile("\\d{4}-\\d{2}-\\d{2}");
    /** As `DEFAULT_USER_SETTINGS` and `snoozeMinutesSchema`. */
    static final int SNOOZE_MINUTES = 30;
    private static final Set<Integer> SNOOZE_CHOICES = Set.of(15, 30, 60);
    private static final long MINUTE_MS = 60_000L;

    /** The open page, told of a notification's Bounce or Snooze so its outbox takes it at once. */
    static volatile Consumer<String> acted;

    /** The clock, which tests set. */
    static volatile LongSupplier now = System::currentTimeMillis;

    private ReminderAlarms() {}

    /** A ring that has come due, to be asked about and rung. */
    static final class Due {
        final String account;
        /** Whose it is, when the phone rings for more than one account. */
        final String label;
        final String reminderId;
        final String trackerId;
        final String title;
        final String body;
        final long at;
        /** The due date it rings for; null for a one-off. */
        final String dueOn;
        /** A Bounce from it counts for that due date: it is not before the date's window. */
        final boolean satisfies;
        /** The account had changes the server had not taken yet. */
        final boolean unsent;
        /** The account as it was when it came due, and the reminder's alarm then; see `checked`. */
        final long incarnation;
        final long sent;
        final long lists;
        final String seen;

        /** `alarm` is as listed; `rings` also has the snoozes tapped since (`effective`). */
        Due(String account, String label, JSONObject alarm, JSONObject rings, long at, JSONObject entry) {
            this.account = account;
            this.label = label;
            this.reminderId = alarm.optString(REMINDER);
            this.trackerId = alarm.optString(TRACKER);
            this.title = alarm.optString("title", "Reminder");
            this.body = body(rings, at);
            this.at = at;
            this.dueOn = dueOn(rings, at);
            JSONObject ring = ring(rings, at);
            this.satisfies = ring != null && ring.optBoolean(SATISFIES, false);
            // A Snooze the server has not taken yet is the phone's own change, as one in the outbox.
            this.unsent = entry.optBoolean("unsent") || unsentSnooze(entry, reminderId);
            this.incarnation = entry.optLong("incarnation");
            this.sent = entry.optLong("sent");
            this.lists = entry.optLong("lists");
            this.seen = alarm.toString();
        }
    }

    /** What the hourly refresh asks the server with for one account. */
    static final class Snapshot {
        final String account;
        final long revision;
        final JSONObject session;

        Snapshot(String account, long revision, JSONObject session) {
            this.account = account;
            this.revision = revision;
            this.session = session;
        }
    }

    static SharedPreferences preferences(Context context) {
        return context.createDeviceProtectedStorageContext().getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
    }

    /** Null until the phone is first unlocked after a restart. */
    private static SharedPreferences sessions(Context context) {
        UserManager users = context.getSystemService(UserManager.class);
        if (users != null && !users.isUserUnlocked()) return null;
        return context.getSharedPreferences(SESSIONS, Context.MODE_PRIVATE);
    }

    private static JSONObject object(SharedPreferences preferences, String key) {
        try {
            return new JSONObject(preferences.getString(key, "{}"));
        } catch (JSONException unreadable) {
            return new JSONObject();
        }
    }

    private static void put(JSONObject object, String key, Object value) {
        try {
            object.put(key, value);
        } catch (JSONException error) {
            // Only a non-finite number fails, and none is put.
            throw new IllegalStateException(error);
        }
    }

    /**
     * A reminder as the phone tells it apart, for its notification and the rings it gave: two
     * accounts' reminders never share one, whatever their ids.
     */
    static String key(String account, String reminderId) {
        return account + "/" + reminderId;
    }

    /** An alarm as `reminderAlarmSchema` has it, so a garbled answer cannot stand in for one. */
    static boolean valid(JSONObject alarm) {
        if (!id(alarm.opt(REMINDER)) || !id(alarm.opt(TRACKER)) || !(alarm.opt("title") instanceof String)) return false;
        if (!(alarm.opt("rings") instanceof JSONArray)) return false;
        JSONArray rings = alarm.optJSONArray("rings");
        if (rings.length() > MOST_RINGS) return false;
        for (int index = 0; index < rings.length(); index++) {
            JSONObject ring = rings.optJSONObject(index);
            if (ring == null || !(ring.opt("body") instanceof String)) return false;
            // Lists from before rings named their due date have none.
            Object dueOn = ring.opt("dueOn");
            if (dueOn != null && dueOn != JSONObject.NULL && !(dueOn instanceof String && DATE.matcher((String) dueOn).matches())) {
                return false;
            }
            if (ring.has(SATISFIES) && !(ring.opt(SATISFIES) instanceof Boolean)) return false;
            Object at = ring.opt("at");
            if (!(at instanceof Number)) return false;
            double instant = ((Number) at).doubleValue();
            if (instant != Math.rint(instant) || Math.abs(instant) > SAFE) return false;
        }
        return true;
    }

    private static boolean id(Object value) {
        return value instanceof String && ID.matcher((String) value).matches();
    }

    /** A list of alarms, every one of them valid, or null. */
    static JSONArray validList(Object list) {
        if (!(list instanceof JSONArray)) return null;
        JSONArray alarms = (JSONArray) list;
        for (int index = 0; index < alarms.length(); index++) {
            JSONObject alarm = alarms.optJSONObject(index);
            if (alarm == null || !valid(alarm)) return null;
        }
        return alarms;
    }

    static boolean enabled(Context context) {
        return preferences(context).getBoolean("enabled", false);
    }

    /** Whether notifications were ever turned on or off here, as a browser asked for permission. */
    static boolean chosen(Context context) {
        return preferences(context).getBoolean("chosen", false);
    }

    /** Ringing exactly; otherwise Android may ring some minutes late. */
    static boolean exact(Context context) {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.S
                || context.getSystemService(AlarmManager.class).canScheduleExactAlarms();
    }

    static synchronized void setEnabled(Context context, boolean enabled) {
        boolean was = enabled(context);
        preferences(context).edit().putBoolean("enabled", enabled).putBoolean("chosen", true).commit();
        if (!enabled) NotificationManagerCompat.from(context).cancelAll();
        // What came due while they were off is past, as a browser that subscribes is sent no push
        // from before: they ring from now on.
        else if (!was) claim(context, accounts(context));
    }

    /** Every account the phone keeps, by user id: its label, alarms, and whether changes wait. */
    private static JSONObject accounts(Context context) {
        return object(preferences(context), "accounts");
    }

    private static void saveAccounts(Context context, JSONObject accounts) {
        preferences(context).edit().putString("accounts", accounts.toString()).commit();
    }

    private static JSONObject allSessions(SharedPreferences sessions) {
        return object(sessions, "sessions");
    }

    /** Where and as whom to ask the server for an account; null when the phone cannot. */
    static synchronized JSONObject session(Context context, String account) {
        SharedPreferences sessions = sessions(context);
        JSONObject session = sessions == null ? null : allSessions(sessions).optJSONObject(account);
        if (session == null || session.optString("server").isEmpty() || session.optString("token").isEmpty()) {
            return null;
        }
        return session;
    }

    private static void saveSession(Context context, String account, JSONObject session) {
        SharedPreferences sessions = sessions(context);
        if (sessions == null) return;
        JSONObject all = allSessions(sessions);
        if (session == null) all.remove(account);
        else put(all, account, session);
        sessions.edit().putString("sessions", all.toString()).commit();
    }

    private static Set<String> reminderIds(JSONObject entry) {
        Set<String> ids = new HashSet<>();
        JSONArray alarms = entry == null ? null : entry.optJSONArray("alarms");
        for (int index = 0; alarms != null && index < alarms.length(); index++) {
            JSONObject alarm = alarms.optJSONObject(index);
            if (alarm != null) ids.add(alarm.optString(REMINDER));
        }
        return ids;
    }

    /** Every reminder in the list keeps its alarm, so one left out was removed: its notification goes. */
    private static void withdrawLeft(Context context, String account, JSONObject before, JSONArray alarms) {
        Set<String> kept = new HashSet<>();
        for (int index = 0; index < alarms.length(); index++) {
            JSONObject alarm = alarms.optJSONObject(index);
            if (alarm != null) kept.add(alarm.optString(REMINDER));
        }
        for (String id : reminderIds(before)) {
            if (!kept.contains(id)) dismiss(context, account, id);
        }
    }

    private static JSONObject find(JSONArray alarms, String reminderId) {
        for (int index = 0; alarms != null && index < alarms.length(); index++) {
            JSONObject alarm = alarms.optJSONObject(index);
            if (alarm != null && reminderId.equals(alarm.optString(REMINDER))) return alarm;
        }
        return null;
    }

    /**
     * The new list, with each ring of the old one that has come due but was not handed out yet, for
     * the reminders it still lists. An alarm Doze holds back must not lose its ring to a list worked
     * out after the server rang it elsewhere, which moves the reminder on past it. The check before
     * ringing still asks about it.
     */
    private static JSONArray withDue(Context context, String account, JSONArray before, JSONArray after) {
        JSONObject rung = object(preferences(context), "rung");
        long now = ReminderAlarms.now.getAsLong();
        long late = now - ReminderTimes.LATE_MS;
        JSONArray kept = new JSONArray();
        for (int index = 0; index < after.length(); index++) {
            JSONObject alarm = after.optJSONObject(index);
            if (alarm == null) continue;
            String id = alarm.optString(REMINDER);
            JSONObject old = find(before, id);
            long last = rung.optLong(key(account, id), Long.MIN_VALUE);
            long came = old == null ? -1 : ReminderTimes.due(rings(old), Math.max(last, late), now);
            long[] times = rings(alarm);
            boolean listed = false;
            for (long time : times) listed |= time == came;
            if (came >= 0 && !listed) {
                try {
                    alarm = new JSONObject(alarm.toString());
                    // Whole, with the due date a Snooze from it names.
                    alarm.getJSONArray("rings").put(new JSONObject(ring(old, came).toString()));
                } catch (JSONException unreadable) {
                    // A list that was valid when kept stays so.
                }
            }
            kept.put(alarm);
        }
        return kept;
    }

    /** A revision no list of this account had before, also across signing out and in again. */
    private static long nextRevision(JSONObject entry) {
        if (!entry.has("revision")) return ThreadLocalRandom.current().nextLong(1, Long.MAX_VALUE / 2);
        return entry.optLong("revision") + 1;
    }

    /** Puts the account's new list in place and sets the alarm for it. */
    private static void replace(Context context, JSONObject accounts, String account, JSONObject entry, JSONArray alarms) {
        JSONArray before = entry.optJSONArray("alarms");
        alarms = withDue(context, account, before, alarms);
        withdrawLeft(context, account, entry, alarms);
        put(entry, "alarms", alarms);
        // A refresh asked for before this list cannot replace it.
        put(entry, "revision", nextRevision(entry));
        put(accounts, account, entry);
        saveAccounts(context, accounts);
        // Set at once, so a list kept by a job that is then stopped still rings.
        arm(context, accounts);
    }

    /**
     * One account's alarms as the web app worked them out. `complete` says its rows have caught up
     * with the server since it opened, and the list replaces the phone's. Until then they may be
     * older than the phone's, which the hourly refresh may have brought since: only what changed
     * since the app last handed a list over, by a change made there or one that reached it, is
     * taken from it: the reminders `changed`, one of them missing from the list being gone. Every
     * reminder on a tracker `deleted` since goes, also one the app has no row of.
     */
    static void sync(
            Context context,
            String account,
            String label,
            boolean unsent,
            JSONObject session,
            JSONArray alarms,
            boolean complete,
            Set<String> changed,
            Set<String> deleted) {
        sync(context, account, label, unsent, session, alarms, complete, changed, deleted, new Settings(null, 0), Set.of(), Map.of());
    }

    /** What a notification's buttons need of the account's settings: the home's zone and the snooze length. */
    static final class Settings {
        /** Null when the app did not say: a Bounce then waits for the app to send it. */
        final String zone;
        /** Zero when the app did not say, for the default. */
        final int snoozeMinutes;

        Settings(String zone, int snoozeMinutes) {
            this.zone = zone;
            this.snoozeMinutes = snoozeMinutes;
        }
    }

    /**
     * As above, with the account's settings for a notification's buttons, and the Bounces (by
     * completion id) and Snoozes (by reminder, with when each ends) the app now has in its outbox.
     * This list was worked out with them, so they no longer need the phone to hold them.
     */
    static synchronized void sync(
            Context context,
            String account,
            String label,
            boolean unsent,
            JSONObject session,
            JSONArray alarms,
            boolean complete,
            Set<String> changed,
            Set<String> deleted,
            Settings settings,
            Set<String> bounced,
            Map<String, Long> snoozed) {
        JSONObject accounts = accounts(context);
        JSONObject entry = accounts.optJSONObject(account);
        if (entry == null) {
            entry = new JSONObject();
            // Told apart from the account's entry before it last signed out, for rings due then.
            put(entry, "incarnation", ThreadLocalRandom.current().nextLong());
        }
        put(entry, "label", label);
        if (settings.zone != null) put(entry, "zone", settings.zone);
        if (settings.snoozeMinutes > 0) put(entry, "snoozeMinutes", settings.snoozeMinutes);
        put(entry, "snoozes", without(entry.optJSONArray("snoozes"), item -> {
            Long until = snoozed.get(item.optString(REMINDER));
            // An answer about an earlier tap must not take a later one with it. One that ended a
            // day ago can no longer ring.
            return (until != null && until == item.optLong("until"))
                    || item.optLong("until") <= ReminderAlarms.now.getAsLong() - ReminderTimes.LATE_MS;
        }));
        // Changes waiting on the phone are ones the server cannot tell of, so until they are
        // sent its word must not replace the phone's. Once sent, it may have answered from before.
        if (entry.optBoolean("unsent") && !unsent) put(entry, "sent", entry.optLong("sent") + 1);
        put(entry, "unsent", unsent);
        handedOver(entry);
        JSONArray list = alarms;
        JSONArray before = entry.optJSONArray("alarms");
        if (!complete && before != null) {
            list = new JSONArray();
            for (int index = 0; index < before.length(); index++) {
                JSONObject kept = before.optJSONObject(index);
                if (kept == null || changed.contains(kept.optString(REMINDER))) continue;
                if (!deleted.contains(kept.optString(TRACKER))) list.put(kept);
            }
            for (int index = 0; index < alarms.length(); index++) {
                JSONObject given = alarms.optJSONObject(index);
                if (given != null && changed.contains(given.optString(REMINDER))) list.put(given);
            }
        }
        put(entry, "bounced", taken(entry.optJSONArray("bounced"), bounced, list, complete ? null : changed));
        replace(context, accounts, account, entry, list);
        saveSession(context, account, session);
    }

    /** The accounts the hourly refresh can ask for: not waiting to send, with a session. */
    static synchronized List<Snapshot> refreshable(Context context) {
        List<Snapshot> snapshots = new ArrayList<>();
        JSONObject accounts = accounts(context);
        for (Iterator<String> ids = accounts.keys(); ids.hasNext(); ) {
            String account = ids.next();
            JSONObject entry = accounts.optJSONObject(account);
            JSONObject session = session(context, account);
            if (entry == null || entry.optBoolean("unsent") || session == null) continue;
            snapshots.add(new Snapshot(account, entry.optLong("revision"), session));
        }
        return snapshots;
    }

    /**
     * The server's list for an account, kept unless the phone's changed while it was asked for:
     * the web app handed over a newer one, or has changes still to send. Returns whether it was.
     */
    static synchronized boolean refreshed(Context context, String account, long revision, JSONArray alarms) {
        JSONObject accounts = accounts(context);
        JSONObject entry = accounts.optJSONObject(account);
        if (entry == null || entry.optLong("revision") != revision || entry.optBoolean("unsent")) return false;
        handedOver(entry);
        // The server had every Bounce sent before it was asked: the list says what each satisfied.
        JSONArray bounced = entry.optJSONArray("bounced");
        for (int index = 0; bounced != null && index < bounced.length(); index++) {
            JSONObject item = bounced.optJSONObject(index);
            if (item != null && (item.optBoolean("sent") || item.optBoolean("taken"))) put(item, "listed", true);
        }
        replace(context, accounts, account, entry, alarms);
        return true;
    }

    /** What the refresh asks the server with for one account, or null when it cannot. */
    static synchronized Snapshot snapshot(Context context, String account) {
        JSONObject entry = accounts(context).optJSONObject(account);
        JSONObject session = session(context, account);
        if (entry == null || entry.optBoolean("unsent") || session == null) return null;
        return new Snapshot(account, entry.optLong("revision"), session);
    }

    /** A list from the app or the refresh, which an answer asked for before it must not replace. */
    private static void handedOver(JSONObject entry) {
        put(entry, "lists", entry.optLong("lists") + 1);
    }

    /**
     * What the server said of a ring as it came due, with the reminder's alarm, null when it is
     * gone or its tracker was deleted. Its word stands unless the phone made changes it may not
     * know of: changes still to send, or sent since the ring came due, which it may have answered
     * from before. Nor does it for an account signed out and in again meanwhile. Then the alarm
     * replaces the reminder's, unless a list from the app or the refresh reached the phone
     * meanwhile, which may know more: another check's answer does not count. Returns whether the
     * word stands.
     */
    static synchronized boolean checked(Context context, Due ring, JSONObject alarm) {
        JSONObject accounts = accounts(context);
        JSONObject entry = accounts.optJSONObject(ring.account);
        if (entry == null || entry.optLong("incarnation") != ring.incarnation) return false;
        if (entry.optBoolean("unsent") || entry.optLong("sent") != ring.sent) return false;
        if (alarm != null && !ring.reminderId.equals(alarm.optString(REMINDER))) return false;
        JSONArray before = entry.optJSONArray("alarms");
        JSONObject current = find(before, ring.reminderId);
        if (entry.optLong("lists") != ring.lists || current == null || !current.toString().equals(ring.seen)) {
            return true;
        }
        JSONArray after = new JSONArray();
        for (int index = 0; index < before.length(); index++) {
            JSONObject other = before.optJSONObject(index);
            if (other != null && !ring.reminderId.equals(other.optString(REMINDER))) after.put(other);
        }
        if (alarm != null) after.put(alarm);
        replace(context, accounts, ring.account, entry, after);
        return true;
    }

    /** The server turned the token down: the session has ended. Its alarms ring on until the app says otherwise. */
    static synchronized void expired(Context context, String account, String token) {
        JSONObject session = session(context, account);
        if (session != null && session.optString("token").equals(token)) saveSession(context, account, null);
    }

    /**
     * An account signing out: nothing of it is left to ring or to ask the server with, and its
     * notifications go. The others ring on. A null one is the last to sign out: everything goes,
     * and notifications are off for whoever signs in next, until they turn them on.
     */
    static synchronized void clear(Context context, String account) {
        JSONObject accounts = accounts(context);
        Set<String> leaving = new HashSet<>();
        if (account != null) leaving.add(account);
        else leaving.addAll(known(context, accounts));
        forget(context, accounts, leaving);
        if (account == null) {
            NotificationManagerCompat.from(context).cancelAll();
            preferences(context).edit().clear().commit();
        }
    }

    /** Keeps only these accounts, the ones signed in on the phone: any other was signed out unseen. */
    static synchronized void retain(Context context, Set<String> signedIn) {
        JSONObject accounts = accounts(context);
        Set<String> leaving = known(context, accounts);
        leaving.removeAll(signedIn);
        if (!leaving.isEmpty()) forget(context, accounts, leaving);
    }

    /** Every account the phone keeps anything for. */
    private static Set<String> known(Context context, JSONObject accounts) {
        Set<String> ids = new HashSet<>();
        for (Iterator<String> each = accounts.keys(); each.hasNext(); ) ids.add(each.next());
        SharedPreferences sessions = sessions(context);
        if (sessions != null) {
            for (Iterator<String> each = allSessions(sessions).keys(); each.hasNext(); ) ids.add(each.next());
        }
        return ids;
    }

    private static void forget(Context context, JSONObject accounts, Set<String> leaving) {
        SharedPreferences preferences = preferences(context);
        JSONObject rung = object(preferences, "rung");
        for (String account : leaving) {
            for (String id : reminderIds(accounts.optJSONObject(account))) dismiss(context, account, id);
            dismissAccount(context, account);
            accounts.remove(account);
            saveSession(context, account, null);
            List<String> given = new ArrayList<>();
            for (Iterator<String> keys = rung.keys(); keys.hasNext(); ) {
                String key = keys.next();
                if (key.startsWith(key(account, ""))) given.add(key);
            }
            for (String key : given) rung.remove(key);
        }
        preferences.edit().putString("rung", rung.toString()).commit();
        saveAccounts(context, accounts);
        arm(context, accounts);
    }

    private static long[] rings(JSONObject alarm) {
        JSONArray rings = alarm.optJSONArray("rings");
        if (rings == null) return new long[0];
        long[] times = new long[rings.length()];
        for (int index = 0; index < rings.length(); index++) {
            JSONObject ring = rings.optJSONObject(index);
            times[index] = ring == null ? -1 : ring.optLong("at", -1);
        }
        return times;
    }

    private static JSONObject ring(JSONObject alarm, long at) {
        JSONArray rings = alarm.optJSONArray("rings");
        for (int index = 0; rings != null && index < rings.length(); index++) {
            JSONObject ring = rings.optJSONObject(index);
            if (ring != null && ring.optLong("at", -1) == at) return ring;
        }
        return null;
    }

    private static String body(JSONObject alarm, long at) {
        JSONObject ring = ring(alarm, at);
        return ring == null ? "" : ring.optString("body");
    }

    /** The due date a ring is for, null for a one-off's or one from a list that did not say. */
    private static String dueOn(JSONObject alarm, long at) {
        JSONObject ring = ring(alarm, at);
        return ring == null || !(ring.opt("dueOn") instanceof String) ? null : ring.optString("dueOn");
    }

    private interface Match {
        boolean test(JSONObject item);
    }

    private static JSONArray without(JSONArray items, Match leaving) {
        JSONArray kept = new JSONArray();
        for (int index = 0; items != null && index < items.length(); index++) {
            JSONObject item = items.optJSONObject(index);
            if (item != null && !leaving.test(item)) kept.put(item);
        }
        return kept;
    }

    /**
     * The account's Bounces once the app has given a list: each it has in its outbox is taken,
     * kept for the day a ring can come late in so the same button cannot log it again. A taken one
     * holds only the alarms of its tracker that no list from the app vouched for (`vouched`, null
     * for all of them), which the phone's refresh brought and the app has no row of.
     */
    private static JSONArray taken(JSONArray items, Set<String> acknowledged, JSONArray list, Set<String> vouched) {
        long gone = now.getAsLong() - ReminderTimes.LATE_MS;
        JSONArray kept = new JSONArray();
        for (int index = 0; items != null && index < items.length(); index++) {
            JSONObject item = items.optJSONObject(index);
            if (item == null) continue;
            boolean taken = item.optBoolean("taken");
            if (!taken && !acknowledged.contains(item.optString("id"))) {
                kept.put(item);
                continue;
            }
            if (item.optLong("at") <= gone) continue;
            JSONArray strays = new JSONArray();
            JSONArray from = taken ? item.optJSONArray("strays") : null;
            for (int at = 0; vouched != null && at < list.length(); at++) {
                JSONObject alarm = list.optJSONObject(at);
                if (alarm == null || !item.optString(TRACKER).equals(alarm.optString(TRACKER))) continue;
                String id = alarm.optString(REMINDER);
                if (!vouched.contains(id) && (!taken || contains(from, id))) strays.put(id);
            }
            put(item, "taken", true);
            put(item, "strays", strays);
            kept.put(item);
        }
        return kept;
    }

    private static boolean contains(JSONArray values, String value) {
        for (int index = 0; values != null && index < values.length(); index++) {
            if (value.equals(values.optString(index))) return true;
        }
        return false;
    }

    /**
     * The alarm with each Snooze tapped on its notifications that the list may not have yet. The
     * app's next list has it, and the server's once it was sent, so a ring it already lists is not
     * added twice.
     */
    private static JSONObject effective(JSONObject entry, JSONObject alarm) {
        JSONArray snoozes = entry.optJSONArray("snoozes");
        JSONObject effective = alarm;
        for (int index = 0; snoozes != null && index < snoozes.length(); index++) {
            JSONObject snooze = snoozes.optJSONObject(index);
            if (snooze == null || !alarm.optString(REMINDER).equals(snooze.optString(REMINDER))) continue;
            long until = snooze.optLong("until");
            if (ring(effective, until) != null) continue;
            try {
                if (effective == alarm) effective = new JSONObject(alarm.toString());
                effective.getJSONArray("rings").put(new JSONObject()
                        .put("at", until)
                        .put("body", snooze.optString(BODY))
                        .put("dueOn", snooze.opt(DUE_ON) instanceof String ? snooze.optString(DUE_ON) : JSONObject.NULL));
            } catch (JSONException unreadable) {
                // A list that was valid when kept stays so.
            }
        }
        return effective;
    }

    /**
     * Whether a ring is for what a Bounce from a notification did, until the phone hears the end
     * of it: the app has the completion and gave a list from after it, or the server listed the
     * alarms after taking it. That is every one-off of the tracker, which a completion cancels, and
     * its rings for the due date the Bounce counted for or one before it: none, for a Bounce
     * before that date's window.
     */
    private static boolean held(JSONObject entry, String trackerId, String reminderId, String dueOn) {
        JSONArray bounced = entry.optJSONArray("bounced");
        for (int index = 0; bounced != null && index < bounced.length(); index++) {
            JSONObject bounce = bounced.optJSONObject(index);
            if (bounce == null || bounce.optBoolean("listed")) continue;
            if (!trackerId.equals(bounce.optString(TRACKER))) continue;
            if (bounce.optBoolean("taken") && !contains(bounce.optJSONArray("strays"), reminderId)) continue;
            if (dueOn == null) return true;
            if (bounce.opt(DUE_ON) instanceof String && dueOn.compareTo(bounce.optString(DUE_ON)) <= 0) return true;
        }
        return false;
    }

    private static boolean unsentSnooze(JSONObject entry, String reminderId) {
        JSONArray snoozes = entry.optJSONArray("snoozes");
        for (int index = 0; snoozes != null && index < snoozes.length(); index++) {
            JSONObject snooze = snoozes.optJSONObject(index);
            if (snooze != null && reminderId.equals(snooze.optString(REMINDER)) && !snooze.optBoolean("sent")) return true;
        }
        return false;
    }

    private static JSONArray array(JSONObject entry, String key) {
        JSONArray array = entry.optJSONArray(key);
        return array == null ? new JSONArray() : array;
    }

    /** The account's snooze length, as the app last said, or the default. */
    private static int snoozeMinutes(JSONObject entry) {
        int minutes = entry.optInt("snoozeMinutes", SNOOZE_MINUTES);
        return SNOOZE_CHOICES.contains(minutes) ? minutes : SNOOZE_MINUTES;
    }

    /** Dismisses the notification of every reminder the account has on the tracker. */
    private static void dismissTracker(Context context, String account, JSONObject entry, String trackerId) {
        JSONArray alarms = entry.optJSONArray("alarms");
        for (int index = 0; alarms != null && index < alarms.length(); index++) {
            JSONObject alarm = alarms.optJSONObject(index);
            if (alarm != null && trackerId.equals(alarm.optString(TRACKER))) dismiss(context, account, alarm.optString(REMINDER));
        }
    }

    /** The account as its notification knew it, or null when it signed out since. */
    private static JSONObject entryAsShown(JSONObject accounts, String account, long incarnation) {
        JSONObject entry = accounts.optJSONObject(account);
        return entry == null || entry.optLong("incarnation") != incarnation ? null : entry;
    }

    /**
     * Bounce on a notification: the tracker was done at `at`, under `completionId`. Kept until the
     * app has it in its outbox, and silencing what it satisfied meanwhile. The notification, and
     * the tracker's others, go at once. Returns whether it was taken: not for an account signed
     * out since, nor twice for one ring.
     */
    static synchronized boolean bounce(
            Context context, String account, long incarnation, String reminderId, String trackerId,
            long ring, String dueOn, String completionId, long at) {
        dismiss(context, account, reminderId);
        JSONObject accounts = accounts(context);
        JSONObject entry = entryAsShown(accounts, account, incarnation);
        if (entry == null) return false;
        JSONArray bounced = array(entry, "bounced");
        for (int index = 0; index < bounced.length(); index++) {
            JSONObject before = bounced.optJSONObject(index);
            if (before != null && reminderId.equals(before.optString(REMINDER)) && before.optLong(RING) == ring) return false;
        }
        try {
            bounced.put(new JSONObject()
                    .put("id", completionId)
                    .put(TRACKER, trackerId)
                    .put(REMINDER, reminderId)
                    .put(RING, ring)
                    .put(DUE_ON, dueOn == null ? JSONObject.NULL : dueOn)
                    .put("at", at)
                    .put("sent", false)
                    .put("listed", false));
        } catch (JSONException error) {
            throw new IllegalStateException(error);
        }
        put(entry, "bounced", bounced);
        dismissTracker(context, account, entry, trackerId);
        put(accounts, account, entry);
        saveAccounts(context, accounts);
        arm(context, accounts);
        return true;
    }

    /**
     * Snooze on a notification: the reminder rings again after the account's snooze length,
     * offline and with the app closed, whatever list comes meanwhile, until the app has it in its
     * outbox. A later Snooze of the reminder replaces it. Returns whether it was taken.
     */
    static synchronized boolean snooze(
            Context context, String account, long incarnation, String reminderId, String trackerId,
            long ring, String dueOn, String body) {
        dismiss(context, account, reminderId);
        JSONObject accounts = accounts(context);
        JSONObject entry = entryAsShown(accounts, account, incarnation);
        if (entry == null) return false;
        long until = now.getAsLong() + snoozeMinutes(entry) * MINUTE_MS;
        JSONArray snoozes = without(entry.optJSONArray("snoozes"), item -> reminderId.equals(item.optString(REMINDER)));
        try {
            snoozes.put(new JSONObject()
                    .put(REMINDER, reminderId)
                    .put(TRACKER, trackerId)
                    .put("until", until)
                    .put(DUE_ON, dueOn == null ? JSONObject.NULL : dueOn)
                    .put(RING, ring)
                    .put(BODY, body)
                    .put("sent", false));
        } catch (JSONException error) {
            throw new IllegalStateException(error);
        }
        put(entry, "snoozes", snoozes);
        put(accounts, account, entry);
        saveAccounts(context, accounts);
        arm(context, accounts);
        return true;
    }

    /** Tells the open page, if any, that a notification's button left it something to take. */
    static void tellPage(String account) {
        Consumer<String> page = acted;
        if (page != null) page.accept(account);
    }

    /** The Bounces and Snoozes the app has not taken yet, for the app. */
    static synchronized JSONObject pending(Context context, String account) {
        JSONObject entry = accounts(context).optJSONObject(account);
        JSONArray completions = new JSONArray();
        JSONArray snoozes = new JSONArray();
        try {
            JSONArray bounced = entry == null ? null : entry.optJSONArray("bounced");
            for (int index = 0; bounced != null && index < bounced.length(); index++) {
                JSONObject item = bounced.optJSONObject(index);
                if (item == null || item.optBoolean("taken")) continue;
                completions.put(new JSONObject()
                        .put("id", item.optString("id"))
                        .put(TRACKER, item.optString(TRACKER))
                        .put("at", item.optLong("at")));
            }
            JSONArray kept = entry == null ? null : entry.optJSONArray("snoozes");
            for (int index = 0; kept != null && index < kept.length(); index++) {
                JSONObject item = kept.optJSONObject(index);
                if (item == null) continue;
                snoozes.put(new JSONObject()
                        .put(REMINDER, item.optString(REMINDER))
                        .put(TRACKER, item.optString(TRACKER))
                        .put("until", item.optLong("until"))
                        .put(DUE_ON, item.opt(DUE_ON) instanceof String ? item.optString(DUE_ON) : JSONObject.NULL)
                        .put("ringAt", item.optLong(RING)));
            }
            return new JSONObject().put("completions", completions).put("snoozes", snoozes);
        } catch (JSONException error) {
            throw new IllegalStateException(error);
        }
    }

    /** A Bounce or Snooze for the server, as it was when read. */
    static final class Outgoing {
        final boolean bounce;
        final JSONObject item;

        Outgoing(boolean bounce, JSONObject item) {
            this.bounce = bounce;
            this.item = item;
        }
    }

    /** The account's Bounces and Snoozes the server has not answered yet, oldest first. */
    static synchronized List<Outgoing> unsent(Context context, String account) {
        List<Outgoing> unsent = new ArrayList<>();
        JSONObject entry = accounts(context).optJSONObject(account);
        if (entry == null) return unsent;
        for (String kind : new String[] {"bounced", "snoozes"}) {
            JSONArray items = entry.optJSONArray(kind);
            for (int index = 0; items != null && index < items.length(); index++) {
                JSONObject item = items.optJSONObject(index);
                // A taken Bounce is the app's to send, from its outbox.
                if (item != null && !item.optBoolean("sent") && !item.optBoolean("taken")) unsent.add(new Outgoing(kind.equals("bounced"), item));
            }
        }
        return unsent;
    }

    /** The accounts with a Bounce or Snooze the server has not answered. */
    static synchronized List<String> withUnsent(Context context) {
        List<String> accounts = new ArrayList<>();
        for (Iterator<String> ids = accounts(context).keys(); ids.hasNext(); ) {
            String account = ids.next();
            if (!unsent(context, account).isEmpty()) accounts.add(account);
        }
        return accounts;
    }

    /** The account's home's zone, as the server has just said. */
    static synchronized void zoneIs(Context context, String account, String zone) {
        JSONObject accounts = accounts(context);
        JSONObject entry = accounts.optJSONObject(account);
        if (entry == null || zone.equals(entry.optString("zone"))) return;
        put(entry, "zone", zone);
        put(accounts, account, entry);
        saveAccounts(context, accounts);
    }

    /** The account's home's zone, as the app or the server last said, or null. */
    static synchronized String zone(Context context, String account) {
        JSONObject entry = accounts(context).optJSONObject(account);
        String zone = entry == null ? "" : entry.optString("zone");
        return zone.isEmpty() ? null : zone;
    }

    /**
     * The server answered a Bounce or Snooze: it has it, or never will. A list it gave before
     * cannot be kept now, since it may not have had it.
     */
    static synchronized void sent(Context context, String account, Outgoing sent) {
        JSONObject accounts = accounts(context);
        JSONObject entry = accounts.optJSONObject(account);
        JSONArray items = entry == null ? null : entry.optJSONArray(sent.bounce ? "bounced" : "snoozes");
        for (int index = 0; items != null && index < items.length(); index++) {
            JSONObject item = items.optJSONObject(index);
            boolean same = item != null && (sent.bounce
                    ? item.optString("id").equals(sent.item.optString("id"))
                    : item.optString(REMINDER).equals(sent.item.optString(REMINDER)) && item.optLong("until") == sent.item.optLong("until"));
            if (!same) continue;
            put(item, "sent", true);
            put(entry, "revision", nextRevision(entry));
            put(accounts, account, entry);
            saveAccounts(context, accounts);
            return;
        }
    }

    private static PendingIntent timer(Context context, int flags) {
        Intent intent = new Intent(context, ReminderReceiver.class).setAction(ACTION_RING);
        return PendingIntent.getBroadcast(context, 0, intent, flags | PendingIntent.FLAG_IMMUTABLE);
    }

    /**
     * Hands out the rings that have come due, each claimed: a ring is handed out once, whatever
     * happens to it then. Then sets the alarm for the soonest still to come. Run whenever anything
     * changes: the reminders, the clock, the zone, a restart, an alarm going off.
     */
    static synchronized List<Due> schedule(Context context) {
        JSONObject accounts = accounts(context);
        List<Due> due = enabled(context) ? claim(context, accounts) : new ArrayList<>();
        arm(context, accounts);
        return due;
    }

    /** Claims the rings that have come due, which `schedule` hands out. */
    private static List<Due> claim(Context context, JSONObject accounts) {
        List<Due> due = new ArrayList<>();
        if (accounts.length() > 0) {
            SharedPreferences preferences = preferences(context);
            JSONObject rung = object(preferences, "rung");
            long now = ReminderAlarms.now.getAsLong();
            long late = now - ReminderTimes.LATE_MS;
            boolean several = accounts.length() > 1;
            for (Iterator<String> owners = accounts.keys(); owners.hasNext(); ) {
                String account = owners.next();
                JSONObject entry = accounts.optJSONObject(account);
                JSONArray alarms = entry == null ? null : entry.optJSONArray("alarms");
                for (int index = 0; alarms != null && index < alarms.length(); index++) {
                    JSONObject alarm = alarms.optJSONObject(index);
                    if (alarm == null || alarm.optString(REMINDER).isEmpty()) continue;
                    String key = key(account, alarm.optString(REMINDER));
                    JSONObject rings = effective(entry, alarm);
                    long came = ReminderTimes.due(rings(rings), Math.max(rung.optLong(key, Long.MIN_VALUE), late), now);
                    if (came < 0) continue;
                    put(rung, key, came);
                    // Done from a notification: spent without ringing, so it cannot ring once the
                    // phone hears the end of it.
                    if (held(entry, alarm.optString(TRACKER), alarm.optString(REMINDER), dueOn(rings, came))) continue;
                    String label = several ? entry.optString("label") : "";
                    due.add(new Due(account, label, alarm, rings, came, entry));
                }
            }
            // A ring is remembered for the day it could ring late in, also once its reminder has
            // left the list: an older copy, from the app opening offline, may bring it back.
            JSONObject kept = new JSONObject();
            for (Iterator<String> keys = rung.keys(); keys.hasNext(); ) {
                String key = keys.next();
                long at = rung.optLong(key);
                if (at > late) put(kept, key, at);
            }
            preferences.edit().putString("rung", kept.toString()).commit();
        }
        return due;
    }

    /**
     * Sets the alarm for the soonest ring of every account: at once for one that has come due and
     * was not handed out yet, which `schedule` then does.
     */
    private static void arm(Context context, JSONObject accounts) {
        AlarmManager manager = context.getSystemService(AlarmManager.class);
        boolean active = enabled(context) && accounts.length() > 0;
        refreshInBackground(context, active);
        long soonest = -1;
        if (active) {
            JSONObject rung = object(preferences(context), "rung");
            long now = ReminderAlarms.now.getAsLong();
            long late = now - ReminderTimes.LATE_MS;
            for (Iterator<String> owners = accounts.keys(); owners.hasNext(); ) {
                String account = owners.next();
                JSONObject entry = accounts.optJSONObject(account);
                JSONArray alarms = entry == null ? null : entry.optJSONArray("alarms");
                for (int index = 0; alarms != null && index < alarms.length(); index++) {
                    JSONObject alarm = alarms.optJSONObject(index);
                    if (alarm == null || alarm.optString(REMINDER).isEmpty()) continue;
                    long last = rung.optLong(key(account, alarm.optString(REMINDER)), Long.MIN_VALUE);
                    long[] times = rings(effective(entry, alarm));
                    long next = ReminderTimes.due(times, Math.max(last, late), now) >= 0
                            ? now
                            : ReminderTimes.next(times, Math.max(last, now));
                    if (next >= 0 && (soonest < 0 || next < soonest)) soonest = next;
                }
            }
        }
        if (soonest < 0) {
            PendingIntent timer = timer(context, PendingIntent.FLAG_NO_CREATE);
            if (timer != null) {
                manager.cancel(timer);
                timer.cancel();
            }
        } else if (exact(context)) {
            manager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, soonest, timer(context, PendingIntent.FLAG_UPDATE_CURRENT));
        } else {
            manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, soonest, timer(context, PendingIntent.FLAG_UPDATE_CURRENT));
        }
    }

    /**
     * Sets the alarms again and rings what has come due, asking the server first. Waits for its
     * answer, so never on the main thread.
     */
    static void update(Context context, ReminderServer.Request request) {
        ReminderCheck.ring(context, schedule(context), request);
    }

    /** What reaches a phone whose app stays closed: what was set or done on another device. */
    private static void refreshInBackground(Context context, boolean wanted) {
        JobScheduler jobs = context.getSystemService(JobScheduler.class);
        if (!wanted) {
            jobs.cancel(REFRESH_JOB);
            return;
        }
        // Scheduling it again would start its hour over each time the reminders change.
        if (jobs.getPendingJob(REFRESH_JOB) != null) return;
        jobs.schedule(new JobInfo.Builder(REFRESH_JOB, new ComponentName(context, ReminderRefreshService.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPeriodic(REFRESH_MS)
                .setPersisted(true)
                .build());
    }

    private static void channel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationChannel channel = new NotificationChannel(CHANNEL, "Reminders", NotificationManager.IMPORTANCE_HIGH);
        channel.setDescription("Reminders set on trackers");
        context.getSystemService(NotificationManager.class).createNotificationChannel(channel);
    }

    /** Whether the user turned the Reminders channel off, though the app may notify. */
    static boolean channelBlocked(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false;
        NotificationChannel channel = context.getSystemService(NotificationManager.class).getNotificationChannel(CHANNEL);
        return channel != null && channel.getImportance() == NotificationManager.IMPORTANCE_NONE;
    }

    static String channelId() {
        return CHANNEL;
    }

    private static NotificationCompat.Builder notification(Context context, String title, String body) {
        // The small icon is Bounce's mark on every channel, in the accent of the chosen app icon.
        // It is its own drawable, cropped to the mark: the launcher's monochrome layer keeps the
        // adaptive safe zone, which would draw the mark at half the status bar's box.
        int icon = AppIcons.selectedIndex(context);
        return new NotificationCompat.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_bounce)
                .setColor(AppIcons.glowColor(context, icon))
                .setContentTitle(title)
                .setContentText(body.isEmpty() ? null : body)
                .setCategory(NotificationCompat.CATEGORY_REMINDER)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setDefaults(NotificationCompat.DEFAULT_ALL)
                .setAutoCancel(true);
    }

    private static void notify(Context context, String tag, NotificationCompat.Builder builder) {
        channel(context);
        try {
            NotificationManagerCompat.from(context).notify(tag, NOTIFICATION, builder.build());
        } catch (SecurityException denied) {
            // Notifications were turned off for the app since it last asked.
        }
    }

    /** Opens the app as the reminder's account, on its tracker, with Bounce one tap away. */
    private static PendingIntent open(Context context, Due due) {
        Intent intent = new Intent(context, MainActivity.class)
                .setAction(ACTION_OPEN)
                // The data makes each reminder's intent its own; extras alone would share one.
                .setData(Uri.parse("bounce://reminder/" + Uri.encode(due.account) + "/" + due.reminderId))
                .putExtra(TRACKER, due.trackerId)
                .putExtra(REMINDER, due.reminderId)
                .putExtra(ACCOUNT, due.account)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /**
     * Shows a ring that is still the phone's to give, once it has been asked about: notifications
     * are on, its account is still signed in here, as it was when the ring came due, its reminder
     * is still in the account's list, and no Bounce from a notification has silenced it since.
     * Returns whether it showed.
     */
    static synchronized boolean deliver(Context context, Due due) {
        if (!enabled(context)) return false;
        JSONObject entry = accounts(context).optJSONObject(due.account);
        if (entry == null || entry.optLong("incarnation") != due.incarnation) return false;
        if (!reminderIds(entry).contains(due.reminderId)) return false;
        // A Bounce tapped while it was being asked about.
        if (held(entry, due.trackerId, due.reminderId, due.dueOn)) return false;
        post(context, due);
        return true;
    }

    /** Bounce or Snooze, done here with the app closed (`ReminderActions`). */
    private static PendingIntent button(Context context, Due due, String action) {
        String kind = ACTION_BOUNCE.equals(action) ? "bounce" : "snooze";
        Intent intent = new Intent(context, ReminderReceiver.class)
                .setAction(action)
                .setData(Uri.parse("bounce://" + kind + "/" + Uri.encode(due.account) + "/" + due.reminderId))
                .putExtra(ACCOUNT, due.account)
                .putExtra(REMINDER, due.reminderId)
                .putExtra(TRACKER, due.trackerId)
                .putExtra(RING, due.at)
                .putExtra(DUE_ON, due.dueOn)
                .putExtra(SATISFIES, due.satisfies)
                .putExtra(INCARNATION, due.incarnation)
                .putExtra(BODY, due.body);
        return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** Shows a ring. A later one of the same reminder replaces it. */
    private static void post(Context context, Due due) {
        Bundle whose = new Bundle();
        whose.putString(ACCOUNT, due.account);
        whose.putString(REMINDER, due.reminderId);
        notify(context, key(due.account, due.reminderId), notification(context, due.title, due.body)
                .setSubText(due.label.isEmpty() ? null : due.label)
                .setWhen(due.at)
                .setShowWhen(true)
                .setContentIntent(open(context, due))
                .addAction(0, "Bounce", button(context, due, ACTION_BOUNCE))
                .addAction(0, "Snooze", button(context, due, ACTION_SNOOZE))
                .addExtras(whose));
    }

    static void test(Context context) {
        notify(context, TEST, notification(context, "Bounce notifications are on", "Reminders will show up here."));
    }

    private static void dismiss(Context context, String account, String reminderId) {
        NotificationManagerCompat.from(context).cancel(key(account, reminderId), NOTIFICATION);
    }

    /** Also what the lists no longer name, such as a ring of a reminder removed while it showed. */
    private static void dismissAccount(Context context, String account) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        for (StatusBarNotification shown : manager.getActiveNotifications()) {
            Bundle extras = shown.getNotification().extras;
            if (extras != null && account.equals(extras.getString(ACCOUNT))) manager.cancel(shown.getTag(), shown.getId());
        }
    }
}
