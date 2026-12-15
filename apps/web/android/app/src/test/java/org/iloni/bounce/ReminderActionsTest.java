package org.iloni.bounce;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.Shadows;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowAlarmManager;
import org.robolectric.shadows.ShadowNotificationManager;

/** A notification's Bounce and Snooze (ADR 0007): offline, with the app closed, per account. */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = {24, 36})
public class ReminderActionsTest {
    private static final String ADA = "ada";
    private static final String BOB = "bob";
    private static final String SHEETS = "019bd4c0-0000-7000-8000-000000000001";
    private static final String FILTER = "019bd4c0-0000-7000-8000-000000000002";
    private static final String TRACKER = "019bd4c0-0000-7000-8000-0000000000aa";
    private static final String CAR = "019bd4c0-0000-7000-8000-0000000000bb";
    private static final String DUE = "2027-01-16";
    private static final String NEXT = "2027-01-30";
    private static final long NOW = 1_800_000_000_000L;
    private static final long MINUTE = 60_000L;
    private static final long HOUR = 60 * MINUTE;
    private static final Pattern UUID_V7 =
            Pattern.compile("[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}");

    private Context context;
    private ShadowNotificationManager notifications;
    private ShadowAlarmManager timers;
    private long now;
    private final List<String> asked = Collections.synchronizedList(new ArrayList<>());
    private final List<String> posted = Collections.synchronizedList(new ArrayList<>());
    private final List<JSONObject> bodies = Collections.synchronizedList(new ArrayList<>());
    private final List<String> told = Collections.synchronizedList(new ArrayList<>());

    @Before
    public void setup() {
        context = RuntimeEnvironment.getApplication();
        now = NOW;
        ReminderAlarms.now = () -> now;
        ReminderCheck.budgetMs = 4000;
        ShadowAlarmManager.setCanScheduleExactAlarms(true);
        ReminderAlarms.clear(context, null);
        ReminderAlarms.setEnabled(context, true);
        ReminderAlarms.acted = told::add;
        notifications = Shadows.shadowOf(context.getSystemService(NotificationManager.class));
        timers = Shadows.shadowOf(context.getSystemService(AlarmManager.class));
    }

    @After
    public void restore() {
        ReminderAlarms.now = System::currentTimeMillis;
        ReminderAlarms.acted = null;
    }

    /** A reminder of the tracker, each ring for a due date. */
    private static JSONObject alarm(String id, String tracker, Object... rings) throws Exception {
        JSONArray list = new JSONArray();
        for (int index = 0; index < rings.length; index += 2) {
            list.put(new JSONObject()
                    .put("at", rings[index])
                    .put("body", "Due tomorrow")
                    .put("dueOn", rings[index + 1] == null ? JSONObject.NULL : rings[index + 1])
                    .put("satisfies", rings[index + 1] != null));
        }
        return new JSONObject().put("reminderId", id).put("trackerId", tracker).put("title", "Bed sheets").put("rings", list);
    }

    /** The alarm with every ring before its due date's window, which a Bounce on that day misses. */
    private static JSONObject early(JSONObject alarm) throws Exception {
        JSONArray rings = alarm.getJSONArray("rings");
        for (int index = 0; index < rings.length(); index++) rings.getJSONObject(index).put("satisfies", false);
        return alarm;
    }

    private static JSONObject session(String account) throws Exception {
        return new JSONObject().put("server", "https://bounce.example").put("token", "token-" + account).put("protocol", "2");
    }

    private void sync(String account, ReminderAlarms.Settings settings, JSONObject... alarms) throws Exception {
        sync(account, settings, Set.of(), Map.of(), alarms);
    }

    private void sync(String account, ReminderAlarms.Settings settings, Set<String> bounced, Map<String, Long> snoozed,
            JSONObject... alarms) throws Exception {
        JSONArray list = new JSONArray();
        for (JSONObject alarm : alarms) list.put(alarm);
        ReminderAlarms.sync(context, account, account.toUpperCase(), false, session(account), list, true, Set.of(), Set.of(),
                settings, bounced, snoozed);
    }

    /** A list from the app that vouches only for `changed`, as one made before its rows caught up. */
    private void partial(String account, Set<String> changed, Set<String> bounced, JSONObject... alarms) throws Exception {
        JSONArray list = new JSONArray();
        for (JSONObject alarm : alarms) list.put(alarm);
        ReminderAlarms.sync(context, account, account.toUpperCase(), false, session(account), list, false, changed, Set.of(),
                berlin(15), bounced, Map.of());
    }

    private static ReminderAlarms.Settings berlin(int minutes) {
        return new ReminderAlarms.Settings("Pacific/Honolulu", minutes);
    }

    private final ReminderServer.Request offline = (session, path, timeout) -> {
        asked.add(path);
        throw new IOException("offline");
    };

    private final ReminderServer.Post unreachable = (session, path, body, timeout) -> {
        posted.add(path);
        throw new IOException("offline");
    };

    private ReminderServer.Post answering(int status) {
        return (session, path, body, timeout) -> {
            posted.add(path);
            bodies.add(body);
            return status;
        };
    }

    private ReminderServer.Request answers(boolean stands, JSONObject alarm) {
        return (session, path, timeout) -> {
            asked.add(path);
            return new JSONObject().put("stands", stands).put("alarm", alarm == null ? JSONObject.NULL : alarm);
        };
    }

    private ReminderServer.Request listing(JSONObject... alarms) {
        return listingIn("Pacific/Honolulu", alarms);
    }

    /** The server's alarms, with the home's zone as it has it now: none for null. */
    private ReminderServer.Request listingIn(String zone, JSONObject... alarms) {
        return (session, path, timeout) -> {
            asked.add(path);
            JSONArray list = new JSONArray();
            for (JSONObject alarm : alarms) list.put(alarm);
            JSONObject answer = new JSONObject().put("alarms", list);
            if (zone != null) answer.put("timeZone", zone);
            return answer;
        };
    }

    private Notification shown(String account, String reminderId) {
        return notifications.getNotification(ReminderAlarms.key(account, reminderId), 0);
    }

    private long nextTimer() {
        ShadowAlarmManager.ScheduledAlarm timer = timers.peekNextScheduledAlarm();
        return timer == null ? -1 : timer.triggerAtTime;
    }

    /** The intent of the shown notification's button, as Android would deliver it. */
    private Intent button(String account, String reminderId, String label) {
        Notification notification = shown(account, reminderId);
        assertNotNull(notification);
        for (Notification.Action action : notification.actions) {
            if (label.contentEquals(action.title)) return Shadows.shadowOf(action.actionIntent).getSavedIntent();
        }
        throw new AssertionError("No " + label + " button");
    }

    private void ringAndClear() {
        asked.clear();
        ReminderAlarms.update(context, offline);
        asked.clear();
    }

    private JSONObject pending(String account) {
        return ReminderAlarms.pending(context, account);
    }

    @Test
    public void aRingOffersBounceAndSnoozeForItsAccountAndDueDate() throws Exception {
        sync(ADA, berlin(15), alarm(SHEETS, TRACKER, NOW - MINUTE, DUE));
        ringAndClear();
        Notification notification = shown(ADA, SHEETS);
        assertEquals(2, notification.actions.length);
        Intent bounce = button(ADA, SHEETS, "Bounce");
        assertEquals(ReminderAlarms.ACTION_BOUNCE, bounce.getAction());
        assertEquals(ReminderReceiver.class.getName(), bounce.getComponent().getClassName());
        assertEquals(ADA, bounce.getStringExtra(ReminderAlarms.ACCOUNT));
        assertEquals(SHEETS, bounce.getStringExtra(ReminderAlarms.REMINDER));
        assertEquals(TRACKER, bounce.getStringExtra(ReminderAlarms.TRACKER));
        assertEquals(NOW - MINUTE, bounce.getLongExtra(ReminderAlarms.RING, 0));
        assertEquals(DUE, bounce.getStringExtra(ReminderAlarms.DUE_ON));
        assertEquals(ReminderAlarms.ACTION_SNOOZE, button(ADA, SHEETS, "Snooze").getAction());
    }

    @Test
    public void bounceOfflineKeepsACompletionAndSilencesWhatItSatisfied() throws Exception {
        JSONObject sheets = alarm(SHEETS, TRACKER, NOW - MINUTE, DUE, NOW + HOUR, DUE, NOW + 2 * HOUR, NEXT);
        JSONObject oneOff = alarm(FILTER, TRACKER, NOW + 30 * MINUTE, null);
        JSONObject car = alarm("019bd4c0-0000-7000-8000-000000000003", CAR, NOW + 45 * MINUTE, DUE);
        sync(ADA, berlin(15), sheets, oneOff, car);
        ringAndClear();
        ReminderActions.act(context, button(ADA, SHEETS, "Bounce"), offline, unreachable);

        assertNull(shown(ADA, SHEETS));
        assertEquals(List.of(ADA), told);
        JSONArray completions = pending(ADA).getJSONArray("completions");
        assertEquals(1, completions.length());
        JSONObject completion = completions.getJSONObject(0);
        assertTrue(UUID_V7.matcher(completion.getString("id")).matches());
        assertEquals(Long.toHexString(NOW), completion.getString("id").replace("-", "").substring(0, 12).replaceFirst("^0+", ""));
        assertEquals(TRACKER, completion.getString("trackerId"));
        assertEquals(NOW, completion.getLong("at"));
        // The server was tried for the home's zone, and the rest waits for the app or the refresh.
        assertEquals(List.of("/api/reminders/alarms"), asked);
        assertTrue(posted.isEmpty());

        // The tracker's one-off and its rings for that due date are spent unrung, also when a
        // list from before the Bounce comes back; the car's, and the next due date's, ring.
        sync(ADA, berlin(15), sheets, oneOff, car);
        for (long at : new long[] {NOW + 30 * MINUTE, NOW + 45 * MINUTE, NOW + HOUR, NOW + 2 * HOUR}) {
            now = at;
            context.getSystemService(NotificationManager.class).cancelAll();
            ReminderAlarms.update(context, offline);
            boolean car_ = at == NOW + 45 * MINUTE;
            boolean next = at == NOW + 2 * HOUR;
            assertEquals("ring at +" + (at - NOW) / MINUTE, car_ || next, notifications.size() == 1);
        }
    }

    @Test
    public void aBounceIsTakenOncePerRingAndOnlyForTheAccountThatRangIt() throws Exception {
        sync(ADA, berlin(15), alarm(SHEETS, TRACKER, NOW - MINUTE, DUE));
        sync(BOB, berlin(15), alarm(FILTER, CAR, NOW - MINUTE, DUE));
        ringAndClear();
        Intent bounce = button(ADA, SHEETS, "Bounce");
        Intent bobs = button(BOB, FILTER, "Bounce");
        ReminderActions.act(context, bounce, offline, unreachable);
        ReminderActions.act(context, bounce, offline, unreachable);
        assertEquals(1, pending(ADA).getJSONArray("completions").length());
        assertEquals(0, pending(BOB).getJSONArray("completions").length());
        assertNotNull(shown(BOB, FILTER));

        // Bob signs out, and in again: his old notification's button is not his new account's.
        ReminderAlarms.clear(context, BOB);
        sync(BOB, berlin(15), alarm(FILTER, CAR, NOW + HOUR, DUE));
        ReminderActions.act(context, bobs, offline, unreachable);
        assertEquals(0, pending(BOB).getJSONArray("completions").length());
        assertEquals(List.of(ADA), told);
    }

    @Test
    public void bounceOnlineSendsTheCompletionInTheHomesZoneAndTakesTheServersList() throws Exception {
        JSONObject sheets = alarm(SHEETS, TRACKER, NOW - MINUTE, DUE, NOW + HOUR, DUE);
        JSONObject oneOff = alarm(FILTER, TRACKER, NOW + 2 * HOUR, null);
        sync(ADA, berlin(15), sheets, oneOff);
        ringAndClear();
        JSONObject after = alarm(SHEETS, TRACKER, NOW + 14 * 24 * HOUR, NEXT);
        ReminderActions.act(context, button(ADA, SHEETS, "Bounce"), listing(after, alarm(FILTER, TRACKER)), answering(201));

        String id = pending(ADA).getJSONArray("completions").getJSONObject(0).getString("id");
        assertEquals(List.of("/api/trackers/" + TRACKER + "/completions"), posted);
        JSONObject body = bodies.get(0);
        assertEquals(id, body.getString("id"));
        assertEquals("2027-01-15T08:00:00.000Z", body.getString("completedAt"));
        assertTrue(body.getBoolean("timeKnown"));
        // 22:00 the evening before, in the home's zone.
        assertEquals("2027-01-14", body.getString("completedOn"));
        assertEquals("Pacific/Honolulu", body.getString("zone"));
        assertFalse(body.getBoolean("initial"));
        assertTrue(body.isNull("note"));
        // Its zone first, then the list with the completion.
        assertEquals(List.of("/api/reminders/alarms", "/api/reminders/alarms"), asked);
        assertEquals(NOW + 14 * 24 * HOUR, nextTimer());
        // The app still takes it into its outbox, which the id keeps from logging it twice.
        assertEquals(1, pending(ADA).getJSONArray("completions").length());

        // Its hold is lifted, so a one-off set afterwards rings.
        JSONObject later = alarm(FILTER, TRACKER, NOW + 3 * HOUR, null);
        sync(ADA, berlin(15), after, later);
        now = NOW + 3 * HOUR;
        ReminderAlarms.update(context, answers(true, later));
        assertNotNull(shown(ADA, FILTER));
    }

    @Test
    public void aBounceWaitsForTheAppWithoutTheHomesZone() throws Exception {
        sync(ADA, new ReminderAlarms.Settings(null, 0), alarm(SHEETS, TRACKER, NOW - MINUTE, DUE));
        ringAndClear();
        ReminderActions.act(context, button(ADA, SHEETS, "Bounce"), listingIn(null), answering(201));
        assertTrue(posted.isEmpty());
        assertEquals(1, pending(ADA).getJSONArray("completions").length());
    }

    @Test
    public void aBounceIsDatedInTheZoneTheServerHasNowWhichThePhoneKeeps() throws Exception {
        sync(ADA, berlin(15), alarm(SHEETS, TRACKER, NOW - MINUTE, DUE));
        ringAndClear();
        // Moved on another device since the app last said.
        ReminderActions.act(context, button(ADA, SHEETS, "Bounce"), listingIn("Asia/Tokyo"), answering(201));
        JSONObject body = bodies.get(0);
        assertEquals("Asia/Tokyo", body.getString("zone"));
        // 17:00 in Tokyo.
        assertEquals("2027-01-15", body.getString("completedOn"));
        assertEquals("Asia/Tokyo", ReminderAlarms.zone(context, ADA));
    }

    @Test
    public void aBounceBeforeTheDueDatesWindowSilencesOnlyTheOneOffs() throws Exception {
        JSONObject sheets = early(alarm(SHEETS, TRACKER, NOW - MINUTE, DUE, NOW + HOUR, DUE));
        JSONObject oneOff = alarm(FILTER, TRACKER, NOW + 30 * MINUTE, null);
        sync(ADA, berlin(15), sheets, oneOff);
        ringAndClear();
        Intent bounce = button(ADA, SHEETS, "Bounce");
        assertFalse(bounce.getBooleanExtra(ReminderAlarms.SATISFIES, true));
        ReminderActions.act(context, bounce, offline, unreachable);
        // A completion that counts for nothing still cancels the one-off.
        now = NOW + 30 * MINUTE;
        ReminderAlarms.update(context, offline);
        assertNull(shown(ADA, FILTER));
        now = NOW + HOUR;
        ReminderAlarms.update(context, offline);
        assertNotNull(shown(ADA, SHEETS));
    }

    @Test
    public void aServerListAskedForBeforeTheBounceWasSentDoesNotLiftItsHold() throws Exception {
        JSONObject sheets = alarm(SHEETS, TRACKER, NOW - MINUTE, DUE, NOW + HOUR, DUE);
        sync(ADA, berlin(15), sheets);
        ringAndClear();
        ReminderAlarms.Snapshot before = ReminderAlarms.snapshot(context, ADA);
        // The home's zone is answered, and then the connection goes.
        ReminderServer.Request zoneOnly = (session, path, timeout) -> {
            if (!asked.isEmpty()) return offline.get(session, path, timeout);
            return listing().get(session, path, timeout);
        };
        ReminderActions.act(context, button(ADA, SHEETS, "Bounce"), zoneOnly, answering(201));
        assertEquals(List.of("/api/trackers/" + TRACKER + "/completions"), posted);
        assertFalse(ReminderAlarms.refreshed(context, ADA, before.revision, new JSONArray().put(sheets)));
        now = NOW + HOUR;
        ReminderAlarms.update(context, answers(true, sheets));
        assertNull(shown(ADA, SHEETS));
    }

    @Test
    public void theAppsListAcknowledgesABounceItHasInItsOutbox() throws Exception {
        JSONObject sheets = alarm(SHEETS, TRACKER, NOW - MINUTE, DUE, NOW + HOUR, DUE);
        sync(ADA, berlin(15), sheets);
        ringAndClear();
        ReminderActions.act(context, button(ADA, SHEETS, "Bounce"), offline, unreachable);
        String id = pending(ADA).getJSONArray("completions").getJSONObject(0).getString("id");
        // Worked out with the completion: the due date's rings are gone.
        JSONObject after = alarm(SHEETS, TRACKER, NOW + 14 * 24 * HOUR, NEXT);
        sync(ADA, berlin(15), Set.of("019bd4c0-0000-7000-8000-0000000000ff"), Map.of(), after);
        assertEquals(1, pending(ADA).getJSONArray("completions").length());
        sync(ADA, berlin(15), Set.of(id), Map.of(), after);
        assertEquals(0, pending(ADA).getJSONArray("completions").length());
        // Nothing is left to send.
        posted.clear();
        ReminderActions.send(context, ADA, listing(), answering(201), android.os.SystemClock.elapsedRealtime() + 1000);
        assertTrue(posted.isEmpty());
    }

    @Test
    public void theSameBounceTappedAgainOnceTheAppTookItIsNotLoggedTwice() throws Exception {
        JSONObject sheets = alarm(SHEETS, TRACKER, NOW - MINUTE, DUE);
        sync(ADA, berlin(15), sheets);
        ringAndClear();
        Intent bounce = button(ADA, SHEETS, "Bounce");
        ReminderActions.act(context, bounce, offline, unreachable);
        String id = pending(ADA).getJSONArray("completions").getJSONObject(0).getString("id");
        sync(ADA, berlin(15), Set.of(id), Map.of(), alarm(SHEETS, TRACKER));
        told.clear();
        ReminderActions.act(context, bounce, offline, unreachable);
        assertEquals(0, pending(ADA).getJSONArray("completions").length());
        assertTrue(ReminderAlarms.unsent(context, ADA).isEmpty());
        assertTrue(told.isEmpty());
    }

    @Test
    public void anAppListThatDidNotVouchForAnAlarmKeepsItsHold() throws Exception {
        JSONObject sheets = alarm(SHEETS, TRACKER, NOW - MINUTE, DUE);
        // Brought by the refresh: the app has no row of it.
        JSONObject filter = alarm(FILTER, TRACKER, NOW + HOUR, DUE, NOW + 2 * HOUR, DUE);
        sync(ADA, berlin(15), sheets, filter);
        ringAndClear();
        ReminderActions.act(context, button(ADA, SHEETS, "Bounce"), offline, unreachable);
        String id = pending(ADA).getJSONArray("completions").getJSONObject(0).getString("id");
        partial(ADA, Set.of(SHEETS), Set.of(id), alarm(SHEETS, TRACKER));
        assertEquals(0, pending(ADA).getJSONArray("completions").length());
        now = NOW + HOUR;
        ReminderAlarms.update(context, offline);
        assertNull(shown(ADA, FILTER));
        // Once the app has its row, its list says.
        partial(ADA, Set.of(FILTER), Set.of(), alarm(FILTER, TRACKER, NOW + 2 * HOUR, DUE));
        now = NOW + 2 * HOUR;
        ReminderAlarms.update(context, offline);
        assertNotNull(shown(ADA, FILTER));
    }

    @Test
    public void aRingBeingAskedAboutIsNotShownOnceABounceSilencedIt() throws Exception {
        sync(ADA, berlin(15), alarm(SHEETS, TRACKER, NOW - MINUTE, DUE), alarm(FILTER, TRACKER, NOW + HOUR, DUE));
        ringAndClear();
        now = NOW + HOUR;
        List<ReminderAlarms.Due> due = ReminderAlarms.schedule(context);
        assertEquals(1, due.size());
        ReminderActions.act(context, button(ADA, SHEETS, "Bounce"), offline, unreachable);
        assertFalse(ReminderAlarms.deliver(context, due.get(0)));
        assertNull(shown(ADA, FILTER));
    }

    @Test
    public void aLateRingKeptFromAnOlderListKeepsItsDueDateForSnooze() throws Exception {
        sync(ADA, berlin(15), alarm(SHEETS, TRACKER, NOW - MINUTE, DUE));
        // The server rang it elsewhere and moved on, while Doze held the phone's alarm back.
        sync(ADA, berlin(15), alarm(SHEETS, TRACKER, NOW + 24 * HOUR, DUE));
        ringAndClear();
        assertEquals(DUE, button(ADA, SHEETS, "Snooze").getStringExtra(ReminderAlarms.DUE_ON));
        assertTrue(button(ADA, SHEETS, "Bounce").getBooleanExtra(ReminderAlarms.SATISFIES, false));
    }

    @Test
    public void snoozeRingsAgainAfterTheUsersLengthOfflineAndUnchecked() throws Exception {
        JSONObject sheets = alarm(SHEETS, TRACKER, NOW - MINUTE, DUE, NOW + 24 * HOUR, DUE);
        sync(ADA, berlin(15), sheets);
        ringAndClear();
        ReminderActions.act(context, button(ADA, SHEETS, "Snooze"), offline, unreachable);
        assertNull(shown(ADA, SHEETS));
        assertEquals(List.of(ADA), told);
        JSONObject snooze = pending(ADA).getJSONArray("snoozes").getJSONObject(0);
        assertEquals(SHEETS, snooze.getString("reminderId"));
        assertEquals(TRACKER, snooze.getString("trackerId"));
        assertEquals(NOW + 15 * MINUTE, snooze.getLong("until"));
        assertEquals(DUE, snooze.getString("dueOn"));
        assertEquals(NOW - MINUTE, snooze.getLong("ringAt"));
        assertEquals(NOW + 15 * MINUTE, nextTimer());

        // A list that does not know of it yet, as the refresh's, still rings it; the server, which
        // has not had it, is not asked.
        sync(ADA, berlin(15), sheets);
        now = NOW + 15 * MINUTE;
        asked.clear();
        ReminderAlarms.update(context, answers(false, null));
        assertTrue(asked.isEmpty());
        Notification again = shown(ADA, SHEETS);
        assertNotNull(again);
        assertEquals("Due tomorrow", String.valueOf(again.extras.getCharSequence(Notification.EXTRA_TEXT)));
        assertEquals(R.drawable.ic_stat_bounce, again.getSmallIcon().getResId());
        assertEquals(NOW + 15 * MINUTE, button(ADA, SHEETS, "Snooze").getLongExtra(ReminderAlarms.RING, 0));
        assertEquals(DUE, button(ADA, SHEETS, "Bounce").getStringExtra(ReminderAlarms.DUE_ON));
    }

    @Test
    public void snoozeUsesTheDefaultLengthUntilTheAppSaysOtherwise() throws Exception {
        for (int minutes : new int[] {0, 45}) {
            ReminderAlarms.clear(context, null);
            ReminderAlarms.setEnabled(context, true);
            sync(ADA, berlin(minutes), alarm(SHEETS, TRACKER, NOW - MINUTE, DUE));
            ringAndClear();
            ReminderActions.act(context, button(ADA, SHEETS, "Snooze"), offline, unreachable);
            assertEquals(NOW + 30 * MINUTE, pending(ADA).getJSONArray("snoozes").getJSONObject(0).getLong("until"));
        }
    }

    @Test
    public void aSnoozeSentToTheServerIsCheckedBeforeItRings() throws Exception {
        JSONObject sheets = alarm(SHEETS, TRACKER, NOW - MINUTE, DUE, NOW + 24 * HOUR, DUE);
        sync(ADA, berlin(15), sheets);
        ringAndClear();
        ReminderActions.act(context, button(ADA, SHEETS, "Snooze"), offline, answering(200));
        assertEquals(List.of("/api/reminders/" + SHEETS + "/snooze"), posted);
        JSONObject body = bodies.get(0);
        assertEquals("2027-01-15T08:15:00.000Z", body.getString("until"));
        assertEquals(DUE, body.getString("snoozedFor"));
        assertEquals("2027-01-15T07:59:00.000Z", body.getString("ringAt"));
        // Done on another device meanwhile.
        now = NOW + 15 * MINUTE;
        asked.clear();
        ReminderAlarms.update(context, answers(false, alarm(SHEETS, TRACKER, NOW + 24 * HOUR, DUE)));
        assertEquals(List.of("/api/reminders/" + SHEETS + "/ring?at=" + (NOW + 15 * MINUTE)), asked);
        assertNull(shown(ADA, SHEETS));
    }

    @Test
    public void aLaterSnoozeReplacesAnEarlierOneWhichCannotAcknowledgeIt() throws Exception {
        sync(ADA, berlin(15), alarm(SHEETS, TRACKER, NOW - MINUTE, DUE));
        ringAndClear();
        ReminderActions.act(context, button(ADA, SHEETS, "Snooze"), offline, unreachable);
        now = NOW + 15 * MINUTE;
        ReminderAlarms.update(context, offline);
        ReminderActions.act(context, button(ADA, SHEETS, "Snooze"), offline, unreachable);
        JSONArray snoozes = pending(ADA).getJSONArray("snoozes");
        assertEquals(1, snoozes.length());
        assertEquals(NOW + 30 * MINUTE, snoozes.getJSONObject(0).getLong("until"));
        sync(ADA, berlin(15), Set.of(), Map.of(SHEETS, NOW + 15 * MINUTE), alarm(SHEETS, TRACKER));
        assertEquals(1, pending(ADA).getJSONArray("snoozes").length());
        assertEquals(NOW + 30 * MINUTE, nextTimer());
        sync(ADA, berlin(15), Set.of(), Map.of(SHEETS, NOW + 30 * MINUTE), alarm(SHEETS, TRACKER, NOW + 30 * MINUTE, DUE));
        assertEquals(0, pending(ADA).getJSONArray("snoozes").length());
        assertEquals(NOW + 30 * MINUTE, nextTimer());
    }

    @Test
    public void aSnoozeOfAReminderNoLongerListedDoesNotRing() throws Exception {
        sync(ADA, berlin(15), alarm(SHEETS, TRACKER, NOW - MINUTE, DUE));
        ringAndClear();
        ReminderActions.act(context, button(ADA, SHEETS, "Snooze"), offline, unreachable);
        sync(ADA, berlin(15));
        now = NOW + 15 * MINUTE;
        ReminderAlarms.update(context, offline);
        assertNull(shown(ADA, SHEETS));
    }

    @Test
    public void theRefreshSendsWhatTheServerHasNotHadBeforeAskingForTheList() throws Exception {
        JSONObject sheets = alarm(SHEETS, TRACKER, NOW - MINUTE, DUE, NOW + HOUR, DUE);
        sync(ADA, berlin(15), sheets);
        ringAndClear();
        ReminderActions.act(context, button(ADA, SHEETS, "Bounce"), offline, unreachable);
        posted.clear();
        JSONObject after = alarm(SHEETS, TRACKER, NOW + 14 * 24 * HOUR, NEXT);
        ReminderRefreshService.refresh(context, () -> true, listing(after), answering(201));
        assertEquals(List.of("/api/trackers/" + TRACKER + "/completions"), posted);
        assertEquals(NOW + 14 * 24 * HOUR, nextTimer());
        // Answered: not sent again.
        posted.clear();
        ReminderRefreshService.refresh(context, () -> true, listing(after), answering(201));
        assertTrue(posted.isEmpty());
    }

    @Test
    public void aServerThatIsNotReadyKeepsItForLaterAndAnExpiredSessionEndsIt() throws Exception {
        sync(ADA, berlin(15), alarm(SHEETS, TRACKER, NOW - MINUTE, DUE));
        ringAndClear();
        ReminderActions.act(context, button(ADA, SHEETS, "Bounce"), listing(), answering(503));
        ReminderActions.send(context, ADA, listing(), answering(426), android.os.SystemClock.elapsedRealtime() + 1000);
        assertEquals(1, ReminderAlarms.unsent(context, ADA).size());
        ReminderActions.send(context, ADA, listing(), (session, path, body, timeout) -> {
            throw new ReminderServer.Expired();
        }, android.os.SystemClock.elapsedRealtime() + 1000);
        assertNull(ReminderAlarms.session(context, ADA));
        assertEquals(1, ReminderAlarms.unsent(context, ADA).size());
    }

    @Test
    public void signingOutTakesWhatTheAccountsButtonsKept() throws Exception {
        sync(ADA, berlin(15), alarm(SHEETS, TRACKER, NOW - MINUTE, DUE), alarm(FILTER, CAR, NOW - MINUTE, DUE));
        ringAndClear();
        ReminderActions.act(context, button(ADA, SHEETS, "Bounce"), offline, unreachable);
        ReminderActions.act(context, button(ADA, FILTER, "Snooze"), offline, unreachable);
        ReminderAlarms.clear(context, ADA);
        JSONObject left = pending(ADA);
        assertEquals(0, left.getJSONArray("completions").length());
        assertEquals(0, left.getJSONArray("snoozes").length());
        assertTrue(ReminderAlarms.withUnsent(context).isEmpty());
    }

    @Test
    public void onlyAFinalAnswerCountsAsSent() {
        for (int status : new int[] {200, 201, 400, 403, 404, 409, 422}) assertTrue(ReminderActions.answers(status));
        for (int status : new int[] {301, 408, 426, 429, 500, 503}) assertFalse(ReminderActions.answers(status));
    }

    @Test
    public void makesVersionSevenIdsInTheOrderOfTheirInstants() {
        String earlier = ReminderActions.uuidv7(NOW);
        String later = ReminderActions.uuidv7(NOW + 1);
        assertTrue(UUID_V7.matcher(earlier).matches());
        assertTrue(earlier.compareTo(later) < 0);
        assertFalse(earlier.equals(ReminderActions.uuidv7(NOW)));
    }
}
