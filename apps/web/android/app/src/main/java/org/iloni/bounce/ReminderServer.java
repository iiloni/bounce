package org.iloni.bounce;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

/**
 * Asks the server about an account's reminders while the app may be closed, and sends it what a
 * notification's buttons did, with the server's address, the session's token and the protocol the
 * web app handed over (`ReminderAlarms.sync`).
 */
final class ReminderServer {
    /** A larger answer is not the server's alarms. */
    private static final int MAX_BYTES = 1 << 20;
    /** The most that asking about the session may add to a request that was turned down. */
    private static final int SESSION_TIMEOUT_MS = 5000;

    private ReminderServer() {}

    /** The server itself turned the token down: the session has ended. */
    static final class Expired extends Exception {}

    interface Request {
        /** The server's JSON answer to a GET of `path`. Throws for any other. */
        JSONObject get(JSONObject session, String path, int timeoutMs) throws Exception;
    }

    interface Post {
        /** The status of a POST of `body` to `path`: an answer, which may be a refusal. Throws for none. */
        int post(JSONObject session, String path, JSONObject body, int timeoutMs) throws Exception;
    }

    static final Request HTTP = ReminderServer::get;
    static final Post HTTP_POST = ReminderServer::post;

    private static HttpURLConnection open(JSONObject session, String path, int timeoutMs) throws Exception {
        HttpURLConnection connection =
                (HttpURLConnection) new URL(session.getString("server") + path).openConnection();
        connection.setInstanceFollowRedirects(false);
        connection.setUseCaches(false);
        connection.setConnectTimeout(timeoutMs);
        connection.setReadTimeout(timeoutMs);
        connection.setRequestProperty("Accept", "application/json");
        connection.setRequestProperty("Authorization", "Bearer " + session.getString("token"));
        connection.setRequestProperty("X-Bounce-Protocol", session.getString("protocol"));
        return connection;
    }

    private static String read(HttpURLConnection connection) throws Exception {
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        try (InputStream stream = connection.getInputStream()) {
            byte[] buffer = new byte[8192];
            for (int read; (read = stream.read(buffer)) > 0; ) {
                body.write(buffer, 0, read);
                if (body.size() > MAX_BYTES) throw new IOException("Answer too large");
            }
        }
        return new String(body.toByteArray(), StandardCharsets.UTF_8);
    }

    /**
     * Whether a 401 means that the session has ended. The server marks its own (docs/sync.md, "Whose
     * answer it is"). One without the mark can be a proxy's or an older server's, so the server is
     * asked: it answers null for a session that has ended.
     */
    private static boolean hasExpired(JSONObject session, HttpURLConnection refused, int timeoutMs) throws Exception {
        if (refused.getHeaderField("X-Bounce-Protocol") != null) return true;
        HttpURLConnection connection = open(session, "/api/auth/get-session", Math.min(timeoutMs, SESSION_TIMEOUT_MS));
        try {
            return connection.getResponseCode() == 200 && read(connection).trim().equals("null");
        } finally {
            connection.disconnect();
        }
    }

    private static int post(JSONObject session, String path, JSONObject body, int timeoutMs) throws Exception {
        HttpURLConnection connection = open(session, path, timeoutMs);
        try {
            connection.setRequestMethod("POST");
            connection.setDoOutput(true);
            connection.setRequestProperty("Content-Type", "application/json");
            try (OutputStream stream = connection.getOutputStream()) {
                stream.write(body.toString().getBytes(StandardCharsets.UTF_8));
            }
            int status = connection.getResponseCode();
            if (status == 401) {
                if (hasExpired(session, connection, timeoutMs)) throw new Expired();
                // Never a refusal of what was sent (`ReminderActions.answers`), which is sent again.
                throw new IOException("HTTP " + status);
            }
            return status;
        } finally {
            connection.disconnect();
        }
    }

    private static JSONObject get(JSONObject session, String path, int timeoutMs) throws Exception {
        HttpURLConnection connection = open(session, path, timeoutMs);
        try {
            int status = connection.getResponseCode();
            if (status == 401 && hasExpired(session, connection, timeoutMs)) throw new Expired();
            // A server being restored, an older one, or something in front of it: no word.
            if (status != 200) throw new IOException("HTTP " + status);
            return new JSONObject(read(connection));
        } finally {
            connection.disconnect();
        }
    }
}
