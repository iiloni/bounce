package org.iloni.bounce;

import android.content.Context;
import android.os.SystemClock;
import android.util.Log;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Asks the server, as rings come due, whether each still stands (ADR 0007), so a chore done on
 * another device does not ring here. A phone that cannot tell in a few seconds rings anyway:
 * offline, held back by Doze, not yet unlocked since a restart, signed out on the server, or with
 * changes of its own the server has not taken yet. A reminder is never dropped for want of an
 * answer.
 */
final class ReminderCheck {
    /** For every ring that came due at once, from the alarm going off. Tests shorten it. */
    static volatile long budgetMs = 4000;
    /** Less than this left is not worth asking with. */
    private static final long LEAST_MS = 250;
    /** Answers that move rings can bring others due, which are asked about in turn, this often. */
    private static final int ROUNDS = 3;
    /** What each check came to, for testing on a phone in Doze (`docs/android.md`). */
    private static final String TAG = "BounceReminders";

    private ReminderCheck() {}

    static void ring(Context context, List<ReminderAlarms.Due> due, ReminderServer.Request request) {
        long deadline = SystemClock.elapsedRealtime() + budgetMs;
        // Per account, the revision its rings came due under and the one the answers kept left it at.
        Map<String, long[]> kept = new HashMap<>();
        List<ReminderAlarms.Due> asking = due;
        for (int round = 0; round < ROUNDS && !asking.isEmpty(); round++) {
            boolean moved = false;
            for (ReminderAlarms.Due ring : asking) {
                Answer answer = ask(context, ring, request, deadline, kept);
                moved |= answer.moved;
                if (answer.rings) ReminderAlarms.deliver(context, ring);
            }
            // The server's word moved some rings, and others may have come due meanwhile, of any
            // account: each is asked about in turn, in what is left of the time.
            asking = moved ? ReminderAlarms.schedule(context) : Collections.emptyList();
        }
        if (!asking.isEmpty()) unchecked("no rounds left to ask");
        for (ReminderAlarms.Due ring : asking) ReminderAlarms.deliver(context, ring);
    }

    private static final class Answer {
        final boolean rings;
        final boolean moved;

        Answer(boolean rings, boolean moved) {
            this.rings = rings;
            this.moved = moved;
        }
    }

    private static final Answer UNKNOWN = new Answer(true, false);

    private static Answer ask(
            Context context, ReminderAlarms.Due ring, ReminderServer.Request request, long deadline, Map<String, long[]> kept) {
        // The phone's own changes are newer than anything the server could say.
        if (ring.unsent) return unchecked("changes wait to be sent");
        JSONObject session = ReminderAlarms.session(context, ring.account);
        long left = deadline - SystemClock.elapsedRealtime();
        if (session == null) return unchecked("no session, or not unlocked since a restart");
        if (left < LEAST_MS) return unchecked("no time left to ask");
        String path = "/api/reminders/" + ring.reminderId + "/ring?at=" + ring.at;
        try {
            JSONObject answer = within(request, session, path, left);
            boolean stands = stands(answer);
            JSONObject alarm = alarm(answer, ring.reminderId, stands);
            // The answers about the account's other rings due with this one changed only those.
            long[] chain = kept.get(ring.account);
            long revision = chain != null && chain[0] == ring.revision ? chain[1] : ring.revision;
            long after = ReminderAlarms.checked(context, ring.account, revision, ring.reminderId, alarm);
            // The app handed over a list meanwhile, which may say otherwise: the ring is the phone's.
            if (after == ReminderAlarms.STALE) return unchecked("the phone's list changed meanwhile");
            kept.put(ring.account, new long[] {ring.revision, after});
            Log.i(TAG, stands ? "Checked: it stands" : "Checked: it no longer stands");
            return new Answer(stands, true);
        } catch (ReminderServer.Expired expired) {
            ReminderAlarms.expired(context, ring.account, session.optString("token"));
            return unchecked("the session expired");
        } catch (Exception unanswered) {
            // Its kind tells a timeout from no network, as in Doze. Its message may name the server.
            return unchecked(unanswered.getClass().getSimpleName());
        }
    }

    /** The answer's word, as `reminderRingCheckSchema` has it, or a throw for anything else. */
    private static boolean stands(JSONObject answer) throws JSONException {
        Object stands = answer.opt("stands");
        if (!(stands instanceof Boolean)) throw new JSONException("Not a check's answer");
        return (Boolean) stands;
    }

    /** The reminder's alarm, null when it is gone; a throw when it is not one, or not this reminder's. */
    private static JSONObject alarm(JSONObject answer, String reminderId, boolean stands) throws JSONException {
        if (!answer.has("alarm")) throw new JSONException("Not a check's answer");
        if (answer.isNull("alarm")) {
            if (stands) throw new JSONException("A ring that stands has its reminder");
            return null;
        }
        JSONObject alarm = answer.optJSONObject("alarm");
        if (alarm == null || !ReminderAlarms.valid(alarm) || !reminderId.equals(alarm.optString(ReminderAlarms.REMINDER))) {
            throw new JSONException("Not this reminder's alarm");
        }
        return alarm;
    }

    private static Answer unchecked(String why) {
        Log.i(TAG, "Ringing unchecked: " + why);
        return UNKNOWN;
    }

    /** The answer, or a timeout once `left` has passed, however the connection hangs. */
    private static JSONObject within(
            ReminderServer.Request request, JSONObject session, String path, long left) throws Exception {
        ExecutorService asking = Executors.newSingleThreadExecutor();
        try {
            Future<JSONObject> answer = asking.submit(() -> request.get(session, path, (int) left));
            return answer.get(left, TimeUnit.MILLISECONDS);
        } catch (ExecutionException failed) {
            Throwable cause = failed.getCause();
            throw cause instanceof Exception ? (Exception) cause : failed;
        } finally {
            asking.shutdownNow();
        }
    }
}
