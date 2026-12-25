package org.iloni.bounce;

import static org.junit.Assert.*;

import android.Manifest;
import android.content.ComponentName;
import android.content.Context;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.ProviderInfo;
import android.content.pm.Signature;
import android.net.Uri;
import androidx.core.content.FileProvider;
import java.io.File;
import java.net.URL;
import java.util.Arrays;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;

/**
 * The updater's checks, and each channel's build as the updater sees it. Gradle runs this once
 * per flavor and says which with `bounce.channel` (build.gradle).
 */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = {24, 36})
public class AppUpdatesTest {
    private static final String CHANNEL = System.getProperty("bounce.channel", "dev");
    private static final String DIGEST = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    private Context context;

    @Before
    public void setup() {
        context = RuntimeEnvironment.getApplication();
    }

    @Test
    public void eachChannelInstallsUnderItsOwnApplicationId() throws Exception {
        String expected = CHANNEL.equals("stable") ? "org.iloni.bounce" : "org.iloni.bounce." + CHANNEL;
        assertEquals(expected, context.getPackageName());
        assertEquals(CHANNEL, AppUpdatesPlugin.channelOf(context.getPackageName()));
        // Without the Release workflow's version, a build is a development one and never "newer".
        PackageInfo installed = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
        assertEquals("0.0.0-dev", installed.versionName);
        assertFalse(AppUpdatesPlugin.newer("0.0.0-dev", installed.versionName));
    }

    @Test
    public void channelsFollowTheApplicationIdSuffix() {
        assertEquals("stable", AppUpdatesPlugin.channelOf("org.iloni.bounce"));
        assertEquals("preview", AppUpdatesPlugin.channelOf("org.iloni.bounce.preview"));
        assertEquals("dev", AppUpdatesPlugin.channelOf("org.iloni.bounce.dev"));
    }

    @Test
    public void installsOnlyAReleaseOfTheAppsOwnChannel() {
        assertNull(AppUpdatesPlugin.refusal("1.2.3", "stable", "stable"));
        assertNull(AppUpdatesPlugin.refusal("1.2.3-preview", "preview", "preview"));
        String[][] refused = {
            {"1.2.3-preview", "preview", "stable"},
            {"1.2.3", "stable", "preview"},
            {"1.2.3", "preview", "preview"},
            {"1.2.3", "stable", "dev"},
            {"0.0.0-dev", "dev", "dev"},
            {"1.2", "stable", "stable"},
            {"01.2.3", "stable", "stable"},
            {"1.2.3-beta", "stable", "stable"},
            {"1.2.3/../../evil", "stable", "stable"},
            {"1.2.3\n", "stable", "stable"},
            {null, "stable", "stable"},
        };
        for (String[] request : refused) {
            assertNotNull(Arrays.toString(request), AppUpdatesPlugin.refusal(request[0], request[1], request[2]));
        }
    }

    @Test
    public void downloadsOnlyFromThisRepositorysReleases() throws Exception {
        assertEquals("https://github.com/iiloni/bounce/releases/download/v1.2.3-preview/bounce-1.2.3-preview.apk",
            AppUpdatesPlugin.apkUrl("1.2.3-preview"));
        assertThrows(IllegalArgumentException.class, () -> AppUpdatesPlugin.apkUrl("1.2.3/../../x"));
        String[] allowed = {
            AppUpdatesPlugin.apkUrl("1.2.3"),
            AppUpdatesPlugin.apkUrl("1.2.3") + ".sha256",
            "https://objects.githubusercontent.com/github-production-release-asset/1/2?X-Amz=1",
            "https://release-assets.githubusercontent.com/github-production-release-asset/1/2",
            "https://GitHub.com:443/iiloni/bounce/releases/download/v1.2.3/bounce-1.2.3.apk",
        };
        for (String url : allowed) assertTrue(url, AppUpdatesPlugin.allowedUrl(new URL(url)));
        String[] refused = {
            "http://github.com/iiloni/bounce/releases/download/v1.2.3/bounce-1.2.3.apk",
            "https://github.com/iiloni/throw/releases/download/v1.2.3/throw-1.2.3.apk",
            "https://github.com/iiloni/catch/releases/download/v1.2.3/catch-1.2.3.apk",
            "https://github.com/evil/bounce/releases/download/v1.2.3/bounce-1.2.3.apk",
            "https://github.com/iiloni/bounce/archive/refs/tags/v1.2.3.zip",
            "https://github.com.evil.example/iiloni/bounce/releases/download/v1/x.apk",
            "https://evil.example/iiloni/bounce/releases/download/v1.2.3/bounce-1.2.3.apk",
            "https://user@github.com/iiloni/bounce/releases/download/v1.2.3/bounce-1.2.3.apk",
            "https://github.com:8443/iiloni/bounce/releases/download/v1.2.3/bounce-1.2.3.apk",
            "https://githubusercontent.com/x",
            "https://raw.githubusercontent.com/iiloni/bounce/main/x.apk",
            "http://objects.githubusercontent.com/x",
        };
        for (String url : refused) assertFalse(url, AppUpdatesPlugin.allowedUrl(new URL(url)));
    }

    @Test
    public void readsOnlyTheChecksumOfTheExpectedFile() throws Exception {
        String name = AppUpdatesPlugin.apkName("1.2.3");
        assertEquals("bounce-1.2.3.apk", name);
        assertEquals(DIGEST, AppUpdatesPlugin.parseChecksum(DIGEST + "  " + name + "\n", name));
        assertEquals(DIGEST, AppUpdatesPlugin.parseChecksum(DIGEST.toUpperCase() + " *" + name, name));
        String[] refused = {
            "",
            DIGEST,
            DIGEST + "  bounce-1.2.4.apk",
            DIGEST + "  " + name + "\n" + DIGEST + "  other.apk",
            DIGEST.substring(1) + "  " + name,
            DIGEST + "0  " + name,
            DIGEST.replace('a', 'g') + "  " + name,
            DIGEST + "  bounce-1x2x3.apk",
        };
        for (String text : refused) {
            assertThrows(text, Exception.class, () -> AppUpdatesPlugin.parseChecksum(text, name));
        }
        assertEquals("00ff10", AppUpdatesPlugin.hex(new byte[] {0, (byte) 0xff, 0x10}));
    }

    @Test
    public void installsOnlyForwardInCoreVersion() {
        assertTrue(AppUpdatesPlugin.newer("1.10.0", "1.9.0"));
        assertTrue(AppUpdatesPlugin.newer("2.0.0", "1.99.99"));
        assertTrue(AppUpdatesPlugin.newer("1.2.4-preview", "1.2.3-preview"));
        assertTrue(AppUpdatesPlugin.newer("99999999999999999999.0.0", "1.0.0"));
        assertFalse(AppUpdatesPlugin.newer("1.9.0", "1.10.0"));
        assertFalse(AppUpdatesPlugin.newer("1.2.3", "1.2.3"));
        assertFalse(AppUpdatesPlugin.newer("1.2.3", "1.2.3-preview"));
        assertFalse(AppUpdatesPlugin.newer("1.0.0", null));
        assertFalse(AppUpdatesPlugin.newer("1.0.0", "0.0.0-dev"));
    }

    @Test
    public void handsTheInstallerOnlyTheUpdateCache() throws Exception {
        PackageManager manager = context.getPackageManager();
        PackageInfo info = manager.getPackageInfo(context.getPackageName(), PackageManager.GET_PERMISSIONS);
        assertTrue(Arrays.asList(info.requestedPermissions).contains(Manifest.permission.REQUEST_INSTALL_PACKAGES));

        String authority = context.getPackageName() + ".fileprovider";
        ProviderInfo provider = manager.getProviderInfo(
            new ComponentName(context, FileProvider.class), PackageManager.GET_META_DATA);
        assertEquals(authority, provider.authority);
        assertFalse(provider.exported);
        assertTrue(provider.grantUriPermissions);

        File updates = new File(context.getCacheDir(), "updates");
        assertTrue(updates.isDirectory() || updates.mkdirs());
        Uri uri = FileProvider.getUriForFile(context, authority, new File(updates, "bounce-update.apk"));
        assertEquals(authority, uri.getAuthority());
        File elsewhere = new File(context.getFilesDir(), "bounce-update.apk");
        assertThrows(IllegalArgumentException.class, () -> FileProvider.getUriForFile(context, authority, elsewhere));
        File database = new File(context.getCacheDir(), "other.apk");
        assertThrows(IllegalArgumentException.class, () -> FileProvider.getUriForFile(context, authority, database));
    }

    @Test
    public void takesNoAnswerAboutTheSignerForARefusal() {
        Signature[] ours = {new Signature("30")};
        assertTrue(AppUpdatesPlugin.sameSigner(ours, new Signature[] {new Signature("30")}));
        assertFalse(AppUpdatesPlugin.sameSigner(ours, new Signature[] {new Signature("31")}));
        assertFalse(AppUpdatesPlugin.sameSigner(ours, null));
        assertFalse(AppUpdatesPlugin.sameSigner(null, null));
        assertFalse(AppUpdatesPlugin.sameSigner(new Signature[0], new Signature[0]));
    }
}
