package org.iloni.bounce;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;

import android.app.AlarmManager;
import android.app.NotificationManager;
import android.content.Context;
import android.os.SystemClock;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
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

/** Whose 401 it is (docs/sync.md, "Whose answer it is"), over real connections to a server here. */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = {24, 36})
public class ReminderServerTest {
    private static final String ADA = "ada";
    private static final String SHEETS = "019bd4c0-0000-7000-8000-000000000001";
    private static final String TRACKER = "019bd4c0-0000-7000-8000-0000000000aa";
    private static final long NOW = 1_800_000_000_000L;
    private static final long HOUR = 3_600_000L;
    private static final String ALARMS = "/api/reminders/alarms";
    private static final String SESSION = "/api/auth/get-session";
    private static final String COMPLETIONS = "/api/trackers/" + TRACKER + "/completions";

    private static final String PROXYS = answer("401 Unauthorized", "WWW-Authenticate: Bearer\r\n", "<html>Sign in</html>");
    private static final String SERVERS = answer("401 Unauthorized", "X-Bounce-Protocol: 4\r\n", "{\"error\":\"Unauthorized\"}");
    private static final String STANDS = ok("{\"user\":{\"id\":\"ada\"}}");
    private static final String ENDED = ok("null");

    private Context context;
    private ServerSocket server;
    private final Map<String, String> answers = new ConcurrentHashMap<>();
    private final List<String> asked = Collections.synchronizedList(new ArrayList<>());

    @Before
    public void setup() throws Exception {
        context = RuntimeEnvironment.getApplication();
        ReminderAlarms.now = () -> NOW;
        ShadowAlarmManager.setCanScheduleExactAlarms(true);
        ReminderAlarms.clear(context, null);
        ReminderAlarms.setEnabled(context, true);
        server = new ServerSocket(0, 5, InetAddress.getByName("127.0.0.1"));
        new Thread(this::serve).start();
    }

    @After
    public void restore() throws Exception {
        ReminderAlarms.now = System::currentTimeMillis;
        server.close();
    }

    private static String answer(String status, String headers, String body) {
        return "HTTP/1.1 " + status + "\r\n" + headers + "Content-Length: " + body.length() + "\r\nConnection: close\r\n\r\n" + body;
    }

    private static String ok(String body) {
        return answer("200 OK", "", body);
    }

    private void serve() {
        while (!server.isClosed()) {
            try (Socket socket = server.accept()) {
                BufferedReader request = new BufferedReader(new InputStreamReader(socket.getInputStream(), StandardCharsets.UTF_8));
                String path = request.readLine().split(" ")[1];
                int length = 0;
                boolean signed = false;
                for (String line; (line = request.readLine()) != null && !line.isEmpty(); ) {
                    if (line.toLowerCase().startsWith("content-length:")) length = Integer.parseInt(line.substring(15).trim());
                    if (line.equalsIgnoreCase("Authorization: Bearer token")) signed = true;
                }
                for (; length > 0; length--) request.read();
                asked.add(signed ? path : path + " without the token");
                String answer = answers.get(path);
                // None: the connection is dropped.
                if (answer != null) socket.getOutputStream().write(answer.getBytes(StandardCharsets.UTF_8));
            } catch (IOException closed) {
                // The next one, unless the test is over.
            }
        }
    }

    private static JSONObject alarm(long at) throws Exception {
        JSONObject ring = new JSONObject().put("at", at).put("body", "Due today").put("dueOn", "2027-01-16").put("satisfies", true);
        return new JSONObject().put("reminderId", SHEETS).put("trackerId", TRACKER).put("title", "Bed sheets")
                .put("rings", new JSONArray().put(ring));
    }

    private static String list(long at) throws Exception {
        return ok(new JSONObject().put("alarms", new JSONArray().put(alarm(at))).put("timeZone", "Pacific/Honolulu").toString());
    }

    /** The app hands over one alarm, and its session. */
    private void sync(long at) throws Exception {
        JSONObject session = new JSONObject().put("server", "http://127.0.0.1:" + server.getLocalPort())
                .put("token", "token").put("protocol", "4");
        ReminderAlarms.sync(context, ADA, "Ada", false, session, new JSONArray().put(alarm(at)), true, Set.of(), Set.of());
    }

    private void refresh() {
        ReminderRefreshService.refresh(context, () -> true, ReminderServer.HTTP, ReminderServer.HTTP_POST);
    }

    private long nextTimer() {
        return Shadows.shadowOf(context.getSystemService(AlarmManager.class)).peekNextScheduledAlarm().triggerAtTime;
    }

    @Test
    public void aRefreshThatAProxyRefusesIsTriedAgainWithTheSameSession() throws Exception {
        // The session stands, or nothing says otherwise.
        for (String session : new String[] {STANDS, PROXYS, ok("<html></html>"), answer("503 Service Unavailable", "", "null"), ""}) {
            sync(NOW + HOUR);
            answers.put(ALARMS, PROXYS);
            answers.put(SESSION, session);
            refresh();
            assertNotNull(session, ReminderAlarms.session(context, ADA));
            assertEquals(NOW + HOUR, nextTimer());
            // The next hour's gets through, with what was set on another device.
            answers.put(ALARMS, list(NOW + 2 * HOUR));
            refresh();
            assertEquals(NOW + 2 * HOUR, nextTimer());
        }
        assertEquals(List.of(ALARMS, SESSION, ALARMS), asked.subList(0, 3));
    }

    @Test
    public void aSessionThatHasEndedIsForgottenAndItsAlarmsRingOn() throws Exception {
        sync(NOW + HOUR);
        answers.put(ALARMS, SERVERS);
        refresh();
        assertNull(ReminderAlarms.session(context, ADA));
        assertEquals(NOW + HOUR, nextTimer());
        // The server's own word needs no question.
        assertEquals(List.of(ALARMS), asked);

        // An older server's 401, or one that a proxy put its page over.
        for (String unmarked : new String[] {answer("401 Unauthorized", "", "{\"error\":\"Unauthorized\"}"), PROXYS}) {
            sync(NOW + HOUR);
            answers.put(ALARMS, unmarked);
            answers.put(SESSION, ENDED);
            refresh();
            assertNull(ReminderAlarms.session(context, ADA));
            assertEquals(NOW + HOUR, nextTimer());
        }
    }

    @Test
    public void aRingThatAProxyKeepsFromBeingCheckedRingsAndKeepsTheSession() throws Exception {
        sync(NOW - 60_000);
        answers.put("/api/reminders/" + SHEETS + "/ring?at=" + (NOW - 60_000), PROXYS);
        answers.put(SESSION, STANDS);
        ReminderAlarms.update(context, ReminderServer.HTTP);
        assertNotNull(Shadows.shadowOf(context.getSystemService(NotificationManager.class))
                .getNotification(ReminderAlarms.key(ADA, SHEETS), 0));
        assertNotNull(ReminderAlarms.session(context, ADA));
    }

    @Test
    public void aBounceThatAProxyRefusesIsSentLater() throws Exception {
        sync(NOW - 60_000);
        ReminderAlarms.bounce(context, ADA, incarnation(), SHEETS, TRACKER, NOW - 60_000, "2027-01-16", ReminderActions.uuidv7(NOW), NOW);
        answers.put(ALARMS, list(NOW + HOUR));
        answers.put(COMPLETIONS, PROXYS);
        answers.put(SESSION, STANDS);
        assertEquals(0, send());
        assertNotNull(ReminderAlarms.session(context, ADA));
        assertEquals(1, ReminderAlarms.unsent(context, ADA).size());

        answers.put(COMPLETIONS, answer("201 Created", "X-Bounce-Protocol: 4\r\n", "{}"));
        assertEquals(1, send());
        assertEquals(0, ReminderAlarms.unsent(context, ADA).size());
    }

    @Test
    public void aBounceTheServerRefusesForAnEndedSessionWaitsForTheApp() throws Exception {
        sync(NOW - 60_000);
        ReminderAlarms.bounce(context, ADA, incarnation(), SHEETS, TRACKER, NOW - 60_000, "2027-01-16", ReminderActions.uuidv7(NOW), NOW);
        answers.put(ALARMS, list(NOW + HOUR));
        answers.put(COMPLETIONS, SERVERS);
        assertEquals(0, send());
        assertNull(ReminderAlarms.session(context, ADA));
        assertEquals(1, ReminderAlarms.unsent(context, ADA).size());
    }

    private int send() {
        return ReminderActions.send(context, ADA, ReminderServer.HTTP, ReminderServer.HTTP_POST, SystemClock.elapsedRealtime() + 5000);
    }

    private long incarnation() {
        List<ReminderAlarms.Due> due = ReminderAlarms.schedule(context);
        return due.get(0).incarnation;
    }
}
