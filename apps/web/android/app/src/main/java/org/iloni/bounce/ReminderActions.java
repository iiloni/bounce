package org.iloni.bounce;

import android.content.Context;
import android.content.Intent;
import android.os.SystemClock;
import android.util.Log;
import java.security.SecureRandom;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Bounce and Snooze on a reminder's notification (ADR 0007), with the app closed and offline.
 * Each is kept on the phone at once (`ReminderAlarms.bounce`, `snooze`) for the web app to take
 * into its outbox when it next runs, which is what makes it count. Online, the phone also sends
 * it to the server for a few seconds, so other devices hear of it before the app is opened, and
 * takes the account's alarms as they are then. A Bounce is a completion with a UUIDv7 made here,
 * so the server and the app never log it twice.
 */
final class ReminderActions {
    /** What a notification's button may take, well within a broadcast's ten seconds. */
    static volatile long budgetMs = 8000;
    /** Less than this left is not worth asking with. */
    private static final long LEAST_MS = 250;
    private static final String TAG = "BounceReminders";
    private static final Pattern ID = Pattern.compile(
            "[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}");
    private static final Pattern DATE = Pattern.compile("\\d{4}-\\d{2}-\\d{2}");
    private static final SecureRandom RANDOM = new SecureRandom();

    private ReminderActions() {}

    /** A tap on Bounce or Snooze. Waits on the server, so never on the main thread. */
    static void act(Context context, Intent intent, ReminderServer.Request get, ReminderServer.Post post) {
        String account = intent.getStringExtra(ReminderAlarms.ACCOUNT);
        String reminderId = intent.getStringExtra(ReminderAlarms.REMINDER);
        String trackerId = intent.getStringExtra(ReminderAlarms.TRACKER);
        String dueOn = intent.getStringExtra(ReminderAlarms.DUE_ON);
        String body = intent.getStringExtra(ReminderAlarms.BODY);
        long ring = intent.getLongExtra(ReminderAlarms.RING, -1);
        long incarnation = intent.getLongExtra(ReminderAlarms.INCARNATION, 0);
        boolean satisfies = intent.getBooleanExtra(ReminderAlarms.SATISFIES, false);
        if (account == null || !id(reminderId) || !id(trackerId) || ring < 0) return;
        if (dueOn != null && !DATE.matcher(dueOn).matches()) dueOn = null;
        boolean taken;
        if (ReminderAlarms.ACTION_BOUNCE.equals(intent.getAction())) {
            long at = ReminderAlarms.now.getAsLong();
            // Before the due date's window it counts for none, and silences only the one-offs.
            String counts = satisfies ? dueOn : null;
            taken = ReminderAlarms.bounce(context, account, incarnation, reminderId, trackerId, ring, counts, uuidv7(at), at);
        } else if (ReminderAlarms.ACTION_SNOOZE.equals(intent.getAction())) {
            taken = ReminderAlarms.snooze(context, account, incarnation, reminderId, trackerId, ring, dueOn, body == null ? "" : body);
        } else {
            return;
        }
        if (!taken) return;
        // An open page takes it into its outbox at once.
        ReminderAlarms.tellPage(account);
        long deadline = SystemClock.elapsedRealtime() + budgetMs;
        if (send(context, account, get, post, deadline) > 0) landAlarms(context, account, get, deadline);
    }

    /**
     * Sends the account's Bounces and Snooze the server has not answered, until one finds no
     * server or time runs out. Returns how many it answered.
     */
    static int send(Context context, String account, ReminderServer.Request get, ReminderServer.Post post, long deadline) {
        JSONObject session = ReminderAlarms.session(context, account);
        if (session == null) return 0;
        String zone = null;
        boolean asked = false;
        int answered = 0;
        for (ReminderAlarms.Outgoing outgoing : ReminderAlarms.unsent(context, account)) {
            long left = deadline - SystemClock.elapsedRealtime();
            if (left < LEAST_MS) break;
            if (outgoing.bounce && !asked) {
                // Its date is the home's, in its zone as it is now: one changed on another device
                // since the app last said would date it wrongly for good.
                asked = true;
                try {
                    zone = homeZone(context, account, session, get, left);
                } catch (ReminderServer.Expired expired) {
                    ReminderAlarms.expired(context, account, session.optString("token"));
                    break;
                } catch (Exception unanswered) {
                    Log.i(TAG, "Not sent: " + unanswered.getClass().getSimpleName());
                    break;
                }
            }
            String path;
            JSONObject body;
            try {
                if (outgoing.bounce) {
                    // Without it, the app sends it instead.
                    if (zone == null) continue;
                    path = "/api/trackers/" + outgoing.item.getString(ReminderAlarms.TRACKER) + "/completions";
                    body = completion(outgoing.item, zone);
                } else {
                    path = "/api/reminders/" + outgoing.item.getString(ReminderAlarms.REMINDER) + "/snooze";
                    body = snooze(outgoing.item);
                }
            } catch (JSONException unreadable) {
                continue;
            }
            try {
                int status = ReminderCheck.within(() -> post.post(session, path, body, (int) left), left);
                if (!answers(status)) {
                    Log.i(TAG, "Not sent: HTTP " + status);
                    break;
                }
                ReminderAlarms.sent(context, account, outgoing);
                answered++;
            } catch (ReminderServer.Expired expired) {
                ReminderAlarms.expired(context, account, session.optString("token"));
                break;
            } catch (Exception unanswered) {
                // Offline, or held back by Doze: the rest would fare no better. The app sends them,
                // or the hourly refresh does.
                Log.i(TAG, "Not sent: " + unanswered.getClass().getSimpleName());
                break;
            }
        }
        return answered;
    }

    /**
     * The home's zone as the server has it now, which the phone keeps; the one kept when the server
     * does not say. Throws when it cannot be asked, as sending would fail too.
     */
    private static String homeZone(Context context, String account, JSONObject session, ReminderServer.Request get, long left)
            throws Exception {
        JSONObject answer = ReminderCheck.within(get, session, "/api/reminders/alarms", left);
        String said = zone(answer.optString("timeZone", null));
        if (said != null) ReminderAlarms.zoneIs(context, account, said);
        return said != null ? said : zone(ReminderAlarms.zone(context, account));
    }

    /** The account's alarms as the server has them now, with what was just sent. */
    private static void landAlarms(Context context, String account, ReminderServer.Request get, long deadline) {
        ReminderAlarms.Snapshot snapshot = ReminderAlarms.snapshot(context, account);
        long left = deadline - SystemClock.elapsedRealtime();
        if (snapshot == null || left < LEAST_MS) return;
        try {
            JSONObject answer = ReminderCheck.within(get, snapshot.session, "/api/reminders/alarms", left);
            JSONArray alarms = ReminderAlarms.validList(answer.opt("alarms"));
            if (alarms != null) ReminderAlarms.refreshed(context, account, snapshot.revision, alarms);
        } catch (ReminderServer.Expired expired) {
            ReminderAlarms.expired(context, account, snapshot.session.optString("token"));
        } catch (Exception unanswered) {
            // The refresh brings it later.
        }
    }

    /**
     * Whether the server has answered for good: taken, or refused in a way sending it again would
     * not change, such as a tracker or reminder that is gone. Anything else is sent again later.
     */
    static boolean answers(int status) {
        if (status >= 200 && status < 300) return true;
        return status >= 400 && status < 500 && status != 408 && status != 426 && status != 429;
    }

    /** A completion as the server takes it (`createCompletionSchema`), at the tap's instant. */
    static JSONObject completion(JSONObject bounce, String zone) throws JSONException {
        long at = bounce.getLong("at");
        SimpleDateFormat day = new SimpleDateFormat("yyyy-MM-dd", Locale.ROOT);
        day.setTimeZone(TimeZone.getTimeZone(zone));
        return new JSONObject()
                .put("id", bounce.getString("id"))
                .put("completedAt", instant(at))
                .put("timeKnown", true)
                .put("completedOn", day.format(new Date(at)))
                .put("zone", zone)
                .put("initial", false)
                .put("note", JSONObject.NULL);
    }

    /** A notification's Snooze as the server takes it (`notificationSnoozeSchema`). */
    static JSONObject snooze(JSONObject snooze) throws JSONException {
        Object dueOn = snooze.opt(ReminderAlarms.DUE_ON);
        return new JSONObject()
                .put("until", instant(snooze.getLong("until")))
                .put("snoozedFor", dueOn instanceof String ? dueOn : JSONObject.NULL)
                .put("ringAt", instant(snooze.getLong(ReminderAlarms.RING)));
    }

    /** A zone this phone knows by that name, or null. */
    private static String zone(String zone) {
        return zone != null && TimeZone.getTimeZone(zone).getID().equals(zone) ? zone : null;
    }

    private static String instant(long at) {
        SimpleDateFormat format = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.ROOT);
        format.setTimeZone(TimeZone.getTimeZone("UTC"));
        return format.format(new Date(at));
    }

    private static boolean id(String value) {
        return value != null && ID.matcher(value).matches();
    }

    /** A UUIDv7 (RFC 9562) for the instant, as the web app makes its ids. */
    static String uuidv7(long at) {
        byte[] bytes = new byte[16];
        RANDOM.nextBytes(bytes);
        for (int index = 0; index < 6; index++) bytes[index] = (byte) (at >>> (8 * (5 - index)));
        bytes[6] = (byte) ((bytes[6] & 0x0f) | 0x70);
        bytes[8] = (byte) ((bytes[8] & 0x3f) | 0x80);
        StringBuilder id = new StringBuilder(36);
        for (int index = 0; index < 16; index++) {
            if (index == 4 || index == 6 || index == 8 || index == 10) id.append('-');
            id.append(String.format(Locale.ROOT, "%02x", bytes[index]));
        }
        return id.toString();
    }
}
