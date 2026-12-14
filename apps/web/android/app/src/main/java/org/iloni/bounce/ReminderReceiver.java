package org.iloni.bounce;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;

/**
 * The alarm going off, a notification's Bounce or Snooze, and whatever moves the alarms: a restart
 * (which drops them, and arrives before the phone is first unlocked), an update of the app, a
 * change of clock or zone, or of the permission to ring exactly. Each sets them again and rings
 * what came due, asking the server for a few seconds first. A button is kept on the phone at once
 * and sent to the server for a few seconds (`ReminderActions`).
 */
public class ReminderReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        PendingResult result = goAsync();
        Context app = context.getApplicationContext();
        String action = intent.getAction();
        boolean button = ReminderAlarms.ACTION_BOUNCE.equals(action) || ReminderAlarms.ACTION_SNOOZE.equals(action);
        new Thread(() -> {
            try {
                if (button) ReminderActions.act(app, intent, ReminderServer.HTTP, ReminderServer.HTTP_POST);
                else ReminderAlarms.update(app, ReminderServer.HTTP);
            } catch (RuntimeException error) {
                Log.e("BounceReminders", button ? "Could not take a notification's button" : "Could not ring reminders", error);
            } finally {
                if (result != null) result.finish();
            }
        }, "Bounce reminders").start();
    }
}
