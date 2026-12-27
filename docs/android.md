# The Android app

A [Capacitor](https://capacitorjs.com) shell around the web app, in `apps/web/android`. It is
Throw's, without the parts Bounce has no use for yet: sharing and widgets, along with their
permissions. It rings reminders itself, as Catch's app does ([Reminders](#reminders)). Stable and
preview builds are signed and published by the release workflows once the owner enables them, and
update themselves from GitHub Releases ([releases.md](releases.md)). Android 7 (API 24) is the
minimum.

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
./scripts/dev.sh android --static --usb --target <device>
```

Each starts this checkout's stack and installs Bounce Dev, whatever `BOUNCE_CHANNEL` says. Without
`--usb` the phone must reach the stack's URL itself; when that URL is `localhost`, the command
forwards through adb anyway. With it, adb forwards the worktree's own port, so sessions of other
worktrees and of the other two apps are left alone. Ctrl+C, `down` and removing the worktree end a
live-reload session.

- **Which device.** `--target`, or else `ANDROID_SERIAL`, takes a serial, the start of one, or part
  of the model or device name that `adb devices -l` shows, which is a code such as `SM_…` on Samsung
  phones. It must match one device. With neither, a terminal gets the only physical device, or is
  asked which one. Without a terminal, as when an agent runs it, the command lists the devices and
  installs nothing.
- **What `--static` sends.** Only what changed since the last install, when `adb` can. platform-tools
  37.0.1 can't on Android 16 and later: it sends the whole app, and the command says so. It installs
  over the app that is there and never uninstalls it, so when Android refuses the new one, the old
  one and its unsynced changes stay. Live reload goes through `cap run`, which does uninstall an app
  it cannot replace, such as one signed on another computer.
- **Other options** go to `cap run android`, or to Gradle with `--static`. Gradle gets them before
  the build task, so `clean` works, but an option of that task itself, such as `--rerun`, doesn't.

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
opens the project in Android Studio. CI compiles and unit-tests all three debug builds in the full
runs on `main` and on PRs that change what the builds use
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
- **The first native call.** Android can send the answer to a page's first native call to the page
  before it, after a reload or an account switch. `index.html` makes one that nothing waits for, so
  that it isn't the database's.
- **Launch.** The launch screen stays until the page shows this device's rows, or for three seconds
  (`MainActivity`). A route that reads rows sets `holdsLaunchScreen` in its `staticData`, and its
  page calls `useLaunchScreenReady(useLocalRowsReady(...))` (`lib/launchScreen.ts`,
  `lib/localRows.ts`). Other pages let go at once.
- **Keyboard and bars.** The WebView draws edge to edge and never resizes. `KeyboardInsets` reports
  the insets, as `--keyboard` and the `--safe-*` tokens.
- **Feedback.** `HapticFeedback` plays the device's tuned haptics. The WebView's sounds play at
  media volume, which silent and vibrate leave on, so `lib/sound.ts` asks `RingerMode` first.
- **Back.** Closes the newest overlay, then goes back, then leaves the app open in the background.
  An overlay registers with `useBackHandler` (`lib/backButton.ts`).
- **Resume.** `ResumeRepaint` makes the WebView draw again after the app returns from the
  background, and after a background memory trim handled with the window already shown.
- **Updates.** No service worker or `build.json`: the app updates as a whole. `AppUpdatesPlugin`
  installs the server's exact, newer release of the app's own channel from GitHub Releases, after
  checking its checksum, package, version, code and signing certificate, and hands it to
  Android's installer through a FileProvider limited to `cache/updates/`. It asks for
  `REQUEST_INSTALL_PACKAGES`; Android still asks the owner to allow it and to confirm. Settings ›
  Update installs it, and a prompt offers it, or opens Update when the server requires it. Dev
  builds get none. Android 9 and 10 name a downloaded file's signer only when also asked for the
  older `GET_SIGNATURES` (`archiveFlags`).
- **Notifications.** No Web Push: the app rings its own alarms, below.

## Reminders

The phone rings reminders with exact alarms of its own ([ADR 0007](decisions/0007-reminders.md)),
offline, with the app closed and after a restart, and asks the server before each ring whether it
still stands.

- **Alarms.** The page works out its account's coming rings from the rows on the device, as the
  server does, with the words of its Web Push (`lib/reminderAlarms.ts`), and hands them to
  `RemindersPlugin` with the server's address, the session's token and whether changes wait to be
  sent (`lib/nativeReminders.ts`). `ReminderAlarms` keeps them per account and sets one alarm, with
  `setExactAndAllowWhileIdle`, for the soonest ring of every account signed in on the phone. An
  account's list reaches the phone while it is in use; the others' come from the refresh.
- **Caught up.** The page's list replaces the phone's once its rows have caught up with the server
  since it opened (every collection `isReady()`). Before then, as when it opens offline, its rows
  may be older than what the refresh brought, so the phone takes only the reminders the page saw
  change since it last handed a list over, by a change made there or one that reached it, and
  drops those of them it no longer lists. It also drops every reminder of a tracker deleted since,
  including one the page has no row of. The page hands over each change made there at once.
- **The check.** `ReminderReceiver` takes the alarm with `goAsync`, and `ReminderCheck` asks
  `GET /api/reminders/<id>/ring?at=<ms>`, with four seconds for all the rings due. A ring the server
  says no longer stands (done, removed, moved later, or its tracker deleted) stays silent, and the
  phone takes the reminder's coming rings from the answer. No answer rings: no network, a timeout,
  an error, an expired session, changes still waiting to be sent, or a phone not unlocked since a
  restart. Logcat's `BounceReminders` says which.
- **Refresh.** `ReminderRefreshService`, an hourly job kept across restarts, takes each account's
  list from `GET /api/reminders/alarms`, for changes made on other devices.
- **Newer wins.** A list from the refresh lands only if the app gave the phone nothing since it was
  asked for (a revision per account, which starts anew at random for each sign-in), and never while
  the app has changes waiting to be sent. A check's answer stands unless the phone made changes it
  may not know of since the ring came due: changes still waiting, or sent meanwhile. It also fails
  if the account signed out and in again. Then the ring rings, if the reminder is still listed.
  Otherwise the answer replaces the reminder's alarm, unless the app or the refresh handed over a
  list meanwhile, which may know more. Either way the answer decides the ring: answers about other
  reminders, and lists that leave this one as it was, do not turn a "no" into a ring. The phone remembers each ring it gave for a day, so an older list cannot ring it
  again, and drops a ring more than a day late. A ring that came due but was not given yet, as
  when Doze holds the alarm back, survives a new list that no longer has it, as one worked out
  after the server rang it: the check still asks about it. So a chore done on the phone in those
  minutes can still ring once.
- **Restarts, updates and clocks.** The receiver sets the alarm again on `LOCKED_BOOT_COMPLETED`,
  `BOOT_COMPLETED`, `MY_PACKAGE_REPLACED`, a change of time or zone, and a change of the
  exact-alarm permission. Alarms, account names and tracker names are in device-protected storage,
  so they ring before the first unlock. Tokens are in credential-encrypted storage, so those rings
  go unchecked.
- **Exact.** `USE_EXACT_ALARM` lets Android 13 and later ring at the minute from install. On
  Android 12 the user can take `SCHEDULE_EXACT_ALARM` away, and the phone then rings some minutes
  late, which Settings › Notifications offers to put right. Taking it away also cancels the alarm
  that was set, with no word to the app: the next refresh, or opening the app, sets it again, so a
  ring due before then is missed.
- **Notifications.** One per reminder, tagged with its account and id, on the Reminders channel,
  named after its account when several are signed in. Each, the test included, wears
  `ic_stat_bounce`, the mark generated to fill the status bar's box
  ([branding.md](branding.md#android-resources)), tinted with the chosen app icon's glow
  (`AppIcons.selectedIndex`). A shade that draws app icons on notifications in its place, as
  Samsung's One UI and SystemUI's redesigned shade do, shows the APK's application icon, which no
  switch changes at runtime: Stable's on stable and preview builds, Dev's on dev. A tap
  opens the tracker's detail as that account, loading `/?account=<id>&tracker=<id>` when another is showing. A reminder that leaves
  the list takes its notification with it. Turning the Reminders channel off in Android's settings
  reads as blocked, and Settings opens that channel's page.
- **An ended session.** Only the server's own 401 ends it here ([sync.md](sync.md), "Whose answer it
  is"). The phone then forgets the token: its alarms ring on as they are, unchecked, and nothing is
  refreshed or sent until the app is opened. A proxy's 401 is no answer, and the next hour tries again.
- **Accounts.** Signing an account out, or going to sign in again once its session has ended, takes its
  alarms, token and notifications. The last account to sign out also turns notifications off, for whoever signs in
  next. At launch the phone forgets any account no longer signed in.
- **Settings.** Settings › Notifications turns them on and off for every account on the phone, asks
  for `POST_NOTIFICATIONS` on Android 13 and later, opens Android's settings where they are
  blocked, and sends a test. Setting a first reminder turns them on unless they were turned off
  before. Turned on, they ring what comes next, not what came due while they were off.

- **Bounce and Snooze.** Each notification has both, which work offline and with the app closed,
  without opening it. `ReminderReceiver` takes them with `goAsync`, and `ReminderActions` keeps
  the tap in the account's entry at once (`ReminderAlarms.bounce`, `snooze`), dismisses the
  notification, and tells an open page (the plugin's `action` event). The page reads what its
  account kept (`pendingActions`), writes it through `lib/completions.ts` or `lib/reminders.ts`
  (`lib/notificationActions.ts`), and acknowledges it with the next list it hands over once the
  write is in the outbox (`bounced`, `snoozed`). A write the device could not keep is not
  acknowledged, and the phone keeps the tap. Bounce is a completion under a UUIDv7 made on the
  phone, at the tap's instant, so it is never logged twice. Until the page has it, or a list from
  the server after it took it, the phone spends the tracker's one-offs and its rings for that due
  date or an earlier one without ringing them, also one already being asked about. From a
  one-off's notification, or from a ring before its due date's window, which the completion
  counts for nothing (`satisfies`), that is the one-offs alone: the due reminders follow when the
  page or the server works them out again. Once the page has it, the phone keeps it for a day as
  taken, so the same button cannot log it twice, and still holds the tracker's alarms that the
  page's list did not vouch for, as one the hourly refresh brought that the page has no row of.
  Snooze rings again after the user's snooze length, which the page hands over with the home's
  zone (`timeZone`, `snoozeMinutes`), over any list that does not have it yet. Until the server
  has it, that ring is not checked first. A ring names its due date (`dueOn`), which the snooze is
  for. The page takes a Snooze from the rows it has, and its outbox sends it to the same route as
  the phone, so a replay never shortens a later snooze.
- **Sent at once.** Online, `ReminderActions` also sends the tap for up to eight seconds:
  `POST /api/trackers/<id>/completions`, dated in the home's zone as the server has it now, which
  `GET /api/reminders/alarms` says (`timeZone`) and the phone keeps, and
  `POST /api/reminders/<id>/snooze`, which only moves a snooze later. It then takes
  `GET /api/reminders/alarms`. A server that answers for good (taken, or refused, such as a tracker
  that is gone) is not asked again. Anything else waits for the page or the hourly refresh, which
  sends it before asking for the list. A Bounce waits for the page until the phone has the zone.
  Logcat's `BounceReminders` says why one was not sent.

## Validate it

CI does not run the app. The `android` project of the E2E suite is Chromium with a phone viewport.
After changing the shell, the native driver or the launch, install a bundled build and go through
this on a phone, or on an emulator of API 36:

1. Install it beside another channel. Sign in, and add a tag.
2. Stop the stack, or remove the port forward. Add another tag, force-stop the app and open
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

After changing reminders on the phone, go through this on a phone, as an emulator's Doze and
alarms differ. Use a bundled build (`--static`), so the page is not what rings. Follow
`adb logcat -s BounceReminders`, and see the alarm with
`adb shell dumpsys alarm | grep -A4 org.iloni.bounce.dev`.

1. In Settings > Notifications, turn notifications on (Android 13 and later asks) and send a test.
   It shows with Bounce's icon in its color.
2. Set a one-off reminder two minutes ahead, then swipe the app away from Recents. It rings at its
   minute, and a tap opens the tracker's detail. Not `am force-stop`: from Android 15 that cancels
   the app's alarms until it is opened again. Do force-stop it once, open it, and see
   `dumpsys alarm` list the alarm again.
3. Set another, then Bounce the tracker in a browser. The phone stays silent, and logcat says it
   no longer stands.
4. Turn on airplane mode and set one: it rings at its minute, unchecked.
5. Doze: set one five minutes ahead, turn the screen off and run
   `adb shell dumpsys battery unplug` then `adb shell dumpsys deviceidle force-idle`. It rings at its
   minute. Again with the chore done in a browser: logcat says whether Doze let the check through.
   Undo with `adb shell dumpsys deviceidle unforce` and `adb shell dumpsys battery reset`. Space
   the reminders of one try well apart: Doze limits how often an app's alarms go off.
6. Set one five minutes ahead and restart the phone without unlocking it: it rings on the lock
   screen. Install the app again over itself (`./scripts/dev.sh android --static`), and the alarm
   is still set.
7. Change the phone's time zone: the alarm moves with the home's zone, not the phone's.
8. Sign in a second account and set reminders on both. Each notification names its account, and
   a tap on the other's switches to it. Sign one out: its notifications and alarms go, and the
   other's still ring.
9. Set a reminder in a browser, then run the hourly refresh now:
   `adb shell cmd jobscheduler run -f org.iloni.bounce.dev 724008`. The alarm appears.
10. Bounce from a notification with the app swiped away and the phone online. The notification
    goes, the app does not open, and a browser shows the completion within seconds, done at the
    tap. Open the app: it shows the one completion, not two, and the sync indicator settles.
11. Turn on airplane mode, swipe the app away, and Bounce from a notification of a reminder that
    repeats daily. Nothing more rings for that due date. Open the app, still offline: the
    completion shows, with one change waiting. Turn airplane mode off: it is sent once, and a
    browser shows it.
12. Set the snooze length to 15 minutes in Settings › Notifications. Offline, with the app swiped
    away, Snooze a notification: it goes, and `dumpsys alarm` shows the alarm 15 minutes on. It
    rings then, unchecked, with both buttons. Back online, a browser shows the snooze on the
    reminder once the app is opened or the refresh runs. Online, a Snooze reaches a browser at
    once.
13. With two accounts, Bounce and Snooze one account's notification while the other is showing.
    Only that account gets the completion or snooze, when it is next opened. Snooze, then sign
    that account out before the snooze comes: it does not ring.
14. Bounce or Snooze with the app open on the same account: the change is in the outbox at once,
    and shows on the page.

An emulator draws with software, where the launch screen's animation alone can hold the page up past
the three seconds. Turn animations off to tell that from a real delay:
`adb shell settings put global animator_duration_scale 0`, and `1` to restore them. If the emulator crashes or hangs while drawing, try
`-gpu swangle_indirect`. Neither says how a phone paints.
