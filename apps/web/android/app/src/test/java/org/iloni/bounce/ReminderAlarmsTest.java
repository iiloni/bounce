package org.iloni.bounce;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.job.JobScheduler;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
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

@RunWith(RobolectricTestRunner.class)
@Config(sdk = {24, 36})
public class ReminderAlarmsTest {
    private static final String ADA = "ada";
    private static final String BOB = "bob";
    private static final String SHEETS = "019bd4c0-0000-7000-8000-000000000001";
    private static final String FILTER = "019bd4c0-0000-7000-8000-000000000002";
    private static final String TRACKER = "019bd4c0-0000-7000-8000-0000000000aa";
    private static final String CAR = "019bd4c0-0000-7000-8000-0000000000bb";
    private static final long NOW = 1_800_000_000_000L;
    private static final long MINUTE = 60_000L;
    private static final long HOUR = 60 * MINUTE;

    private Context context;
    private ShadowNotificationManager notifications;
    private ShadowAlarmManager timers;
    private final List<String> asked = Collections.synchronizedList(new ArrayList<>());

    @Before
    public void setup() {
        context = RuntimeEnvironment.getApplication();
        ReminderAlarms.now = () -> NOW;
        ReminderCheck.budgetMs = 4000;
        ShadowAlarmManager.setCanScheduleExactAlarms(true);
        ReminderAlarms.clear(context, null);
        ReminderAlarms.setEnabled(context, true);
        notifications = Shadows.shadowOf(context.getSystemService(NotificationManager.class));
        timers = Shadows.shadowOf(context.getSystemService(AlarmManager.class));
    }

    @After
    public void restore() {
        ReminderAlarms.now = System::currentTimeMillis;
    }

    private static JSONObject alarm(String id, long... at) throws Exception {
        return alarmOn(TRACKER, id, at);
    }

    private static JSONObject alarmOn(String tracker, String id, long... at) throws Exception {
        JSONArray rings = new JSONArray();
        for (long ring : at) rings.put(new JSONObject().put("at", ring).put("body", "Due today"));
        return new JSONObject().put("reminderId", id).put("trackerId", tracker).put("title", "Bed sheets").put("rings", rings);
    }

    private static JSONObject session(String account) throws Exception {
        return new JSONObject().put("server", "https://bounce.example").put("token", "token-" + account).put("protocol", "2");
    }

    private void sync(String account, boolean unsent, JSONObject... alarms) throws Exception {
        JSONArray list = new JSONArray();
        for (JSONObject alarm : alarms) list.put(alarm);
        ReminderAlarms.sync(context, account, account.toUpperCase(), unsent, session(account), list, true, Set.of(), Set.of());
    }

    /** A list from an app whose rows have not caught up with the server, vouching for `changed`. */
    private void syncCached(String account, Set<String> changed, JSONObject... alarms) throws Exception {
        syncCached(account, changed, Set.of(), alarms);
    }

    private void syncCached(String account, Set<String> changed, Set<String> deleted, JSONObject... alarms)
            throws Exception {
        JSONArray list = new JSONArray();
        for (JSONObject alarm : alarms) list.put(alarm);
        ReminderAlarms.sync(context, account, account.toUpperCase(), false, session(account), list, false, changed, deleted);
    }

    private void sync(String account, JSONObject... alarms) throws Exception {
        sync(account, false, alarms);
    }

    /** A server that is not there. */
    private final ReminderServer.Request offline = (session, path, timeout) -> {
        asked.add(path);
        throw new IOException("offline");
    };

    private ReminderServer.Request answers(boolean stands, JSONObject alarm) {
        return (session, path, timeout) -> {
            asked.add(path);
            return new JSONObject().put("stands", stands).put("alarm", alarm == null ? JSONObject.NULL : alarm);
        };
    }

    private long nextTimer() {
        ShadowAlarmManager.ScheduledAlarm timer = timers.peekNextScheduledAlarm();
        return timer == null ? -1 : timer.triggerAtTime;
    }

    private Notification shown(String account, String reminderId) {
        return notifications.getNotification(ReminderAlarms.key(account, reminderId), 0);
    }

    private Notification shown(String reminderId) {
        return shown(ADA, reminderId);
    }

    @Test
    public void theTestNotificationWearsTheStatusBarIcon() {
        ReminderAlarms.test(context);
        Notification posted = notifications.getNotification("test", 0);
        assertNotNull(posted);
        assertEquals(R.drawable.ic_stat_bounce, posted.getSmallIcon().getResId());
    }

    @Test
    public void notificationsTakeTheChosenAppIconsAccent() throws Exception {
        String[] icons = {"stable", "preview", "dev"};
        int channel = AppIcons.defaultIndex(context);
        ReminderAlarms.test(context);
        assertEquals(AppIcons.glowColor(context, channel), notifications.getNotification("test", 0).color);
        // A preview build switched to Stable and back, and dev through every icon.
        int ring = 0;
        for (int round = 0; round < 2; round++) {
            for (int i = channel; i >= 0; i--) {
                AppIcons.set(context, icons[i]);
                String id = String.format("019bd4c0-0000-7000-8000-0000000001%02d", ring++);
                JSONObject due = alarm(id, NOW - MINUTE);
                sync(ADA, due);
                ReminderAlarms.update(context, answers(true, due));
                Notification posted = shown(id);
                assertNotNull(icons[i], posted);
                assertEquals(icons[i], AppIcons.glowColor(context, i), posted.color);
                assertEquals(R.drawable.ic_stat_bounce, posted.getSmallIcon().getResId());
            }
        }
    }

    @Test
    public void setsOneExactAlarmForTheSoonestRingOfEveryAccount() throws Exception {
        sync(ADA, alarm(SHEETS, NOW + 10 * MINUTE, NOW + 20 * MINUTE));
        sync(BOB, alarm(FILTER, NOW + 5 * MINUTE));
        ReminderAlarms.update(context, offline);
        assertEquals(1, timers.getScheduledAlarms().size());
        assertEquals(NOW + 5 * MINUTE, nextTimer());
        assertEquals(ShadowAlarmManager.WINDOW_EXACT, timers.peekNextScheduledAlarm().getWindowLengthMs());
        assertEquals(0, notifications.size());
        assertTrue(asked.isEmpty());
        assertEquals(HOUR, context.getSystemService(JobScheduler.class).getAllPendingJobs().get(0).getIntervalMillis());
    }

    @Test
    public void ringsWhatCameDueOnceTheServerSaysItStands() throws Exception {
        JSONObject sheets = alarm(SHEETS, NOW - MINUTE, NOW + 24 * HOUR);
        sync(ADA, sheets);
        ReminderAlarms.update(context, answers(true, sheets));
        assertEquals(List.of("/api/reminders/" + SHEETS + "/ring?at=" + (NOW - MINUTE)), asked);
        Notification posted = shown(SHEETS);
        assertNotNull(posted);
        assertEquals("Bed sheets", posted.extras.getString(Notification.EXTRA_TITLE));
        assertEquals("Due today", String.valueOf(posted.extras.getCharSequence(Notification.EXTRA_TEXT)));
        assertEquals(NOW - MINUTE, posted.when);
        assertNull(posted.extras.getCharSequence(Notification.EXTRA_SUB_TEXT));
        assertEquals(R.drawable.ic_stat_bounce, posted.getSmallIcon().getResId());
        assertEquals(AppIcons.glowColor(context, AppIcons.selectedIndex(context)), posted.color);
        Intent open = Shadows.shadowOf(posted.contentIntent).getSavedIntent();
        assertEquals(ReminderAlarms.ACTION_OPEN, open.getAction());
        assertEquals(TRACKER, open.getStringExtra(ReminderAlarms.TRACKER));
        assertEquals(ADA, open.getStringExtra(ReminderAlarms.ACCOUNT));
        assertEquals(NOW + 24 * HOUR, nextTimer());

        // An older copy of the list, as an app opening offline hands over, does not ring it again.
        context.getSystemService(NotificationManager.class).cancelAll();
        sync(ADA, sheets);
        ReminderAlarms.update(context, answers(true, sheets));
        assertEquals(1, asked.size());
        assertEquals(0, notifications.size());
    }

    @Test
    public void aRingTheServerSaysNoLongerStandsIsSilentAndTakesItsWord() throws Exception {
        sync(ADA, alarm(SHEETS, NOW - MINUTE, NOW + 24 * HOUR));
        ReminderAlarms.update(context, answers(false, alarm(SHEETS, NOW + 48 * HOUR)));
        assertEquals(1, asked.size());
        assertNull(shown(SHEETS));
        assertEquals(NOW + 48 * HOUR, nextTimer());
    }

    @Test
    public void aReminderTheServerNoLongerHasLeavesThePhone() throws Exception {
        sync(ADA, alarm(SHEETS, NOW - MINUTE, NOW + HOUR), alarm(FILTER, NOW + 2 * HOUR));
        ReminderAlarms.update(context, answers(false, null));
        assertNull(shown(SHEETS));
        assertEquals(NOW + 2 * HOUR, nextTimer());
    }

    @Test
    public void ringsAnywayWhenTheServerCannotTell() throws Exception {
        ReminderServer.Request[] servers = {
            offline,
            (session, path, timeout) -> new JSONObject().put("alarms", new JSONArray()),
            // A word with no alarm, or a garbled one, is no word: the reminder is not taken as gone.
            (session, path, timeout) -> new JSONObject().put("stands", false),
            (session, path, timeout) -> new JSONObject().put("stands", false).put("alarm", new JSONObject().put("reminderId", SHEETS)),
            (session, path, timeout) -> new JSONObject().put("stands", true).put("alarm", JSONObject.NULL),
            (session, path, timeout) -> new JSONObject().put("stands", false).put("alarm", alarm(FILTER, NOW + 2 * HOUR)),
            (session, path, timeout) -> {
                Thread.sleep(5000);
                return new JSONObject().put("stands", false).put("alarm", JSONObject.NULL);
            },
        };
        ReminderCheck.budgetMs = 400;
        for (ReminderServer.Request server : servers) {
            ReminderAlarms.clear(context, null);
            ReminderAlarms.setEnabled(context, true);
            sync(ADA, alarm(SHEETS, NOW - MINUTE, NOW + HOUR));
            long started = System.nanoTime();
            ReminderAlarms.update(context, server);
            assertTrue((System.nanoTime() - started) / 1_000_000 < 3000);
            assertNotNull(shown(SHEETS));
            assertEquals(NOW + HOUR, nextTimer());
        }
    }

    @Test
    public void doesNotAskWhileThePhoneHasChangesToSend() throws Exception {
        sync(ADA, true, alarm(SHEETS, NOW - MINUTE));
        ReminderAlarms.update(context, (session, path, timeout) -> {
            fail("asked " + path);
            return null;
        });
        assertNotNull(shown(SHEETS));
    }

    @Test
    public void aSessionTheServerTurnsDownStillRingsAndIsForgotten() throws Exception {
        sync(ADA, alarm(SHEETS, NOW - MINUTE, NOW + HOUR));
        ReminderAlarms.update(context, (session, path, timeout) -> {
            throw new ReminderServer.Expired();
        });
        assertNotNull(shown(SHEETS));
        assertNull(ReminderAlarms.session(context, ADA));
        assertEquals(NOW + HOUR, nextTimer());
    }

    @Test
    public void anAnswerForAnAccountThatSignedOutMeanwhileShowsNothing() throws Exception {
        sync(ADA, alarm(SHEETS, NOW - MINUTE, NOW + HOUR));
        ReminderAlarms.update(context, (session, path, timeout) -> {
            ReminderAlarms.clear(context, ADA);
            return new JSONObject().put("stands", true).put("alarm", alarm(SHEETS, NOW + HOUR));
        });
        assertEquals(0, notifications.size());

        // Nor for one signed in again since, with the same reminder.
        sync(ADA, alarm(SHEETS, NOW - MINUTE, NOW + HOUR));
        ReminderAlarms.update(context, (session, path, timeout) -> {
            ReminderAlarms.clear(context, ADA);
            sync(ADA, alarm(SHEETS, NOW + HOUR));
            return new JSONObject().put("stands", true).put("alarm", alarm(SHEETS, NOW + HOUR));
        });
        assertEquals(0, notifications.size());
    }

    @Test
    public void aStaleNoDoesNotSilenceARingTheAppStillLists() throws Exception {
        sync(ADA, alarm(SHEETS, NOW - MINUTE, NOW + HOUR));
        ReminderAlarms.update(context, (session, path, timeout) -> {
            // Undone on the phone as it asked: the server has not heard yet.
            sync(ADA, true, alarm(SHEETS, NOW - MINUTE, NOW + HOUR));
            return new JSONObject().put("stands", false).put("alarm", JSONObject.NULL);
        });
        assertNotNull(shown(SHEETS));
        assertEquals(NOW + HOUR, nextTimer());

        // Or heard only after it answered.
        context.getSystemService(NotificationManager.class).cancelAll();
        sync(ADA, alarm(FILTER, NOW - MINUTE, NOW + HOUR));
        ReminderAlarms.update(context, (session, path, timeout) -> {
            sync(ADA, true, alarm(FILTER, NOW - MINUTE, NOW + HOUR));
            sync(ADA, false, alarm(FILTER, NOW - MINUTE, NOW + HOUR));
            return new JSONObject().put("stands", false).put("alarm", JSONObject.NULL);
        });
        assertNotNull(shown(FILTER));
    }

    @Test
    public void aListThatChangesNothingOfTheReminderLeavesTheServersWordStanding() throws Exception {
        sync(ADA, alarm(SHEETS, NOW - MINUTE, NOW + HOUR), alarm(FILTER, NOW + 2 * HOUR));
        ReminderAlarms.update(context, (session, path, timeout) -> {
            // The app, opened offline, hands over what it has, as it does on every return.
            syncCached(ADA, Set.of(), alarm(SHEETS, NOW + HOUR));
            return new JSONObject().put("stands", false).put("alarm", alarm(SHEETS, NOW + 3 * HOUR));
        });
        assertNull(shown(SHEETS));
        // The phone keeps its own alarm all the same: a list it was handed may know more.
        assertEquals(NOW + HOUR, nextTimer());

        // A newer list of the reminder is kept over the answer, which still stands.
        sync(ADA, alarm(SHEETS, NOW - MINUTE / 2, NOW + HOUR));
        ReminderAlarms.update(context, (session, path, timeout) -> {
            sync(ADA, alarm(SHEETS, NOW + 30 * MINUTE));
            return new JSONObject().put("stands", false).put("alarm", alarm(SHEETS, NOW + 3 * HOUR));
        });
        assertNull(shown(SHEETS));
        assertEquals(NOW + 30 * MINUTE, nextTimer());
    }

    @Test
    public void anAnswerFromBeforeAListThatLooksTheSameIsNotKept() throws Exception {
        sync(ADA, alarm(SHEETS, NOW - MINUTE, NOW + HOUR));
        ReminderAlarms.update(context, (session, path, timeout) -> {
            // The tracker was deleted elsewhere as the server answered, and restored just after.
            sync(ADA);
            sync(ADA, alarm(SHEETS, NOW - MINUTE, NOW + HOUR));
            return new JSONObject().put("stands", false).put("alarm", JSONObject.NULL);
        });
        assertNull(shown(SHEETS));
        assertEquals(NOW + HOUR, nextTimer());
    }

    @Test
    public void checksOfOneAccountAtOnceDoNotUndoEachOther() throws Exception {
        sync(ADA, alarm(SHEETS, NOW - MINUTE, NOW + 2 * HOUR), alarm(FILTER, NOW + 1000, NOW + HOUR));
        ReminderAlarms.update(context, (session, path, timeout) -> {
            asked.add(path);
            // The alarm for the next ring goes off while this one is asked about.
            ReminderAlarms.now = () -> NOW + 2000;
            ReminderAlarms.update(context, (other, otherPath, otherTimeout) -> {
                asked.add(otherPath);
                return new JSONObject().put("stands", false).put("alarm", alarm(FILTER, NOW + 3 * HOUR));
            });
            return new JSONObject().put("stands", false).put("alarm", alarm(SHEETS, NOW + 2 * HOUR));
        });
        assertEquals(2, asked.size());
        assertNull(shown(SHEETS));
        assertNull(shown(FILTER));
        assertEquals(NOW + 2 * HOUR, nextTimer());
    }

    @Test
    public void ringsDueTogetherAreEachAskedAboutAndKeepTheirAnswers() throws Exception {
        sync(ADA, alarm(SHEETS, NOW - MINUTE, NOW + 2 * HOUR), alarm(FILTER, NOW - MINUTE, NOW + HOUR));
        ReminderAlarms.update(context, (session, path, timeout) -> {
            asked.add(path);
            if (path.contains(SHEETS)) return new JSONObject().put("stands", true).put("alarm", alarm(SHEETS, NOW + 2 * HOUR));
            return new JSONObject().put("stands", false).put("alarm", JSONObject.NULL);
        });
        assertEquals(2, asked.size());
        assertNotNull(shown(SHEETS));
        assertNull(shown(FILTER));
        // The second answer was kept too: the reminder the server no longer has left the phone.
        assertEquals(NOW + 2 * HOUR, nextTimer());
    }

    @Test
    public void whatComesDueWhileAskingIsAskedAboutToo() throws Exception {
        sync(ADA, alarm(SHEETS, NOW - MINUTE, NOW + 2 * HOUR));
        sync(BOB, alarm(FILTER, NOW + 1000, NOW + HOUR));
        ReminderAlarms.update(context, (session, path, timeout) -> {
            asked.add(path);
            ReminderAlarms.now = () -> NOW + 2000;
            if (path.contains(SHEETS)) return new JSONObject().put("stands", true).put("alarm", alarm(SHEETS, NOW + 2 * HOUR));
            return new JSONObject().put("stands", false).put("alarm", alarm(FILTER, NOW + HOUR));
        });
        assertEquals(2, asked.size());
        assertNotNull(shown(ADA, SHEETS));
        assertNull(shown(BOB, FILTER));
    }

    @Test
    public void aListWorkedOutAfterTheServerRangKeepsTheRingTheAlarmHasNotGivenYet() throws Exception {
        sync(ADA, alarm(SHEETS, NOW + MINUTE, NOW + 24 * HOUR));
        // Doze held the alarm back; meanwhile the server rang and moved the reminder on past it.
        ReminderAlarms.now = () -> NOW + 2 * MINUTE;
        sync(ADA, alarm(SHEETS, NOW + 24 * HOUR));
        assertEquals(NOW + 2 * MINUTE, nextTimer());
        ReminderAlarms.update(context, answers(true, alarm(SHEETS, NOW + 24 * HOUR)));
        assertEquals(List.of("/api/reminders/" + SHEETS + "/ring?at=" + (NOW + MINUTE)), asked);
        assertNotNull(shown(SHEETS));
        assertEquals(NOW + 24 * HOUR, nextTimer());
    }

    @Test
    public void anAppWhoseRowsHaveNotCaughtUpKeepsWhatTheRefreshBrought() throws Exception {
        // Nothing on the phone yet: the app's list is all there is.
        syncCached(ADA, Set.of(), alarm(SHEETS, NOW + 10 * MINUTE));
        assertEquals(NOW + 10 * MINUTE, nextTimer());
        ReminderRefreshService.refresh(context, () -> true, (session, path, timeout) ->
                new JSONObject().put("alarms", new JSONArray().put(alarm(SHEETS, NOW + 10 * MINUTE)).put(alarm(FILTER, NOW + 5 * MINUTE))));
        assertEquals(NOW + 5 * MINUTE, nextTimer());

        // Opened offline, with rows from before the refresh.
        syncCached(ADA, Set.of(), alarm(SHEETS, NOW + 10 * MINUTE));
        assertEquals(NOW + 5 * MINUTE, nextTimer());
        // A change made there is taken, and so is a reminder removed there.
        syncCached(ADA, Set.of(SHEETS), alarm(SHEETS, NOW + 3 * MINUTE));
        assertEquals(NOW + 3 * MINUTE, nextTimer());
        syncCached(ADA, Set.of(SHEETS));
        assertEquals(NOW + 5 * MINUTE, nextTimer());
        // Caught up: the app's list is the phone's.
        sync(ADA);
        assertEquals(-1, nextTimer());
    }

    @Test
    public void anAppWhoseRowsHaveNotCaughtUpStillDropsTheTrackersDeletedThere() throws Exception {
        syncCached(ADA, Set.of());
        ReminderRefreshService.refresh(context, () -> true, (session, path, timeout) ->
                new JSONObject().put("alarms", new JSONArray()
                        .put(alarmOn(TRACKER, SHEETS, NOW + 10 * MINUTE))
                        .put(alarmOn(CAR, FILTER, NOW + 20 * MINUTE))));
        assertEquals(NOW + 10 * MINUTE, nextTimer());
        // The tracker was deleted there: its reminders go, also one the app has no row of.
        syncCached(ADA, Set.of(), Set.of(TRACKER));
        assertEquals(NOW + 20 * MINUTE, nextTimer());
    }

    @Test
    public void aRefreshFromBeforeSigningInAgainIsNotKept() throws Exception {
        sync(ADA, alarm(SHEETS, NOW + 10 * MINUTE));
        ReminderRefreshService.refresh(context, () -> true, (session, path, timeout) -> {
            ReminderAlarms.clear(context, ADA);
            sync(ADA, alarm(SHEETS, NOW + 15 * MINUTE));
            return new JSONObject().put("alarms", new JSONArray().put(alarm(SHEETS, NOW + 45 * MINUTE)));
        });
        assertEquals(NOW + 15 * MINUTE, nextTimer());
    }

    @Test
    public void aRefreshSetsTheAlarmForWhatItKeepsEvenIfTheJobIsStoppedThen() throws Exception {
        ReminderServer.Request server = (session, path, timeout) ->
                new JSONObject().put("alarms", new JSONArray().put(alarm(SHEETS, NOW + 10 * MINUTE)));
        sync(ADA);
        AtomicInteger asks = new AtomicInteger();
        // Stopped as the answer comes: nothing is kept.
        ReminderRefreshService.refresh(context, () -> asks.incrementAndGet() < 2, server);
        assertEquals(-1, nextTimer());
        // Stopped once it is kept: the alarm is set all the same.
        asks.set(0);
        ReminderRefreshService.refresh(context, () -> asks.incrementAndGet() < 3, server);
        assertEquals(NOW + 10 * MINUTE, nextTimer());
    }

    @Test
    public void takesOnlyAlarmsAsTheAppAndTheServerMakeThem() throws Exception {
        assertNotNull(ReminderAlarms.validList(new JSONArray().put(alarm(SHEETS, NOW, NOW + HOUR))));
        long[] many = new long[17];
        for (int index = 0; index < many.length; index++) many[index] = NOW + index * HOUR;
        JSONObject[] garbled = {
            alarm("../alarms?", NOW),
            alarm("11111111-1111-0111-1111-111111111111", NOW),
            alarmOn("", SHEETS, NOW),
            alarm(SHEETS, many),
            alarm(SHEETS).put("rings", new JSONArray().put(new JSONObject().put("at", 1.5).put("body", ""))),
            alarm(SHEETS).put("rings", new JSONArray().put(new JSONObject().put("at", 1e17).put("body", ""))),
            alarm(SHEETS).put("title", JSONObject.NULL),
        };
        for (JSONObject alarm : garbled) assertNull(alarm.toString(), ReminderAlarms.validList(new JSONArray().put(alarm)));
    }

    @Test
    public void aGarbledRefreshKeepsWhatThePhoneHas() throws Exception {
        sync(ADA, alarm(SHEETS, NOW + 10 * MINUTE));
        ReminderRefreshService.refresh(context, () -> true, (session, path, timeout) ->
                new JSONObject().put("alarms", new JSONArray().put(new JSONObject())));
        assertEquals(NOW + 10 * MINUTE, nextTimer());
    }

    @Test
    public void accountsWithTheSameReminderIdKeepTheirOwnNotifications() throws Exception {
        sync(ADA, alarm(SHEETS, NOW - MINUTE));
        sync(BOB, alarm(SHEETS, NOW - MINUTE));
        ReminderAlarms.update(context, offline);
        assertNotNull(shown(ADA, SHEETS));
        assertNotNull(shown(BOB, SHEETS));
        ReminderAlarms.clear(context, ADA);
        assertNull(shown(ADA, SHEETS));
        assertNotNull(shown(BOB, SHEETS));
    }

    @Test
    public void aRemindersChannelTurnedOffIsBlocked() {
        assertFalse(ReminderAlarms.channelBlocked(context));
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        context.getSystemService(NotificationManager.class).createNotificationChannel(
                new NotificationChannel(ReminderAlarms.channelId(), "Reminders", NotificationManager.IMPORTANCE_NONE));
        assertTrue(ReminderAlarms.channelBlocked(context));
    }

    @Test
    public void anAnswerCannotReplaceAListTheAppGaveMeanwhile() throws Exception {
        sync(ADA, alarm(SHEETS, NOW - MINUTE, NOW + HOUR));
        ReminderAlarms.update(context, (session, path, timeout) -> {
            sync(ADA, alarm(SHEETS, NOW + 3 * HOUR));
            return new JSONObject().put("stands", true).put("alarm", alarm(SHEETS, NOW + 5 * HOUR));
        });
        assertNotNull(shown(SHEETS));
        // As the plugin does after every list it is handed.
        ReminderAlarms.update(context, offline);
        assertEquals(NOW + 3 * HOUR, nextTimer());
    }

    @Test
    public void aRingMoreThanADayLateIsNotRung() throws Exception {
        sync(ADA, alarm(SHEETS, NOW - 25 * HOUR, NOW + HOUR));
        ReminderAlarms.update(context, offline);
        assertTrue(asked.isEmpty());
        assertEquals(0, notifications.size());
        assertEquals(NOW + HOUR, nextTimer());
    }

    @Test
    public void theRefreshKeepsTheServersListOnlyWhenNothingNewerReachedThePhone() throws Exception {
        ReminderServer.Request later = (session, path, timeout) -> {
            asked.add(path);
            assertEquals("token-" + ADA, session.getString("token"));
            return new JSONObject().put("alarms", new JSONArray().put(alarm(SHEETS, NOW + 30 * MINUTE)));
        };
        sync(ADA, true, alarm(SHEETS, NOW + 10 * MINUTE));
        ReminderRefreshService.refresh(context, () -> true, later);
        assertTrue(asked.isEmpty());
        assertEquals(NOW + 10 * MINUTE, nextTimer());

        sync(ADA, alarm(SHEETS, NOW + 10 * MINUTE));
        ReminderRefreshService.refresh(context, () -> true, later);
        assertEquals(List.of("/api/reminders/alarms"), asked);
        assertEquals(NOW + 30 * MINUTE, nextTimer());

        ReminderRefreshService.refresh(context, () -> true, (session, path, timeout) -> {
            sync(ADA, alarm(SHEETS, NOW + 15 * MINUTE));
            return new JSONObject().put("alarms", new JSONArray().put(alarm(SHEETS, NOW + 45 * MINUTE)));
        });
        assertEquals(NOW + 15 * MINUTE, nextTimer());

        ReminderRefreshService.refresh(context, () -> true, (session, path, timeout) -> {
            ReminderAlarms.clear(context, ADA);
            return new JSONObject().put("alarms", new JSONArray().put(alarm(SHEETS, NOW + 45 * MINUTE)));
        });
        assertNull(ReminderAlarms.session(context, ADA));
        assertEquals(-1, nextTimer());
    }

    @Test
    public void theRefreshForgetsASessionTheServerTurnsDown() throws Exception {
        sync(ADA, alarm(SHEETS, NOW + 10 * MINUTE));
        ReminderRefreshService.refresh(context, () -> true, (session, path, timeout) -> {
            throw new ReminderServer.Expired();
        });
        assertNull(ReminderAlarms.session(context, ADA));
        assertEquals(NOW + 10 * MINUTE, nextTimer());
    }

    @Test
    public void withdrawsTheNotificationOfAReminderThatLeftTheList() throws Exception {
        sync(ADA, alarm(SHEETS, NOW - MINUTE), alarm(FILTER, NOW - MINUTE));
        ReminderAlarms.update(context, offline);
        assertEquals(2, notifications.size());
        // One with nothing left to ring is still a reminder, and its notification stays.
        sync(ADA, alarm(FILTER));
        assertNull(shown(SHEETS));
        assertNotNull(shown(FILTER));
    }

    @Test
    public void signingOutForgetsOnlyThatAccount() throws Exception {
        sync(ADA, alarm(SHEETS, NOW - MINUTE, NOW + HOUR));
        sync(BOB, alarm(FILTER, NOW - MINUTE, NOW + 2 * HOUR));
        ReminderAlarms.update(context, offline);
        // Whose each is, while the phone rings for more than one.
        assertEquals("ADA", String.valueOf(shown(SHEETS).extras.getCharSequence(Notification.EXTRA_SUB_TEXT)));
        assertEquals("BOB", String.valueOf(shown(BOB, FILTER).extras.getCharSequence(Notification.EXTRA_SUB_TEXT)));

        ReminderAlarms.clear(context, ADA);
        ReminderAlarms.update(context, offline);
        assertNull(shown(SHEETS));
        assertNotNull(shown(BOB, FILTER));
        assertNull(ReminderAlarms.session(context, ADA));
        assertNotNull(ReminderAlarms.session(context, BOB));
        assertTrue(ReminderAlarms.enabled(context));
        assertEquals(NOW + 2 * HOUR, nextTimer());

        ReminderAlarms.clear(context, null);
        ReminderAlarms.update(context, offline);
        assertEquals(0, notifications.size());
        assertFalse(ReminderAlarms.enabled(context));
        assertFalse(ReminderAlarms.chosen(context));
        assertNull(ReminderAlarms.session(context, BOB));
        assertEquals(-1, nextTimer());
        assertEquals(0, context.getSystemService(JobScheduler.class).getAllPendingJobs().size());
    }

    @Test
    public void keepsOnlyTheAccountsSignedIn() throws Exception {
        sync(ADA, alarm(SHEETS, NOW + HOUR));
        sync(BOB, alarm(FILTER, NOW + 2 * HOUR));
        ReminderAlarms.retain(context, java.util.Set.of(BOB));
        ReminderAlarms.update(context, offline);
        assertNull(ReminderAlarms.session(context, ADA));
        assertEquals(NOW + 2 * HOUR, nextTimer());
        assertTrue(ReminderAlarms.enabled(context));
    }

    @Test
    public void nothingRingsOrWaitsWhileNotificationsAreOff() throws Exception {
        ReminderAlarms.setEnabled(context, false);
        sync(ADA, alarm(SHEETS, NOW - MINUTE, NOW + HOUR));
        ReminderAlarms.update(context, offline);
        assertEquals(0, notifications.size());
        assertEquals(-1, nextTimer());
        assertEquals(0, context.getSystemService(JobScheduler.class).getAllPendingJobs().size());
        assertTrue(ReminderAlarms.chosen(context));

        // Turned on again, they ring what comes next, not what came due meanwhile.
        ReminderAlarms.setEnabled(context, true);
        ReminderAlarms.update(context, offline);
        assertEquals(0, notifications.size());
        assertTrue(asked.isEmpty());
        assertEquals(NOW + HOUR, nextTimer());
    }

    @Test
    public void keepsTheAlarmsWhereARestartCanReadThemAndTheTokenWhereItCannot() throws Exception {
        sync(ADA, alarm(SHEETS, NOW + HOUR));
        Context protectedStorage = context.createDeviceProtectedStorageContext();
        String alarms = protectedStorage.getSharedPreferences("reminders", Context.MODE_PRIVATE).getString("accounts", "");
        assertTrue(alarms.contains(SHEETS));
        assertFalse(alarms.contains("token-" + ADA));
        assertTrue(context.getSharedPreferences("reminder-sessions", Context.MODE_PRIVATE)
                .getString("sessions", "").contains("token-" + ADA));
    }
}
