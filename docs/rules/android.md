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

- `./scripts/dev.sh android [--static] [--usb]` installs Bounce Dev on a phone or emulator; use
  `--static` for bundled code and offline testing.
- A route that reads rows holds the launch screen (`holdsLaunchScreen`), and an overlay
  that is not in the URL closes on Back through `useBackHandler`.
- `lib/localStore.ts` makes one `SQLiteConnection` per page. A second one's consistency
  check would close the first's databases.
- `ResumeRepaint.java` is a shared file (`shared-files.md` here). `MainActivity` is this app's own
  and calls it from its lifecycle and `onTrimMemory`; keep those calls when changing it.
- Launcher and splash PNGs are generated (`branding.md` here). Never commit signing keys.
