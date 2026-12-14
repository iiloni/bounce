package org.iloni.bounce;

import android.app.job.JobParameters;
import android.app.job.JobService;
import android.content.Context;
import android.os.SystemClock;
import java.util.function.BooleanSupplier;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Asks the server for each account's alarms every hour, so what was set or done on another device
 * reaches a phone whose app stays closed (GET /api/reminders/alarms). The check before each ring
 * catches the rest. First it sends what a notification's Bounce or Snooze did that the server has
 * not had yet, from a phone that was offline then.
 */
public class ReminderRefreshService extends JobService {
    private static final int TIMEOUT_MS = 20_000;

    private volatile JobParameters running;

    @Override
    public boolean onStartJob(JobParameters job) {
        running = job;
        new Thread(() -> {
            refresh(this, () -> running == job, ReminderServer.HTTP, ReminderServer.HTTP_POST);
            if (running == job) jobFinished(job, false);
        }, "Bounce reminder refresh").start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters job) {
        running = null;
        // Nothing is half kept by stopping; the next hour tries again.
        return false;
    }

    static void refresh(Context context, BooleanSupplier active, ReminderServer.Request request) {
        refresh(context, active, request, (session, path, body, timeout) -> {
            throw new java.io.IOException("Nothing sends");
        });
    }

    static void refresh(Context context, BooleanSupplier active, ReminderServer.Request request, ReminderServer.Post post) {
        if (!ReminderAlarms.enabled(context)) return;
        for (String account : ReminderAlarms.withUnsent(context)) {
            if (!active.getAsBoolean()) return;
            ReminderActions.send(context, account, request, post, SystemClock.elapsedRealtime() + TIMEOUT_MS);
        }
        for (ReminderAlarms.Snapshot account : ReminderAlarms.refreshable(context)) {
            if (!active.getAsBoolean()) return;
            try {
                JSONObject answer = request.get(account.session, "/api/reminders/alarms", TIMEOUT_MS);
                JSONArray alarms = ReminderAlarms.validList(answer.opt("alarms"));
                if (alarms == null) throw new JSONException("Not the server's alarms");
                // A job Android stopped keeps nothing more.
                if (!active.getAsBoolean()) return;
                // Kept, with the alarm set for it, only if nothing newer reached the phone while it
                // was asked for.
                ReminderAlarms.refreshed(context, account.account, account.revision, alarms);
            } catch (ReminderServer.Expired expired) {
                ReminderAlarms.expired(context, account.account, account.session.optString("token"));
            } catch (Exception unavailable) {
                // Offline, a server being restored, or an answer that is not the server's: what the
                // phone has stands.
            }
        }
        if (active.getAsBoolean()) ReminderAlarms.update(context, request);
    }
}
