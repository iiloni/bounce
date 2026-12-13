package org.iloni.bounce;

import android.content.Context;
import android.os.SystemClock;
import android.util.Log;
import java.util.List;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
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
    /** What each check came to, for testing on a phone in Doze (`docs/android.md`). */
    private static final String TAG = "BounceReminders";

    private ReminderCheck() {}

    static void ring(Context context, List<ReminderAlarms.Due> due, ReminderServer.Request request) {
        if (due.isEmpty()) return;
        long deadline = SystemClock.elapsedRealtime() + budgetMs;
        boolean moved = false;
        for (ReminderAlarms.Due ring : due) {
            Answer answer = ask(context, ring, request, deadline);
            moved |= answer.moved;
            if (answer.rings) ReminderAlarms.post(context, ring);
        }
        // The server's word moved some rings. What comes due by it now stands, by its own word.
        if (moved) {
            for (ReminderAlarms.Due ring : ReminderAlarms.schedule(context)) ReminderAlarms.post(context, ring);
        }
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

    private static Answer ask(Context context, ReminderAlarms.Due ring, ReminderServer.Request request, long deadline) {
        // The phone's own changes are newer than anything the server could say.
        if (ring.unsent) return unchecked("changes wait to be sent");
        JSONObject session = ReminderAlarms.session(context, ring.account);
        long left = deadline - SystemClock.elapsedRealtime();
        if (session == null) return unchecked("no session, or not unlocked since a restart");
        if (left < LEAST_MS) return unchecked("no time left to ask");
        String path = "/api/reminders/" + ring.reminderId + "/ring?at=" + ring.at;
        try {
            JSONObject answer = within(request, session, path, left);
            boolean stands = answer.getBoolean("stands");
            JSONObject alarm = answer.isNull("alarm") ? null : answer.getJSONObject("alarm");
            boolean moved = ReminderAlarms.checked(context, ring.account, ring.revision, ring.reminderId, alarm);
            Log.i(TAG, stands ? "Checked: it stands" : "Checked: it no longer stands");
            return new Answer(stands, moved);
        } catch (ReminderServer.Expired expired) {
            ReminderAlarms.expired(context, ring.account, session.optString("token"));
            return unchecked("the session expired");
        } catch (Exception unanswered) {
            // Its kind tells a timeout from no network, as in Doze. Its message may name the server.
            return unchecked(unanswered.getClass().getSimpleName());
        }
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
