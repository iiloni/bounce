# Accounts and settings: where the code is

A map of accounts, the hidden home, the Settings pages and a user's own settings. [The
index](README.md) says how paths are shortened.

Decisions: ADR 0002 (homes) and ADR 0001 (what is Throw's). Which collections sync, and how, is in
[sync.md](../sync.md); each table is in [data-model.md](../data-model.md).

## Accounts on the server

The server has Better Auth with bearer tokens, registration (`open` or `closed`), invite links,
user administration, the protocol gate and the hidden home: signup makes the account, its `homes`
row and its membership in one transaction (`auth.ts`). A session is read only from the token, never
from the browser's cookie. The app takes only the server's own 401 for the end of it
(`observeSignedOut` in `lib/compatibility.ts`; "Whose answer it is" in [sync.md](../sync.md)).

## Accounts and Settings on the web

The web app has sign-in and sign-up, several accounts per device at `/u/<n>` with the switcher,
and Settings (`SettingsLayout`): Appearance (the device's theme, `lib/theme.ts`, its time format,
`ClockPicker` and `useClockPreference` in `lib/clock.ts`, and Show Home Freshness %), Account,
Notifications (the device's notifications and the reminder preferences), Update (`AppUpdate`),
Home (its time zone, `TimeZonePicker`), Tags (the home's tags) and, for an admin, Users and
Backups (`lib/settings.ts` lists the pages). A desktop lists the pages beside the open one; a
phone's dock picks between them (`SettingsTabPicker`).

Signing out is in `lib/accounts.ts`, for the account showing and for another one, and
`lib/localData.ts` deletes what the device keeps for it. `lib/signOutMark.ts` is how the tabs know of
it. `SignOutAccountHost` asks before it, and again if there are more unsent changes by then. A sign-out
that was cut short is finished by a tab still open on the account (`followAccountChanges`) or by the
next page to load (`finishSignOuts`), which tries again for files still in use
(`deleteOnceFree`). A sign-in waits for one that is under way, for 20 seconds at most (`storeSession`),
and its button says so (`routes/login.tsx`): "Accounts" in [sync.md](../sync.md) has the rules.

## Synced data and user settings

Seven collections sync: `homes`, whose time zone can be edited, hierarchical `tags`, `trackers`,
`trackerTags`, `completions`, and each user's own `reminders` and `userSettings`. A user has no
settings row until their first change, which `PATCH /api/user-settings` makes; until then
`useUserSettings()` (`lib/userSettings.ts`) reads the defaults. The server has the shape proxy and
their write routes; the device has a SQLite database and an outbox per account, and the sync
indicator (`docs/sync.md`).
