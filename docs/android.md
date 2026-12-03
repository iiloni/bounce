# The Android app

A [Capacitor](https://capacitorjs.com) shell around the web app, in `apps/web/android`. It is
Throw's, without the parts Bounce has no use for yet: notifications, sharing and widgets, along
with their permissions. Stable and preview builds are signed and published by the release
workflows once the owner enables them, and update themselves from GitHub Releases
([releases.md](releases.md)). Android 7 (API 24) is the minimum.

| Channel | Name | Application ID |
| --- | --- | --- |
| `stable` | Bounce | `org.iloni.bounce` |
| `preview` | Bounce Preview | `org.iloni.bounce.preview` |
| `dev` | Bounce Dev | `org.iloni.bounce.dev` |

Each channel has its own source set. They install beside each other, and beside Throw and Catch.
Each has its own launcher icon and launch screen, generated from `bounce-brand/`, and dev and
preview builds can wear the icon of an earlier channel ([branding.md](branding.md#app-icon-switcher)).

## Build it

Install JDK 21, and the Android SDK's platform 36, build-tools 36.0.0 and platform-tools. Set
`ANDROID_HOME`, put `adb` on your `PATH`, and connect a phone with USB debugging, over USB or with
`adb connect <ip>:<port>`.

```bash
./scripts/dev.sh android                 # live reload from this worktree's URL
./scripts/dev.sh android --usb           # the same, over an adb port forward
./scripts/dev.sh android --static        # bundled code, so it also opens offline
./scripts/dev.sh android --static --usb --target <device-id>
```

Each starts this checkout's stack and installs Bounce Dev, whatever `BOUNCE_CHANNEL` says. Other
arguments go to `cap run android`. Without `--usb` the phone must reach the stack's URL itself; when that URL is `localhost`, the
command forwards through adb anyway. With
it, adb forwards the worktree's own port, so sessions of other worktrees and of the other two apps
are left alone. Ctrl+C, `down` and removing the worktree end a live-reload session.

A bundled dev build sends its requests to the worktree it came from and has no server setup.
Stable and preview builds ask for a server when they first open, and require HTTPS.

To compile without a phone:

```bash
BOUNCE_CHANNEL=preview pnpm --filter @bounce/web android:sync
(cd apps/web/android && ./gradlew assemblePreviewDebug testPreviewDebugUnitTest)
```

Sync a channel before building it: the web build and the native source set must agree. Debug
builds need no signing secrets. A stable or preview release build refuses to start without its
version, a version code in Bounce's range and the signing inputs, and dev has none
([releases.md](releases.md#workflow-and-recovery)). `pnpm --filter @bounce/web android:open`
opens the project in Android Studio. CI compiles and unit-tests all three debug builds
([ci.md](ci.md#native-android-build)); `AppUpdatesTest` checks each flavor's application ID and
the updater's checks.

## How it differs from the browser

- **Data.** Rows are in a native SQLite database per account. The outbox, the session and
  preferences stay in the WebView's storage. [sync.md](sync.md) covers the driver. Backups exclude
  all of it: a restored database would not match its outbox or session.
- **Server.** `/setup` asks for the server's address, or takes an invite link, which names one.
  It can be changed from the sign-in page while nobody is signed in. Accounts are stored without
  their server's address, so `/setup` is closed while there are any.
- **Pages.** The app serves itself from `https://localhost`, with no service worker. Live reload
  serves it from the stack's URL, which has no Web Locks unless it is `localhost`.
- **Launch.** The launch screen stays until the page shows this device's rows, or for three seconds
  (`MainActivity`). A route that reads rows sets `holdsLaunchScreen` in its `staticData`, and its
  page calls `useLaunchScreenReady(useLocalRowsReady(...))` (`lib/launchScreen.ts`,
  `lib/localRows.ts`). Other pages let go at once.
- **Keyboard and bars.** The WebView draws edge to edge and never resizes. `KeyboardInsets` reports
  the insets, as `--keyboard` and the `--safe-*` tokens.
- **Back.** Closes the newest overlay, then goes back, then leaves the app open in the background.
  An overlay registers with `useBackHandler` (`lib/backButton.ts`).
- **Resume.** `ResumeRepaint` makes the WebView draw again after the app returns from the
  background.
- **Updates.** No service worker or `build.json`: the app updates as a whole. `AppUpdatesPlugin`
  installs the server's exact, newer release of the app's own channel from GitHub Releases, after
  checking its checksum, package, version, code and signing certificate, and hands it to
  Android's installer through a FileProvider limited to `cache/updates/`. It asks for
  `REQUEST_INSTALL_PACKAGES`; Android still asks the owner to allow it and to confirm. Settings ›
  Update installs it, a prompt offers it, and the page notice opens Update when the server
  requires it. Dev builds get none.

## Validate it

CI does not run the app. The `android` project of the E2E suite is Chromium with a phone viewport.
After changing the shell, the native driver or the launch, install a bundled build and go through
this on a phone, or on an emulator of API 36:

1. Install it beside another channel. Sign in, and add a category.
2. Stop the stack, or remove the port forward. Add another category, force-stop the app and open
   it. Both are there, and the sync indicator counts one waiting change.
3. Bring the server back. The change is sent, and another browser shows it.
4. Add a second account, switch between them and sign one out. Only its database goes:
   `adb shell run-as org.iloni.bounce.dev ls databases`.
5. Rename something near the bottom of a long list: the field stays above the keyboard. Back closes
   the keyboard, then a sheet, menu or dialog, then the page, then the app.
6. Force-stop and open the app. The launch screen gives way to the rows, with no loading text or
   empty page in between. Check painted frames (a screen recording), not the DOM.
7. Leave the app for a minute and return. The page is there at once, in both themes.
8. In Settings > Appearance, choose each app icon. The launcher shows one Bounce entry with the
   chosen icon, and launching from it shows that icon on the launch screen.

An emulator draws with software, where the launch screen's animation alone can hold the page up past
the three seconds. Turn animations off to tell that from a real delay:
`adb shell settings put global animator_duration_scale 0`, and `1` to restore them. If the emulator crashes or hangs while drawing, try
`-gpu swangle_indirect`. Neither says how a phone paints.
