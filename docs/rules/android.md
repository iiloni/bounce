---
paths:
  - "apps/web/android/**"
  - "apps/web/capacitor.config.ts"
  - "apps/web/src/lib/backButton.ts"
  - "apps/web/src/lib/keyboard.ts"
  - "apps/web/src/lib/launchScreen.ts"
  - "apps/web/src/lib/localStore.ts"
  - "apps/web/src/lib/nativeReminders.ts"
  - "apps/web/src/lib/notificationActions.ts"
  - "apps/web/src/lib/reminderAlarms.ts"
  - "apps/web/src/lib/systemBars.ts"
---

# The Android app

**Read [docs/android.md](../android.md) before changing the Android app.** It has how to build it,
how it differs from the browser, how it rings reminders and what to check on a phone, since CI does
not run the app.

- `./scripts/dev.sh android [--static] [--usb] --target <device>` installs Bounce Dev on a phone or
  emulator; use `--static` for bundled code and offline testing.
- Agents name a device every time, with `--target` or `ANDROID_SERIAL`: the serial that
  `./scripts/android-device.sh start` prints. Never start an emulator in another way. Run `start`
  again for more time, and `./scripts/android-device.sh stop` when done. The owner's phone is often
  connected, so never install on it, or run `adb` against it, unless the owner asks. Without a
  terminal the command picks nothing.
- Live reload goes through `cap run`, which restarts the host's `adb` server when a query takes more
  than 5 seconds, and that disconnects wireless phones. Agents run it against an `adb` server of
  their own. A second server takes USB and paired wireless phones too, so export
  `ANDROID_ADB_SERVER_PORT=<port>`, `ADB_MDNS=0` and `ADB_MDNS_AUTO_CONNECT=0`, start it with
  `adb --one-device none start-server`, and check that `adb devices` lists only the emulator.
- `--static` doesn't use `cap run`, and doesn't wait for a device that is still starting. `start`
  returns once Android runs.
- `scripts/android-device.sh`, which picks the device and installs, is a shared file
  (`shared-files.md` here). It also starts and stops the checkout's emulator, by the rules in
  foundation's `docs/turn-queue.md`. `scripts/dev.sh` is this app's own and calls it.
- A route that reads rows holds the launch screen (`holdsLaunchScreen`), and an overlay
  that is not in the URL closes on Back through `useBackHandler`.
- `lib/localStore.ts` makes one `SQLiteConnection` per page. A second one's consistency
  check would close the first's databases.
- `ResumeRepaint.java` is a shared file (`shared-files.md` here). `MainActivity` is this app's own
  and calls it from its lifecycle and `onTrimMemory`; keep those calls when changing it.
- Launcher and splash PNGs are generated (`branding.md` here). Never commit signing keys.
