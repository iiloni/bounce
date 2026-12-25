package org.iloni.bounce;

import android.content.ClipData;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.math.BigInteger;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Installs an exact published release, retaining the app's identity, signature and data. Throw's,
 * with redirects followed by hand so a download never leaves GitHub (docs/releases.md).
 */
@CapacitorPlugin(name = "AppUpdates")
public class AppUpdatesPlugin extends Plugin {
    static final String RELEASES = "https://github.com/iiloni/bounce/releases/download/";
    private static final Pattern VERSION = Pattern.compile("(0|[1-9]\\d*)\\.(0|[1-9]\\d*)\\.(0|[1-9]\\d*)(-preview)?");
    private static final long MAX_APK_BYTES = 200L * 1024 * 1024;
    private static final int MAX_REDIRECTS = 5;
    private final AtomicBoolean installing = new AtomicBoolean(false);
    // Downloads must not hold Capacitor's shared plugin thread: SQLite writes use it too.
    private final ExecutorService downloads = Executors.newSingleThreadExecutor();
    private File pendingApk;

    /** The release channel of an application ID: its flavor's suffix (build.gradle). */
    static String channelOf(String applicationId) {
        if (applicationId.endsWith(".dev")) return "dev";
        return applicationId.endsWith(".preview") ? "preview" : "stable";
    }

    private String channel() {
        return channelOf(getContext().getPackageName());
    }

    /** Why `version` of `requested` cannot update an app of `installed`, or null if it can try. */
    static String refusal(String version, String requested, String installed) {
        String versionChannel = version != null && version.endsWith("-preview") ? "preview" : "stable";
        if (version == null || !VERSION.matcher(version).matches() || !versionChannel.equals(installed) ||
            !installed.equals(requested)) {
            return "Choose a release from this app's channel";
        }
        return null;
    }

    /** The published APK of `version`; its checksum is the same address plus `.sha256`. */
    static String apkUrl(String version) {
        if (!VERSION.matcher(version).matches()) throw new IllegalArgumentException("Invalid release version");
        return RELEASES + "v" + version + "/" + apkName(version);
    }

    static String apkName(String version) {
        return "bounce-" + version + ".apk";
    }

    /**
     * Whether a download may be read from `url`: over HTTPS, from this repository's releases on
     * github.com, or from the GitHub hosts its downloads redirect to.
     */
    static boolean allowedUrl(URL url) {
        if (!"https".equals(url.getProtocol()) || url.getUserInfo() != null) return false;
        if (url.getPort() != -1 && url.getPort() != 443) return false;
        String host = url.getHost().toLowerCase(Locale.ROOT);
        if (host.equals("github.com")) return url.getPath().startsWith("/iiloni/bounce/releases/download/");
        return host.equals("objects.githubusercontent.com") || host.equals("release-assets.githubusercontent.com");
    }

    @PluginMethod
    public void getVersion(PluginCall call) {
        try {
            PackageInfo installed = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            JSObject value = new JSObject();
            value.put("version", installed.versionName);
            value.put("channel", channel());
            call.resolve(value);
        } catch (Exception error) {
            call.reject("Could not read the installed app version", error);
        }
    }

    @PluginMethod
    public void install(PluginCall call) {
        String version = call.getString("version", "");
        String refused = refusal(version, call.getString("channel"), channel());
        if (refused != null) {
            call.reject(refused);
            return;
        }
        if (!installing.compareAndSet(false, true)) {
            call.reject("An update is already being prepared");
            return;
        }
        downloads.execute(() -> {
            File apk = new File(new File(getContext().getCacheDir(), "updates"), "bounce-update.apk");
            try {
                File directory = apk.getParentFile();
                if (!directory.isDirectory() && !directory.mkdirs()) throw new Exception("Could not prepare the update directory");
                PackageManager manager = getContext().getPackageManager();
                int flags = Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
                // Android 9 and 10 read a file's certificates only when asked in the old way too.
                int archiveFlags = flags | PackageManager.GET_SIGNATURES;
                PackageInfo installed = manager.getPackageInfo(getContext().getPackageName(), flags);
                if (!newer(version, installed.versionName)) throw new Exception("This release is not newer than the installed app");
                String base = apkUrl(version);
                String checksum = readChecksum(base + ".sha256", apkName(version));
                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                HttpURLConnection connection = connect(base);
                try (InputStream input = connection.getInputStream(); FileOutputStream output = new FileOutputStream(apk)) {
                    byte[] buffer = new byte[64 * 1024];
                    long total = 0;
                    int count;
                    while ((count = input.read(buffer)) != -1) {
                        total += count;
                        if (total > MAX_APK_BYTES) throw new Exception("The update download is too large");
                        digest.update(buffer, 0, count);
                        output.write(buffer, 0, count);
                    }
                } finally { connection.disconnect(); }
                if (!checksum.equals(hex(digest.digest()))) throw new Exception("The update checksum did not match. Try again.");
                PackageInfo downloaded = manager.getPackageArchiveInfo(apk.getAbsolutePath(), archiveFlags);
                if (downloaded == null || !installed.packageName.equals(downloaded.packageName) ||
                    !version.equals(downloaded.versionName) || versionCode(downloaded) <= versionCode(installed) ||
                    !sameSigner(signatures(installed), signatures(downloaded))) {
                    throw new Exception("This APK cannot update the installed app");
                }
                pendingApk = apk;
                getActivity().runOnUiThread(() -> {
                    try {
                        if (Build.VERSION.SDK_INT >= 26 && !manager.canRequestPackageInstalls()) {
                            Intent permission = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                Uri.parse("package:" + getContext().getPackageName()));
                            startActivityForResult(call, permission, "installPermissionResult");
                        } else openInstaller(call);
                    } catch (Exception error) { fail(call, "Could not open the Android installer", error); }
                });
            } catch (Exception error) {
                apk.delete();
                fail(call, error.getMessage() == null ? "Could not download the update. Try again." : error.getMessage(), error);
            }
        });
    }

    @Override
    protected void handleOnDestroy() {
        downloads.shutdownNow();
    }

    @ActivityCallback
    private void installPermissionResult(PluginCall call, ActivityResult result) {
        if (call == null) { installing.set(false); return; }
        if (Build.VERSION.SDK_INT >= 26 && !getContext().getPackageManager().canRequestPackageInstalls()) {
            fail(call, "Allow Bounce to install updates, then try again", null);
            return;
        }
        try { openInstaller(call); }
        catch (Exception error) { fail(call, "Could not open the Android installer", error); }
    }

    private void openInstaller(PluginCall call) throws Exception {
        if (pendingApk == null || !pendingApk.isFile()) throw new Exception("Download the update again");
        Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", pendingApk);
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(uri, "application/vnd.android.package-archive");
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        intent.setClipData(ClipData.newRawUri("Bounce update", uri));
        getActivity().startActivity(intent);
        pendingApk = null;
        installing.set(false);
        call.resolve();
    }

    private void fail(PluginCall call, String message, Exception error) {
        if (pendingApk != null) { pendingApk.delete(); pendingApk = null; }
        installing.set(false);
        call.reject(message, error);
    }

    /** Opens `url`, following only redirects that `allowedUrl` accepts. */
    private static HttpURLConnection connect(String url) throws Exception {
        URL target = new URL(url);
        for (int redirects = 0; ; redirects++) {
            if (!allowedUrl(target)) throw new Exception("The update download left GitHub releases");
            HttpURLConnection connection = (HttpURLConnection) target.openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(15000);
            connection.setReadTimeout(30000);
            connection.setRequestProperty("User-Agent", "Bounce-Android");
            int status = connection.getResponseCode();
            if (status == 200) return connection;
            String location = connection.getHeaderField("Location");
            connection.disconnect();
            if (status >= 300 && status < 400 && location != null && redirects < MAX_REDIRECTS) {
                target = new URL(target, location);
                continue;
            }
            throw new Exception(status == 404 ? "The server's Android release is not published yet. Try again later." : "Could not download the update. Try again.");
        }
    }

    private static String readChecksum(String url, String filename) throws Exception {
        HttpURLConnection connection = connect(url);
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        try (InputStream input = connection.getInputStream()) {
            byte[] buffer = new byte[512];
            int count;
            while ((count = input.read(buffer)) != -1) {
                if (output.size() + count > 1024) throw new Exception("Invalid update checksum");
                output.write(buffer, 0, count);
            }
        } finally { connection.disconnect(); }
        return parseChecksum(output.toString(StandardCharsets.UTF_8.name()), filename);
    }

    /** The digest in a `sha256sum` line for `filename`, lowercase; anything else is refused. */
    static String parseChecksum(String text, String filename) throws Exception {
        Matcher match = Pattern.compile("([a-fA-F0-9]{64}) +\\*?" + Pattern.quote(filename)).matcher(text.trim());
        if (!match.matches()) throw new Exception("Invalid update checksum");
        return match.group(1).toLowerCase(Locale.ROOT);
    }

    /** Whether `targetVersion` is a later core version than `installedVersion`, numerically. */
    static boolean newer(String targetVersion, String installedVersion) {
        Matcher target = VERSION.matcher(targetVersion);
        Matcher installed = VERSION.matcher(installedVersion == null ? "" : installedVersion);
        if (!target.matches() || !installed.matches()) return false;
        for (int part = 1; part <= 3; part++) {
            int comparison = new BigInteger(target.group(part)).compareTo(new BigInteger(installed.group(part)));
            if (comparison != 0) return comparison > 0;
        }
        return false;
    }

    private static long versionCode(PackageInfo info) {
        return Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
    }

    /** Who signed it, or null when Android could not say. */
    private static Signature[] signatures(PackageInfo info) {
        if (Build.VERSION.SDK_INT >= 28 && info.signingInfo != null) return info.signingInfo.getApkContentsSigners();
        return info.signatures;
    }

    static boolean sameSigner(Signature[] installed, Signature[] downloaded) {
        return installed != null && installed.length > 0 && Arrays.equals(installed, downloaded);
    }

    static String hex(byte[] bytes) {
        StringBuilder output = new StringBuilder();
        for (byte value : bytes) output.append(String.format(Locale.ROOT, "%02x", value & 0xff));
        return output.toString();
    }
}
