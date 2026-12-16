package org.iloni.bounce;

import static org.junit.Assert.*;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.util.Base64;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.GraphicsMode;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = {24, 36})
public class AppIconsTest {
    private static final String[] ICONS = {"stable", "preview", "dev"};
    private static final String[] ALIASES = {"StableIcon", "PreviewIcon", "DevIcon"};
    private Context context;
    private PackageManager manager;
    private int channel;

    @Before
    public void setup() {
        context = RuntimeEnvironment.getApplication();
        manager = context.getPackageManager();
        channel = AppIcons.defaultIndex(context);
    }

    private ComponentName component(String name) {
        return new ComponentName(context.getPackageName(), "org.iloni.bounce." + name);
    }

    private ComponentName launcher() {
        return manager.getLaunchIntentForPackage(context.getPackageName()).getComponent();
    }

    @Test
    public void theInstalledChannelIsTheOnlyLauncher() throws Exception {
        String expected = context.getPackageName().endsWith(".dev") ? "DevIcon"
                : context.getPackageName().endsWith(".preview") ? "PreviewIcon" : "StableIcon";
        assertEquals(expected, ALIASES[channel]);
        for (String alias : ALIASES) {
            assertEquals(alias.equals(expected),
                    manager.getActivityInfo(component(alias), PackageManager.MATCH_DISABLED_COMPONENTS).enabled);
        }
        assertEquals(component(expected), launcher());
    }

    @Test
    public void switchesEveryOfferedIconWithoutDisablingTheActivity() throws Exception {
        for (int round = 0; round < 2; round++) {
            for (int selected = channel; selected >= 0; selected--) {
                AppIcons.set(context, ICONS[selected]);
                assertEquals(component(ALIASES[selected]), launcher());
                for (int i = 0; i < ALIASES.length; i++) {
                    if (i == selected) continue;
                    assertNotEquals(PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
                            manager.getComponentEnabledSetting(component(ALIASES[i])));
                }
                assertTrue(manager.getActivityInfo(component("MainActivity"), 0).enabled);
            }
        }
        Intent view = new Intent(Intent.ACTION_MAIN).setComponent(component("MainActivity"));
        assertEquals("org.iloni.bounce.MainActivity", manager.resolveActivity(view, 0).activityInfo.name);
    }

    @Test
    public void theApplicationIconIsStablesExceptOnDev() {
        // Shades that draw app icons on notifications (One UI, SystemUI's redesign) show this
        // icon, and no switch changes it.
        int expected = context.getPackageName().endsWith(".dev") ? R.mipmap.ic_launcher_dev : R.mipmap.ic_launcher;
        assertEquals(expected, context.getApplicationInfo().icon);
        AppIcons.set(context, ICONS[0]);
        assertEquals(expected, context.getApplicationInfo().icon);
    }

    @Test
    public void aDirectLaunchSplashMatchesTheIconTheSystemDraws() {
        // A notification's tap opens MainActivity itself, which has no icon of its own: Android
        // 12+ draws the application icon, and earlier versions draw the compat splash.
        int application = context.getPackageName().endsWith(".dev") ? 2 : 0;
        assertEquals(application, AppIcons.applicationIndex(context));
        for (int i = channel; i >= 0; i--) {
            AppIcons.set(context, ICONS[i]);
            int expected = android.os.Build.VERSION.SDK_INT >= 31 ? application : i;
            assertEquals(expected, AppIcons.launchIndex(context, component("MainActivity")));
        }
    }

    @Test
    public void theSelectedIconFollowsTheSwitcher() {
        assertEquals(channel, AppIcons.selectedIndex(context));
        for (int round = 0; round < 2; round++) {
            for (int i = channel; i >= 0; i--) {
                AppIcons.set(context, ICONS[i]);
                assertEquals(i, AppIcons.selectedIndex(context));
            }
            AppIcons.set(context, ICONS[channel]);
            assertEquals(channel, AppIcons.selectedIndex(context));
        }
    }

    @Test
    public void launchSplashFollowsTheSelectedAlias() {
        for (int i = 0; i <= channel; i++) {
            AppIcons.set(context, ICONS[i]);
            int launchIcon = AppIcons.launchIndex(context, launcher());
            assertEquals(i, launchIcon);
            assertChannelHue(i, AppIcons.glowColor(context, launchIcon));
        }
    }

    @Test
    public void buildsRefuseIconsOfEarlierChannels() {
        for (int i = channel + 1; i < ICONS.length; i++) {
            String icon = ICONS[i];
            assertThrows(IllegalArgumentException.class, () -> AppIcons.set(context, icon));
            assertThrows(IllegalArgumentException.class, () -> AppIcons.preview(context, icon));
        }
        for (String alias : ALIASES) {
            assertEquals(PackageManager.COMPONENT_ENABLED_STATE_DEFAULT, manager.getComponentEnabledSetting(component(alias)));
        }
    }

    @Test
    public void invalidChoicesLeaveTheLauncherAlone() {
        assertThrows(IllegalArgumentException.class, () -> AppIcons.set(context, "nightly"));
        assertThrows(IllegalArgumentException.class, () -> AppIcons.set(context, null));
        for (String alias : ALIASES) {
            assertEquals(PackageManager.COMPONENT_ENABLED_STATE_DEFAULT, manager.getComponentEnabledSetting(component(alias)));
        }
    }

    private static int brightness(int color) {
        return Color.red(color) + Color.green(color) + Color.blue(color);
    }

    // Cobalt is a deep, low-red blue; the indigo has more red than green; sky blue is pale.
    private static void assertChannelHue(int channel, int color) {
        int r = Color.red(color);
        int g = Color.green(color);
        int b = Color.blue(color);
        String hex = String.format("#%06X", color & 0xFFFFFF);
        if (channel == 0) assertTrue("cobalt " + hex, b > r + 60 && b > g && r < 80);
        if (channel == 1) assertTrue("indigo " + hex, b > g + 20 && r > g);
        if (channel == 2) assertTrue("sky blue " + hex, b > r + 20 && g > r + 40 && r > 80);
    }

    // The rings are pale tints of the channel: lavender on preview, blue on the others.
    private static void assertRingHue(int channel, int color) {
        int r = Color.red(color);
        int g = Color.green(color);
        int b = Color.blue(color);
        String hex = String.format("#%06X", color & 0xFFFFFF);
        if (channel == 1) assertTrue("lavender " + hex, b > g + 20 && r > g);
        else assertTrue("pale blue " + hex, b > r + 20 && g > r);
    }

    @Test
    @Config(sdk = 36)
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    public void previewsRenderEachChannelsOwnAdaptiveArtworkWithoutChangingTheChoice() throws Exception {
        for (int i = 0; i <= channel; i++) {
            String source = AppIcons.preview(context, ICONS[i]);
            assertTrue(source.startsWith("data:image/png;base64,"));
            byte[] bytes = Base64.decode(source.substring(source.indexOf(',') + 1), Base64.DEFAULT);
            Bitmap image = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
            assertNotNull(image);
            assertEquals(256, image.getWidth());
            assertEquals(256, image.getHeight());
            // The platform's adaptive mask leaves the corners clear.
            assertEquals(0, Color.alpha(image.getPixel(0, 0)));
            int background = image.getPixel(8, 136);
            assertChannelHue(i, background);
            // The front rims of both rings, on the icon's vertical axis: Bounce's foreground takes
            // the channel's color too, so a preview that paired the wrong foreground fails here.
            for (int y : new int[] {169, 214}) {
                int ring = image.getPixel(128, y);
                assertRingHue(i, ring);
                assertTrue(String.format("ring #%06X on #%06X", ring & 0xFFFFFF, background & 0xFFFFFF),
                        brightness(ring) > brightness(background) + 60);
            }
            image.recycle();
        }
        for (String alias : ALIASES) {
            assertEquals(PackageManager.COMPONENT_ENABLED_STATE_DEFAULT, manager.getComponentEnabledSetting(component(alias)));
        }
    }
}
