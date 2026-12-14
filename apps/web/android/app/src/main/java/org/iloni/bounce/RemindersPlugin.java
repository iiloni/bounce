package org.iloni.bounce;

import android.Manifest;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.app.NotificationManagerCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.function.Consumer;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The web app's side of the phone's reminders: what to ring, for whom, and what was tapped, a
 * notification's Bounce and Snooze included.
 */
@CapacitorPlugin(
        name = "Reminders",
        permissions = @Permission(alias = "notifications", strings = Manifest.permission.POST_NOTIFICATIONS))
public class RemindersPlugin extends Plugin {
    // Setting the alarms again can wait a few seconds on the server; the bridge must not.
    private final ExecutorService alarms = Executors.newSingleThreadExecutor();
    // A notification's button while the page is open, which the page takes into its outbox at once.
    private final Consumer<String> acted = account -> notifyListeners("action", new JSObject().put("userId", account));

    @Override
    public void load() {
        ReminderAlarms.acted = acted;
        opened(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        opened(intent);
    }

    @Override
    protected void handleOnDestroy() {
        if (ReminderAlarms.acted == acted) ReminderAlarms.acted = null;
        alarms.shutdown();
    }

    private void update() {
        if (!alarms.isShutdown()) alarms.execute(() -> ReminderAlarms.update(getContext(), ReminderServer.HTTP));
    }

    /** A tapped notification opens its tracker, once the web app is there to hear of it. */
    private void opened(Intent intent) {
        if (intent == null || !ReminderAlarms.ACTION_OPEN.equals(intent.getAction())) return;
        String trackerId = intent.getStringExtra(ReminderAlarms.TRACKER);
        String account = intent.getStringExtra(ReminderAlarms.ACCOUNT);
        if (trackerId == null || account == null) return;
        // A rotation or a return from the background must not open it again.
        intent.setAction(Intent.ACTION_MAIN);
        // The web app opens it as the account whose reminder it is, which may not be the one showing.
        notifyListeners("open", new JSObject().put("trackerId", trackerId).put("userId", account), true);
    }

    private String permission() {
        if (NotificationManagerCompat.from(getContext()).areNotificationsEnabled()) {
            // The app may notify, with its Reminders channel turned off.
            return ReminderAlarms.channelBlocked(getContext()) ? "denied" : "granted";
        }
        boolean askable = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && getPermissionState("notifications") != PermissionState.DENIED;
        return askable ? "prompt" : "denied";
    }

    private JSObject state() {
        return new JSObject()
                .put("enabled", ReminderAlarms.enabled(getContext()))
                .put("chosen", ReminderAlarms.chosen(getContext()))
                .put("permission", permission())
                .put("exact", ReminderAlarms.exact(getContext()));
    }

    @PluginMethod
    public void status(PluginCall call) {
        call.resolve(state());
    }

    @PluginMethod
    public void enable(PluginCall call) {
        if ("prompt".equals(permission())) {
            requestPermissionForAlias("notifications", call, "asked");
            return;
        }
        asked(call);
    }

    @PermissionCallback
    private void asked(PluginCall call) {
        ReminderAlarms.setEnabled(getContext(), "granted".equals(permission()));
        update();
        call.resolve(state());
    }

    @PluginMethod
    public void disable(PluginCall call) {
        ReminderAlarms.setEnabled(getContext(), false);
        update();
        call.resolve(state());
    }

    /** Everything the phone needs to ring an account's reminders without the app, and to ask about them. */
    @PluginMethod
    public void sync(PluginCall call) {
        String account = call.getString("account");
        JSArray given = call.getArray("alarms");
        if (account == null || account.isEmpty() || given == null) {
            call.reject("The reminders name no account.");
            return;
        }
        try {
            JSONArray alarms = ReminderAlarms.validList(new JSONArray(given.toString()));
            if (alarms == null) {
                call.reject("The reminders could not be read.");
                return;
            }
            Set<String> changed = strings(call.getArray("changed", new JSArray()));
            Set<String> deleted = strings(call.getArray("deleted", new JSArray()));
            Set<String> bounced = strings(call.getArray("bounced", new JSArray()));
            Map<String, Long> snoozed = new HashMap<>();
            JSArray taken = call.getArray("snoozed", new JSArray());
            for (int index = 0; index < taken.length(); index++) {
                JSONObject snooze = taken.optJSONObject(index);
                if (snooze != null) snoozed.put(snooze.optString(ReminderAlarms.REMINDER), snooze.optLong("until"));
            }
            Integer minutes = call.getInt("snoozeMinutes");
            ReminderAlarms.Settings settings =
                    new ReminderAlarms.Settings(call.getString("timeZone"), minutes == null ? 0 : minutes);
            JSONObject session = new JSONObject()
                    .put("server", call.getString("server", ""))
                    .put("token", call.getString("token", ""))
                    .put("protocol", call.getString("protocol", ""));
            ReminderAlarms.sync(getContext(), account, call.getString("label", ""),
                    Boolean.TRUE.equals(call.getBoolean("unsent", false)), session, alarms,
                    // An app from before it said so replaces the list, as it did.
                    !Boolean.FALSE.equals(call.getBoolean("complete", true)), changed, deleted,
                    settings, bounced, snoozed);
        } catch (JSONException unreadable) {
            call.reject("The reminders could not be read.");
            return;
        }
        update();
        call.resolve();
    }

    /** The Bounces and Snoozes tapped on the account's notifications that the app has not taken yet. */
    @PluginMethod
    public void pendingActions(PluginCall call) {
        String account = call.getString("account");
        if (account == null || account.isEmpty()) {
            call.reject("No account was given.");
            return;
        }
        JSONObject pending = ReminderAlarms.pending(getContext(), account);
        try {
            call.resolve(JSObject.fromJSONObject(pending));
        } catch (JSONException unreadable) {
            call.reject("The notifications' buttons could not be read.");
        }
    }

    private static Set<String> strings(JSArray given) {
        Set<String> strings = new HashSet<>();
        for (int index = 0; index < given.length(); index++) strings.add(given.optString(index));
        return strings;
    }

    /** The accounts signed in on the phone. Any other it keeps was signed out without saying. */
    @PluginMethod
    public void retain(PluginCall call) {
        JSArray given = call.getArray("accounts");
        if (given == null) {
            call.reject("No accounts were given.");
            return;
        }
        ReminderAlarms.retain(getContext(), strings(given));
        update();
        call.resolve();
    }

    @PluginMethod
    public void clear(PluginCall call) {
        ReminderAlarms.clear(getContext(), call.getString("account"));
        update();
        call.resolve();
    }

    @PluginMethod
    public void test(PluginCall call) {
        ReminderAlarms.test(getContext());
        call.resolve();
    }

    /** Android's own settings: the app's notifications, or its permission to ring exactly. */
    @PluginMethod
    public void openSettings(PluginCall call) {
        String page = call.getString("page", "notifications");
        String packageName = getContext().getPackageName();
        Intent intent;
        if ("exact".equals(page) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            intent = new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:" + packageName));
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && ReminderAlarms.channelBlocked(getContext())) {
            intent = new Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                    .putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
                    .putExtra(Settings.EXTRA_CHANNEL_ID, ReminderAlarms.channelId());
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                    .putExtra(Settings.EXTRA_APP_PACKAGE, packageName);
        } else {
            intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + packageName));
        }
        try {
            getActivity().startActivity(intent);
            call.resolve();
        } catch (ActivityNotFoundException missing) {
            call.reject("This phone has no such settings.");
        }
    }
}
