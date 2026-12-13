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
import java.util.Set;
import java.util.function.LongSupplier;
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
 * The alarms are kept in device protected storage, which the phone can read before it is first
 * unlocked; each account's server and token in credential storage, which it cannot. Every change
 * goes through here, under this class's lock.
 */
final class ReminderAlarms {
    static final String ACTION_RING = "org.iloni.bounce.REMINDER_RING";
    static final String ACTION_OPEN = "org.iloni.bounce.OPEN_TRACKER";
    static final String REMINDER = "reminderId";
    static final String TRACKER = "trackerId";
    /** Whose reminder it is: the phone rings for every account signed in on it. */
    static final String ACCOUNT = "account";

    private static final String PREFERENCES = "reminders";
    private static final String SESSIONS = "reminder-sessions";
    private static final String CHANNEL = "reminders";
    /** Notifications are told apart by their reminder's id, as their tag. */
    private static final int NOTIFICATION = 0;
    private static final String TEST = "test";
    private static final int REFRESH_JOB = 0xb0c28;
    private static final long REFRESH_MS = 60L * 60 * 1000;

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
        /** The account's alarms as they were when it came due; see `checked`. */
        final long revision;
        /** The account had changes the server had not taken yet. */
        final boolean unsent;

        Due(String account, String label, JSONObject alarm, long at, long revision, boolean unsent) {
            this.account = account;
            this.label = label;
            this.reminderId = alarm.optString(REMINDER);
            this.trackerId = alarm.optString(TRACKER);
            this.title = alarm.optString("title", "Reminder");
            this.body = body(alarm, at);
            this.at = at;
            this.revision = revision;
            this.unsent = unsent;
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
        preferences(context).edit().putBoolean("enabled", enabled).putBoolean("chosen", true).commit();
        if (!enabled) NotificationManagerCompat.from(context).cancelAll();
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
    private static void withdrawLeft(Context context, JSONObject before, JSONArray alarms) {
        Set<String> kept = new HashSet<>();
        for (int index = 0; index < alarms.length(); index++) {
            JSONObject alarm = alarms.optJSONObject(index);
            if (alarm != null) kept.add(alarm.optString(REMINDER));
        }
        for (String id : reminderIds(before)) {
            if (!kept.contains(id)) dismiss(context, id);
        }
    }

    private static void replace(Context context, JSONObject accounts, String account, JSONObject entry, JSONArray alarms) {
        withdrawLeft(context, entry, alarms);
        put(entry, "alarms", alarms);
        // Whatever was asked of the server before this list cannot replace it.
        put(entry, "revision", entry.optLong("revision") + 1);
        put(accounts, account, entry);
        saveAccounts(context, accounts);
    }

    /** One account's alarms as the web app worked them out, replacing what the phone had. */
    static synchronized void sync(
            Context context, String account, String label, boolean unsent, JSONObject session, JSONArray alarms) {
        JSONObject accounts = accounts(context);
        JSONObject entry = accounts.optJSONObject(account);
        if (entry == null) entry = new JSONObject();
        put(entry, "label", label);
        // Changes waiting on the phone are ones the server cannot tell of, so until they are
        // sent its word must not replace the phone's.
        put(entry, "unsent", unsent);
        replace(context, accounts, account, entry, alarms);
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
        replace(context, accounts, account, entry, alarms);
        return true;
    }

    /**
     * What the server said of one reminder as it came due, kept on the same terms as `refreshed`.
     * A null alarm is a reminder that is gone, or whose tracker was deleted.
     */
    static synchronized boolean checked(
            Context context, String account, long revision, String reminderId, JSONObject alarm) {
        JSONObject accounts = accounts(context);
        JSONObject entry = accounts.optJSONObject(account);
        if (entry == null || entry.optLong("revision") != revision || entry.optBoolean("unsent")) return false;
        if (alarm != null && !reminderId.equals(alarm.optString(REMINDER))) return false;
        JSONArray before = entry.optJSONArray("alarms");
        JSONArray after = new JSONArray();
        for (int index = 0; before != null && index < before.length(); index++) {
            JSONObject other = before.optJSONObject(index);
            if (other != null && !reminderId.equals(other.optString(REMINDER))) after.put(other);
        }
        if (alarm != null) after.put(alarm);
        replace(context, accounts, account, entry, after);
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
        for (String account : leaving) {
            for (String id : reminderIds(accounts.optJSONObject(account))) dismiss(context, id);
            dismissAccount(context, account);
            accounts.remove(account);
            saveSession(context, account, null);
        }
        saveAccounts(context, accounts);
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

    private static String body(JSONObject alarm, long at) {
        JSONArray rings = alarm.optJSONArray("rings");
        for (int index = 0; rings != null && index < rings.length(); index++) {
            JSONObject ring = rings.optJSONObject(index);
            if (ring != null && ring.optLong("at", -1) == at) return ring.optString("body");
        }
        return "";
    }

    private static PendingIntent timer(Context context, int flags) {
        Intent intent = new Intent(context, ReminderReceiver.class).setAction(ACTION_RING);
        return PendingIntent.getBroadcast(context, 0, intent, flags | PendingIntent.FLAG_IMMUTABLE);
    }

    /**
     * Sets the alarm for the soonest ring of every reminder, and returns the rings that have come
     * due, each claimed: a ring is handed out once, whatever happens to it then. Run whenever
     * anything changes: the reminders, the clock, the zone, a restart, an alarm going off.
     */
    static synchronized List<Due> schedule(Context context) {
        AlarmManager manager = context.getSystemService(AlarmManager.class);
        List<Due> due = new ArrayList<>();
        JSONObject accounts = accounts(context);
        boolean active = enabled(context) && accounts.length() > 0;
        refreshInBackground(context, active);
        long soonest = -1;
        if (active) {
            SharedPreferences preferences = preferences(context);
            JSONObject rung = object(preferences, "rung");
            JSONObject kept = new JSONObject();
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
                    String id = alarm.optString(REMINDER);
                    long last = rung.optLong(id, Long.MIN_VALUE);
                    long[] times = rings(alarm);
                    long came = ReminderTimes.due(times, Math.max(last, late), now);
                    if (came >= 0) {
                        String label = several ? entry.optString("label") : "";
                        due.add(new Due(account, label, alarm, came, entry.optLong("revision"), entry.optBoolean("unsent")));
                        last = came;
                    }
                    long next = ReminderTimes.next(times, Math.max(last, now));
                    if (next >= 0 && (soonest < 0 || next < soonest)) soonest = next;
                    if (last > late) put(kept, id, last);
                }
            }
            // A ring is remembered for the day it could ring late in, also once its reminder has
            // left the list: an older copy, from the app opening offline, may bring it back.
            for (Iterator<String> ids = rung.keys(); ids.hasNext(); ) {
                String id = ids.next();
                long at = rung.optLong(id);
                if (!kept.has(id) && at > late) put(kept, id, at);
            }
            preferences.edit().putString("rung", kept.toString()).commit();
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
        return due;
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

    private static NotificationCompat.Builder notification(Context context, String title, String body) {
        // The small icon is Bounce's mark on every channel, in the accent of the chosen app icon.
        int icon = AppIcons.selectedIndex(context);
        return new NotificationCompat.Builder(context, CHANNEL)
                .setSmallIcon(R.mipmap.ic_launcher_monochrome)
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

    /** Shows a ring. A later one of the same reminder replaces it. */
    static void post(Context context, Due due) {
        Bundle whose = new Bundle();
        whose.putString(ACCOUNT, due.account);
        whose.putString(REMINDER, due.reminderId);
        notify(context, due.reminderId, notification(context, due.title, due.body)
                .setSubText(due.label.isEmpty() ? null : due.label)
                .setWhen(due.at)
                .setShowWhen(true)
                .setContentIntent(open(context, due))
                .addExtras(whose));
    }

    static void test(Context context) {
        notify(context, TEST, notification(context, "Bounce notifications are on", "Reminders will show up here."));
    }

    static void dismiss(Context context, String reminderId) {
        NotificationManagerCompat.from(context).cancel(reminderId, NOTIFICATION);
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
