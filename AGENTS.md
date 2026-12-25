# Bounce — agent guide

Bounce is a self-hosted, offline-first tracker for recurring chores and maintenance. It is a
companion to [Catch](https://github.com/iiloni/catch) (notes) and
[Throw](https://github.com/iiloni/throw) (projects): the same design language and stack, with
its own repository, server, accounts and data. It ships as a web app and an installable PWA, with a
Capacitor Android app from the same code.

Read `docs/spec.md` before building a feature: it says what the product is and what is out
of scope. Read `docs/decisions/` and `docs/data-model.md` before changing architecture. If a
decision or the spec no longer holds, update it in the same change rather than working around
it. Read `docs/sync.md` before adding or changing a synced collection, `docs/android.md` before
changing the Android app, `docs/branding.md` before changing artwork or accent colors, and
`docs/releases.md` before changing versions, release workflows, signing or the updaters.

## What exists

The stack, CI, accounts and offline sync, ported from Throw. The server has Better Auth with
bearer tokens, registration (`open` or `closed`), invite links, user administration, the protocol
gate and the hidden home: signup makes the account, its `homes` row and its membership in one
transaction (`auth.ts`). The web app has sign-in and sign-up, several accounts per device at
`/u/<n>` with the switcher, and Settings (`SettingsLayout`): Appearance (the device's
theme, `lib/theme.ts`, its time format, `ClockPicker` and `useClockPreference` in `lib/clock.ts`,
and Show Home Freshness %), Account, Notifications (the device's notifications and the reminder
preferences), Update (`AppUpdate`), Home (its time zone, `TimeZonePicker`), Tags (the home's tags)
and the admin's Users. A desktop lists the pages beside the open one; a phone's dock picks between
them (`SettingsTabPicker`).

Seven collections sync: `homes`, whose time zone can be edited, hierarchical `tags`, `trackers`,
`trackerTags`, `completions`, and each user's own `reminders` and `userSettings`. A user has no
settings row until their first change, which `PATCH /api/user-settings` makes; until then
`useUserSettings()` (`lib/userSettings.ts`) reads the defaults. The server has the shape proxy and
their write routes; the device has a SQLite database and an outbox per account, and the sync
indicator (`docs/sync.md`). The app is a PWA that opens offline and offers updates.

The Android app is the same web app in a Capacitor shell (`docs/android.md`), with a native SQLite
database and `/setup` for the server's address. It rings reminders with its own exact alarms.
Stable and preview builds update themselves from GitHub Releases (`AppUpdatesPlugin`), and their
release builds are signed only in the Release workflow.

Releases are Throw's pipeline (ADR 0010, `docs/releases.md`), with publishing off until the owner
sets `RELEASES_ENABLED`: `tag-release.yml`, `promote-release.yml` and `release.yml` tag, build the
GHCR image and the signed APKs, and publish them, from `scripts/{release,tag-release,changelog}.ts`.
Android version codes are 1,100,000,000 plus the Release run number. The server reports its
release at `/api/updates`, outside the protocol gate, and its channel's releases at
`/api/updates/releases`. `lib/updates.ts` checks the server, the installed app and the web build
(`lib/webUpdates.ts`); Settings › Update shows them, `UpdateDot` marks the ways into Settings,
`WebUpdatePrompt` and `AppUpdatePrompt` (Throw's dialogs, on `ui/dialog.tsx`) offer an optional
update or say a required one is needed to sync; once that is put off, the header's
`SyncIndicator` and Settings › Update go on saying so. An ended session is the indicator's too, with
Sign in again. There is no banner on the page.

The brand is the owner's source package in `bounce-brand/` (`docs/branding.md`).
`scripts/generate-brand-assets.mjs` makes every favicon, PWA icon, lockup and Android launcher and
splash icon from it, for each channel, and `pnpm check` verifies them. `BrandLockup` shows the
stable lockup in the app, and Appearance has dev and preview builds' app icon switcher
(`AppIconPicker`, Android's `AppIconsPlugin`).

The time engine is in `packages/shared/src/engine`: schedules, occurrences, windows, tracker
state, completion targets, Home Freshness % and when a reminder rings (ADRs 0003 to 0007).
Completions are judged with it on both sides, by `lib/completions.ts` of the server and of the web
app. A tracker's schedule is `relative`, `fixed_calendar`, `usage` or `none`: one with no schedule is only
logged, with no due date, meter, phase or Timing & Severity (`status` `unscheduled`, the days since
it was done); it stays off Pulse, Home Freshness % and Drift, and its `due` reminders wait for a
schedule. A usage counter (`{ every }`) is due after so many uses since its last Bounce: a use is a
completion whose `kind` is `use`, with no target, invisible to every other completion's order
(`engine/usage.ts`, `usageCount`, `withoutUses`), so offline uses add up. Its state is the same
curves in uses (`TrackerState.usage`); it is on Pulse and in Home Freshness %, off Drift, its uses
off Completion Rhythm, its `due` reminders paused and its one-offs cancelled only by a Bounce.
`hasDueDates` tells the dated types apart. Its lead in uses is its schedule's `lead`, never
`leadDays`, and with no due dates nothing is judged. Its +1 (`logUse` in `lib/bounce.ts`), every tap
a use, sits beside Bounce on Pulse, which holds the card in place meanwhile, the catalog's cards and
the tracker's dock, with an Undo toast. Its mark everywhere is
`SCHEDULE_TYPE_ICONS` (`lib/scheduleIcons.ts`).

The app shell is Catch's (ADR 0008): a floating dock and a swipe pager (`MainPagePager`) between
Pulse, Trackers and Insights, with the dock at the bottom of a phone and on its side at the left of
a desktop (`SideDock`). Its tabs slide the pages at every width, beside a tracker's pane too, with
the headers cut off at the page column's edges (`PageColumnLayer`) and the glass under them across
the screen (`PageTopBlur`); only a phone swipes. On a phone,
a tracker's view over the screen, Settings and the new tracker page close by a pull down at their top
or up at their bottom (`lib/useSwipeToDismiss.ts`, Catch's and Throw's), which leaves scrollers,
sideways swipes, fields, open panels and sheets their touches; Settings and the form move with their
title and the dock by one offset (`lib/settingsSwipe.ts`, `Page`'s `onPull`). The dock has New tracker, which opens the tracker form (`TrackerForm`) on a
page of its own, `/trackers/new`, one step at a time: a name, a schedule of any type (the common
intervals as pills, Other for any, a usage counter's count, or No schedule) and Last Done, beside a live preview of the tracker's card
(`TrackerPreview`), which wears its primary tag's color as the form's chosen options do. Under Last
Done, Tags, Duration & energy and Timing & Severity open the optional details, one group at a time,
with secondary tags and a primary tag that can be made in place. On a phone the dock carries the
form's Cancel or Back and its step dots in place of the tabs, and New tracker widens into Next and
then Create (`lib/trackerFormDock.ts`); a desktop has them under the step. Enter moves on, Escape
goes back a step and Ctrl or Cmd+Enter creates from any step. Leaving a form with anything in it
does not ask: a toast says it was discarded, with Undo to carry on where it was
(`TrackerFormPage`). Every field is shared with the tracker view's panels (`TrackerFields`). Tracker detail (`openTrackerDetail`, `TrackerDetailHost`),
opened from a tracker's name, is one view in two places: in a pane beside the page where the screen
splits (`DetailPane`, `lib/splitView.ts`, at least 672 × 480 px), where the page stays usable and
glides to its new place with the pane, its cards reflowing, and over the whole screen on a phone, Catch's open note, where the page below is
inert. On a phone it grows out of the card it opened from and shrinks back into it
(`lib/trackerTransition.ts`), and the main dock turns into its own in the same glass, as Catch's turns to a note's: the tabs give way to its actions and New tracker widens into Bounce; in the pane another tracker
fades in over the last. It is in the address as `?tracker=<id>` on any page (`lib/trackerView.ts`), so Back, Escape,
Close or the page's own tab close it, the dock's other tabs keep it open beside the next page, a
reload keeps it and a notification's link opens it; the page keeps its scroll. Its details sit beside
its notes and history where the view is wide enough (a container query). It wears its primary
tag's color, has Catch's glass toolbars at the top with Close and Delete, and shows
the name, changed where it stands (`TrackerTitle`), the status and due-line meter, and the
details (`TrackerFacts`) on cards, with Due and Last done as far off as they are (`relativeDate`),
whose schedule, duration and energy, and Timing & Severity each open their fields in a panel of the
dock (`TrackerSectionForm`, the new tracker form's fields; `/trackers/<id>/edit` redirects to the
view), each with Close in its corner, in the dock's glass, its chosen options in the tracker's color as Catch's reminder panel's are in its note's (`chosen-tint`); Timing & Severity explains its fields behind a help toggle
(`TimingHelp`). The view waits for the home, as Pulse does, since Bounce writes to it. Its own dock (`TrackerDock`, Catch's note toolbar), at the foot of the pane, or in
place of the phone's while it covers the screen, has Tags, Reminders and Log past date, each growing a panel upward out of the dock, and Bounce
where the main dock keeps New tracker; a deleted tracker's dock only
restores it. What it does offers Undo in a toast. Its notes (`TrackerNotes`) are drawn by `DescriptionPreview`, with Add notes when there are none, and
edited in Throw's BlockNote editor narrowed to text (`DescriptionEditor`: headings, paragraphs,
lists, checklists, bold, italic, underline, strikethrough and links; no code blocks, so no Shiki),
whose chunk `LazyDescriptionEditor` loads only once editing starts, with `FormattingBar` above it.
`lib/notes.ts` reads any stored notes, plain text and unknown blocks included, into what both
draw. Each change is a draft on the device (`lib/noteDrafts.ts`) until Done, Escape or closing the
tracker saves the notes alone (`saveNotes`); a draft left by a reload opens again, with its tracker. The build fails if a
file outgrows what the service worker precaches (`vite.config.ts`), so notes edit offline. Its history (`CompletionHistory`) is a month calendar of the
days done and a log of each entry with its target, drift in words and note. Log past date and an
entry's correction share one form (`CompletionForm`): a date, an optional time of day and a note
(and, logging a usage counter, whether it was used once or bounced), and the entry's removal, whose Undo restores it (`restoreCompletion`). The view's dock shows it in a
panel, and Pulse's cards in a sheet (`CompletionSheet`). Pulse, the default page (`components/Pulse`), is the radar:
Home Freshness %, Needs Bounce ranked by `compareNeedsBounce`, Coming Up and a collapsed Fresh, as
cards with one-tap Bounce, an Undo toast and Add note (`lib/bounce.ts`; its words are in
`lib/pulse.ts`), and Log past date from a long-press (`useLongPress`, `lib/longPress.ts`) or,
for a mouse or keyboard, a button beside Bounce, which shows on hover or focus and not on a touch
screen, also with an Undo toast. A card wears the view's section card (`VIEW_CARD`), or its
primary tag's root color as the catalog's and the view do (`bg-tint`, fullest in Needs Bounce,
lighter in Coming Up and a wash in Fresh, with `tint-ink` and the meter's tint tokens in
`styles.css` keeping contrast on every color; severity shows by its edge). It is laid out as the
catalog's card is, from the parts they share (`TrackerCard`): its name across the card, one line of
its bold status, dates, a miss and a pending reminder, the meter, then a footer of its duration and
energy with Bounce, in the `--radius` rather than a pill, at the bottom right; Pulse leaves out the
tags. A tap on it opens its tracker, and it stays marked while that is open in the pane. The
sections are laid out as the catalog's groups are, in its masonry (`CatalogMasonry`, `page="pulse"`):
each heading across the page above its cards, one column on a phone and two or three as the page's
width allows. Pulse is a `gallery` page, and a card that changes section
springs to its new place. Home Freshness % is hidden when the user turns off Show Home Freshness %.
`lib/clock.ts` gives Pulse the home's date, read on a tick, when the app comes back and at the
home's midnight. Each card shows the due-line meter (`components/DueLineMeter`, its geometry,
motion and words in `lib/meter.ts`), which the catalog's cards and tracker detail share. After a
completion that satisfies an occurrence, Pulse holds the card in place, with its new state, while
the meter resets (`placeHeld`), then moves it on.

Trackers is the catalog (`components/TrackerCatalog`, worked out by `lib/catalog.ts`): every
tracker once, grouped by its primary tag's root (those without one under No primary tag), Schedule
Type or Priority, filtered by tags (any or all of them, each with its whole subtree, primary or
secondary), by Energy and by Duration bands, each option with how many it would leave, and
searched by name. Search and filters are Throw's (`CatalogSearch`, sections in `CatalogFilters`):
on a desktop, a Search and filter button below the side dock's New tracker opens a full-height
glass panel beside the dock with every section, the active filters and the search field at its
foot; the page gives up only the width its gutter lacks, laid out once and sliding with the panel
and its header on one spring (`filterPanelReveal` in `lib/filterPanel.ts`, which other pages can
offer too). On a phone, a glass field and filter button float at the catalog's foot, above the
dock, whose button raises a card of tabbed sections (`SegmentedTabs`), with the active filters to
take off above the field. The grouping and filters are kept per account on
the device and cleared with its data. Each group is a gallery of Catch's warm cards (`CatalogCard`),
each in its primary tag's root color as Throw's are, at its own height in Catch's masonry
(`CatalogMasonry`, `lib/masonry.ts`): one column on a phone, two or three as the page's width
allows, every group in one canvas keyed by tracker, so a change of grouping, filters or a tracker's
tag springs each card to its new slot, across groups too, while headings glide and what comes or
goes fades. Every card stays in the page, in reading order. A card has the name, one line of its bold status, schedule
and last date, the due-line meter, and one row of its tags, duration and energy with one-tap Bounce
and its Undo toast, in the parts Pulse's cards share (`TrackerCard`); a tap on the card opens its detail, which has the rest. Cards are
selected together as Catch's notes are (`lib/catalogSelection.ts`): Catch's corner check
(`SelectCheck`), which a mouse finds on hover, and border mark a selected card; Ctrl or Cmd and
Shift for a range, Ctrl or Cmd+A, or on a phone a long-press and then taps. Escape, Back or leaving
the page lets them go. A selection outlives a search that hides some of it but never holds a
deleted tracker. While selecting, the page header's corners (`HeaderSelection`, Catch's) turn into
the count and the actions (`SelectionToolbar` in `BulkActions`): Select all, Tags (the tracker form's tag
fields, New tag included, with what they do not share marked Mixed) and Priority & timing, sheets
whose Apply sets primary and secondary tags, priority, escalation and lead time in
one write (Priority & timing leaves trackers with no schedule as they are, and sets a lead in days
only on dated ones: a usage counter's lead, in uses, is its schedule's), and Delete, each with Undo (`editTrackers`, `undoBulkEdit`, `deleteTrackers` in
`lib/trackers.ts`). Deleted trackers are in a collapsed Deleted section
(`Trash`), to open, restore or remove for good after a confirmation, one at a time or chosen
together.

The tag UI is Throw's (its `docs/tags.md`): `TagTree`, a searchable, collapsible tree with ancestry
guides whose collapsed branches the device remembers (`useCollapsedTags`); `TagBadge`, a tag's name
with its root's color and icon and its path on hover, focus or a tap; `TrackerTags`, a tracker's
tags with its primary first, which tracker detail and the catalog's cards show; `ColorTagPicker`, the primary tag by its
root's color swatch and then its children; and `TagPicker`, the secondary tags as checkboxes in
the tree. Settings › Tags, under Home, has the tags (`TagManager`): create, rename, color and icon a root
(`TagEditor` in `TagForm`, with `ColorPicker`), move under another tag, order siblings (`moveTag`,
`lib/tagTree.ts`) and delete a branch after a confirmation that counts the trackers it affects.
The tracker form's pickers make a tag in place (`NewTag`). Every change is a write in `lib/tags.ts`.
Insights (`components/Insights`, worked out by `lib/insights.ts`
with the engine's `driftRanking` and `completionRhythm`) has Drift, the trackers by average
lateness with the completions behind each, which open their detail (`DriftList`), and Completion
Rhythm, the days done by day of week and by hour, as hand-built SVG charts (`RhythmChart`) with a
table for screen readers, and History (`InsightsHistory`, worked out by `lib/history.ts`): every
entry across trackers, newest first by day, a page at a time, filtered by a tag's subtree (primary
or secondary, picked in `TagTree`), by tracker and by a day picked on its month calendar, which opens
on the newest entry's month. An entry opens its tracker. The calendar is `HistoryCalendar`, which
tracker detail's history shares. Insights leaves out deleted trackers.

Web Push is Catch's (ADR 0007): `apps/server/src/push` sends it, `/api/push` keeps each user's
browser subscriptions, and `lib/push.ts` subscribes the device for every account signed in on it and
takes an account off as it signs out. The service worker shows a message, wearing the app icon chosen in
Appearance, which `useApplyAppIcon` keeps in the Cache API for it (`rememberNotificationIcon` in
`lib/notifications.ts`, the channel rules in `lib/appIconChannels.ts`), and a tap opens its account on its tracker's detail, Bounce
one tap away: a new window at `/?account=<id>&tracker=<id>` (`lib/notificationLink.ts`), or a
message to a window already showing the account. The link is the view's own address, which the
router reads; `lib/trackerLinks.ts` hears the message, and `_app.tsx` opens the detail. Settings › Notifications
(`NotificationSettings`) turns notifications on and sends a test. The Android app has no Web Push: it
rings its own exact alarms (ADR 0007, `docs/android.md`). The page works out its account's coming
rings from the device's rows (`lib/reminderAlarms.ts`, the engine's `upcomingRings`) and hands them,
with the server and a token, to `RemindersPlugin` (`lib/nativeReminders.ts`), which `lib/push.ts`
drives in place of Web Push and `lib/localData.ts` clears per account. `ReminderAlarms` keeps them
per account, in device-protected storage, and sets one exact alarm for the soonest. Its notifications
tint the mark with the chosen app icon's glow (`AppIcons.selectedIndex`); a shade that draws app icons
shows the APK's own, Stable's on stable and preview builds and Dev's on dev. `ReminderReceiver`
rings it after `ReminderCheck` asks `GET /api/reminders/:id/ring` whether it still stands, ringing
whenever there is no answer, and `ReminderRefreshService` takes `GET /api/reminders/alarms` hourly. A
list from the server lands only if the app gave the phone nothing newer, and the page's own replaces
the phone's only once its rows have caught up with the server. A tap opens the tracker as
its account (`followNativeNotifications`). Its Bounce and Snooze work offline with the app closed
(`ReminderActions`): the phone keeps each for the account, silencing what a Bounce did and
ringing a snooze after the user's length, sends it for a few seconds online (a completion under a
UUIDv7 made there, and `POST /api/reminders/:id/snooze`, which only moves a snooze later), and the
page takes it into the outbox (`lib/notificationActions.ts`, at once when open) and acknowledges
it with its next list. On Android, Settings › Notifications also opens Android's
settings where notifications are blocked or alarms ring late.

Reminders (ADR 0007) have `/api/reminders`, with snooze, and operations in the web app's
`lib/reminders.ts`. Tracker detail lists a tracker's reminders under its details (`TrackerReminders`,
each a `ReminderChip` saying what it is set to and when it rings next) and sets, changes, snoozes
and removes them, with Undo, in its dock's Reminders panel (`RemindersPanel`, `ReminderPanel`): before each due date (days before, a quick
time or one on the dial, `TimePicker`, and Every day until done), or just once (Today, Tomorrow or
a custom day). None is on by default. Setting the first one asks for notification permission
(`askForPushOnReminder` in `lib/push.ts`) in a browser never asked; a device that will not ring
says so quietly under the list. When one rings next, and its words, are in `lib/reminderText.ts`,
from the engine, in the home's zone; Pulse's quiet "Reminder Tue 5:00 PM" line uses it too.
Settings › Notifications sets the user's snooze length (`SnoozePicker`, `snoozeMinutes`) and quick
times (`reminderTimes`, `ReminderSettings`), which go with the account through
`lib/userSettings.ts`. The server keeps when each rings next as `fire_at`, never
synced, and recomputes it (`lib/reminders.ts`) in the transaction of every write it depends on,
under the tracker's lock. `apps/server/src/reminders` is the scheduler, which rings them through
Web Push.

Server backups (ADR 0009, `docs/backups.md`) are Throw's: `apps/server/src/backups` makes, checks,
schedules and restores `bounce-backup` archives of the whole database but its sessions, under
`/api/admin/backups`, and the admin's Settings page Backups (`ServerBackups`) drives them. The image
ships the Postgres client tools and `dist/backups/cli.mjs`, which `scripts/backup.sh` runs on a
deployment's host. Startup backs up before migrations. A restore pauses the reminder scheduler, drops
the cached push keys and works out every reminder again.

The only tables are Better Auth's, `invites`, `homes`, `home_members`, those of the collections,
`completion_tombstones`, `push_subscriptions` and `push_keys`. A Bounce, a tap that satisfies
nothing and an Undo each have their own haptic (`lib/haptics.ts`) and short WebAudio sound
(`lib/sound.ts`), played by `feel` (`lib/feedback.ts`) from the taps on Pulse and in a tracker's
detail alone, never for a completion that syncs in. The sound follows the user's `sound` setting (Appearance's Sound), and the Android app is quiet
on silent or vibrate (`RingerModePlugin`). There is no search beyond the catalog's. Update this section as those land, rather than describing what is planned.

## Layout

| Path | What lives there |
| --- | --- |
| `apps/web` | Vite + React SPA, TanStack Router (file routes in `src/routes`), Tailwind v4. |
| `apps/web/android` | The Capacitor Android project, with a source set per channel. |
| `apps/server` | Hono API on Node, Drizzle (Postgres). Serves the built web app in production. |
| `packages/shared` | Zod schemas, types and pure helpers used by both apps. Exported as TypeScript source (no build step). |
| `e2e` | Playwright tests that drive the real app against the dev stack. |
| `scripts` | Development stacks, worktrees and the CI gate, with their tests. |
| `bounce-brand` | The brand source package: geometry, tokens, lettering and its own tools. Never edited by hand. |
| `docs` | The spec, decisions, data model, and the sync, Android, backups, branding, release, CI and review guides. |

## Names

| What | Value |
| --- | --- |
| Packages | `@bounce/*` |
| Environment variables | `BOUNCE_*` (names shared with other tools, such as `BETTER_AUTH_URL`, stay) |
| Compose projects | `bounce` in production, `bounce_<branch>_<hash>` per worktree |
| Development ports | 16080 to 20000, one per worktree |
| Production port | 3200 |
| Protocol header | `X-Bounce-Protocol`, protocol 4 |
| Release channels | `stable`, `preview`, `dev` (`BOUNCE_CHANNEL`; unset is `dev`) |
| Android application ID | `org.iloni.bounce`, plus `.preview` and `.dev` on those channels |

Throw uses ports 20080 to 24000 and 3100, and Catch 24080 to 28000 and 3000. None of the three
share a Compose project, volume, lock file or pnpm store, so they run beside each other. Keep it
that way when adding a name.

## Commands

Development runs in Docker, one isolated stack per Git worktree (see `WORKTREES.md`).
Always go through `./scripts/dev.sh` from the checkout you are working in; it targets that
checkout's stack. Never hard-code container or project names.

- `./scripts/dev.sh up`: start this worktree's stack and print its URL. Hot reload is on.
- `./scripts/dev.sh check`: lint, typecheck, unit tests, build. **Must pass before you finish.**
- `./scripts/dev.sh e2e <file> [--grep <pattern>]`: targeted Playwright tests
  against this worktree's stack. Select the affected specs or cases; see the E2E policy below.
- `./scripts/dev.sh android [--static] [--usb]`: install Bounce Dev on a phone or emulator.
- `./scripts/dev.sh backup <command>`: the server backup CLI against this stack, keeping backups
  in the checkout's ignored `.backups/`.
- `./scripts/dev.sh generate`: create a migration after editing `apps/server/src/db/schema.ts`.
  Commit the generated SQL, snapshot and journal.
- `./scripts/dev.sh production-smoke`: build and boot a disposable production image, and use it
  offline in a browser.
- `./scripts/dev.sh logs app`, `psql`, `shell`, `seed`, `reset -y`: see `./scripts/dev.sh help`.
- `pnpm format` (host): apply Biome formatting and import sorting.

### Pull requests and CI

- For new features and code fixes, use a draft PR targeting `main` by default unless the
  user explicitly requests a different workflow. Work in the assigned checkout; if it is
  on `main`, create a feature branch there. If the assigned checkout is on a worktree
  placeholder branch (e.g. `t3/<id>`), rename it to a semantic name — `<type>/<short-description>`
  using the Conventional Commit type as prefix (e.g. `docs/squash-merge-policy`) — before
  opening the PR, so CI runs once against the final name.
  Commit and push reviewable changes, open the
  draft PR and include its link in progress updates. Reuse an existing PR for the branch
  rather than creating a duplicate. Read-only questions do not require a PR.
- Assign the PR to its creator by default. With `gh pr create`, use `--assignee @me`;
  when reusing an existing PR, check its author and add that author as an assignee.
- Add a small set of existing descriptive labels when opening the draft: `enhancement`
  for features or improvements, `bug` for defect fixes, `documentation` for substantive
  documentation changes, `accessibility` for accessibility work and `maintenance` for CI,
  build tooling, dependencies, refactoring or test infrastructure. Choose labels that
  reflect the actual scope; do not create new labels or apply unrelated issue-status
  labels during routine PR work. Descriptive label edits neither restart CI nor authorize merging.
- Iterate on the draft without `merge on pass`. Regular checks run on updates.
  Run targeted local E2E for affected behavior with the host-scaled worker count. Reserve
  `--workers=1` for low-memory hosts or isolating a flaky test. Do not run the full local E2E suite
  as a routine finishing check.
  Also run the affected cases in Firefox when changing navigation/transitions, scrolling or
  fixed/sticky layers, focus/keyboard handling, or browser APIs with different engine support,
  and whenever a bug is reported in Firefox or a Firefox-based browser such as Zen. Keep
  this targeted; ordinary features and the default Chromium/Android checks do not need a
  second full suite. Report the tested browser version and any remaining coverage limits.
  For visual rendering bugs, verify painted frames rather than computed CSS alone (see
  `docs/ci.md`).
  Request an early full suite only for sweeping changes that benefit from broad regression
  coverage (for example, shared navigation, sync or test infrastructure changes), or when
  the user explicitly requests one. Offload it to GitHub by adding `run e2e` to the draft
  with `gh pr edit <number> --add-label 'run e2e'`; agents may do this without merge approval.
  For other changes, `merge on pass` runs the tests selected for the whole PR by
  `scripts/change-scope.ts` (see `docs/ci.md`). `run e2e` forces the full suite.
  After the requested E2E jobs finish, inspect their results and remove `run e2e` with
  `gh pr edit <number> --remove-label 'run e2e'` if upcoming commits do not need another
  full run. Keep it while fixing E2E failures or iterating on sweeping changes that still
  warrant full coverage, and reapply it later when another full run is justified.
  Wait until the run finishes before removing it. CI label edits cancel superseded runs.
  `run e2e` requests tests only: keep the PR a draft and do not enable auto-merge or merge
  without separate approval. See `docs/ci.md` for repository setup and commands.
- Use the AI review process below when the developer requests or approves a review,
  or has applied `ai review`. Recommend a review for changes to the areas listed
  there, but wait for developer approval before requesting it. The label is advisory
  and does not authorize merging.
- Without `merge on pass`, a PR reports `checks before approval`, which is red only when something
  failed, and GitHub blocks the merge because the required `validation` check never reported.
  `merge on pass` means functionality and design are approved and authorizes merging
  once required checks pass.
- A change confined to documentation (`docs/`, root Markdown, the PR
  template, `LICENSE`, `.gitignore`, `cubic.yaml`; the list is `scripts/change-scope.ts`)
  runs `check` and skips E2E, on its PR and on `main`. It still needs `merge on pass` to
  pass `validation`. One other file in the change makes it code. Do not add `run e2e` to
  such a PR.
- After the user approves functionality and design for merging, mark the PR ready and add
  `merge on pass`. Fix failures with the label left in place, then squash-merge. If a fix changes the approved functionality or design, disable pending
  auto-merge, return the PR to draft, remove the label and obtain renewed approval.
  The local `./scripts/dev.sh check` requirement still applies.
- Once the user approves the feature for `merge on pass`, shut down this worktree's dev
  stack with `./scripts/dev.sh down` from this checkout. Approval means the user is done
  manually testing the feature, so free those resources while CI runs. If failed tests
  need local investigation or fixes, bring it back with `./scripts/dev.sh up`, then run
  `./scripts/dev.sh down` again when the local work and checks are finished.
- A PR does not have to be up to date with `main` to merge: its checks ran on GitHub's
  merge of the branch with `main` as it stood then, and a passing result stays valid when
  other PRs land. Do not update the branch just because `main` advanced, since every
  update reruns the selected tests. A single squash on the tested base with the same Git
  tree can reuse the verified PR jobs, on `main` and when it is released.
- When validation passes, look at what reached `main` since the branch last included it
  (`git fetch origin main`, then `git diff --stat HEAD...origin/main`) before merging. If
  none of it touches the files or the behavior your PR changes, squash-merge as it is (`gh pr merge <number> --squash`;
  the repo ruleset only allows squash merges). If it
  does, or the branch conflicts, merge `main` into the branch yourself, read how the two
  changes combine, fix what does not fit, run targeted checks and push; that update is
  worth the rerun. Squash-merge by hand after this look rather than enabling auto-merge ahead
  of it. Also update to pick up a fix for a failure that came from `main`.
- After approval, monitor the latest commit's checks (`gh pr checks <number> --watch`),
  investigate failures, fix them and push updates until required validation passes.
  Continue through the authorized squash-merge and verify the PR is actually merged, then update
  local `main` and clean up the worktree. Opening a PR or enabling auto-merge alone does
  not complete the task.
- Your task ends with your PR merged. Do not watch `main` CI afterwards or take on a
  failure there: a red `main` only blocks releasing that commit, and the user starts an
  agent for it when needed. Do not fix a failure that comes from `main` inside an
  unrelated PR; report it instead.
- Write PR descriptions for a reviewer who has not seen the conversation. Lead with the
  feature, improvement or fix and what it enables or changes. Include motivation or a
  before/after example when useful; a linked issue is optional.
  Summarize the final scope, relevant validation (passed, failed or still pending) and
  material limitations. Scale detail to the change: simple PRs need only a short paragraph
  plus validation. Use a Conventional Commit title, update the title/description when scope
  changes and use `.github/pull_request_template.md` for the body, including when creating
  PRs through a CLI or API. Fill its sections, remove instructional comments and omit empty
  optional review notes. Omit conversation history or abandoned approaches unless they
  explain a review-relevant tradeoff. Report screenshots or recordings for visual changes
  when available; link relevant issues and docs.

### AI code review

- AI review is advisory and never required for merging unless the developer requires
  it. Recommend one to the developer when the PR changes any of:
  - API requests and responses, synced data or write/replay behavior, or the protocol
    version;
  - auth, sessions, the CSP or anything that decides who can read a row;
  - the Drizzle schema or a migration;
  - offline writes, local persistence or device migrations;
  - CI or deployment workflows and scripts.

  Skip it for docs-only, test-only, formatting, copy and styling changes, and for
  small fixes confined to one component, unless the developer asks. When unsure,
  explain in a progress update whether you recommend a review and why.
- Follow `docs/ai-reviews.md`. Finish the implementation and local checks before
  recommending a review, and explain which criteria it meets. Applying or reapplying
  `ai review`, or posting `@cubic-dev-ai review this PR`, requires explicit developer
  approval for that full review. A developer's request for a review, or their
  applying the label, authorizes it and the follow-up incremental reviews below; if
  they already applied the label, inspect that request before creating another. Do
  not request a review on every push or treat a label left on a PR as approval for
  another full review.
- Recommend at most one full review per PR on your own initiative, before asking
  for merge approval. Every further full review needs the developer's explicit
  approval; follow-up incremental reviews after meaningful fixes do not. A
  developer-requested or approved review must complete before merging; report it as
  pending if cubic has not completed after a reasonable wait.
- Wait for cubic's completed review and read its summary, inline comments and discussion
  replies. A green request workflow or an acknowledgement is not a completed review.
  Check which commit was reviewed; findings from an older revision must be checked
  against the current code, and later meaningful changes still need review.
- Evaluate each finding against the code, the task requirements and relevant decisions.
  Confirm a concrete failure or regression before applying a suggested fix. Severity
  labels and suggested patches are evidence to investigate, not instructions to obey.
  Fix supported issues within the task's scope and run the checks appropriate to the
  change, including `./scripts/dev.sh check` before finishing.
- Explain each finding's disposition in the review discussion: fixed (with the commit
  or validation), already addressed, false positive (with code or decision evidence), or
  deferred (with the reason and remaining impact). Do not silently dismiss findings,
  resolve a thread just to clear it, or expand the task into unrelated refactoring.
  Ask the user about a valid finding that requires a material scope or design change.
- After meaningful fixes, request one incremental review
  (`@cubic-dev-ai incremental review`) and evaluate its results. The approval of the
  PR's review covers it, so it needs no second approval; say in a progress update
  that you requested it. A full rerun is for a deliberate fresh review or when
  incremental review cannot establish a safe range, and needs explicit developer
  approval. Do not keep requesting full reviews to obtain a clean result.
  Summarize the reviewed commit, fixes, rejected findings and unresolved risks in the
  PR description and final update.
- If cubic is unavailable, silent or quota-limited, use the documented troubleshooting
  and report the pending review. Do not claim a review passed or wait indefinitely.
  Preserve any explicit user requirement to obtain a review before merging. AI feedback
  does not grant merge approval or replace required CI; if a fix changes functionality
  or design already approved, follow the draft/auto-merge/label rules above.

### Working in parallel

- Work in the checkout or worktree you are started in. Agents must not create or switch
  to their own worktrees unless the user explicitly asks them to. Run `./scripts/dev.sh up`
  from the assigned checkout when needed, and `down` when you are not using the stack.
- Only one agent should change the database schema at a time (Drizzle migrations are
  numbered; see `WORKTREES.md`).
- When asked to merge a worktree into `main`, squash-merge through its GitHub PR after required
  checks pass. Then fast-forward the primary checkout's
  `main` from its configured upstream, after checking its working tree. Never force-push
  `main` or bypass its required PR/check rules.
- When your work is committed and merged, finish with `./scripts/worktree.sh self-remove -y`
  from inside the worktree. It refuses to delete uncommitted work.

## Conventions

- This repository is public. Keep secrets, private hostnames, personal details, private links
  and production URLs out of it, including commits and PR text.
- Use Conventional Commits: `<type>(<optional scope>): <description>`, for example
  `feat(trackers): add completions` or `fix(sync): retry interrupted writes`.
  Use `!` or a `BREAKING CHANGE:` footer for breaking changes.
- TypeScript strict everywhere. No `any`; validate unknown data with Zod.
- Request and response shapes come from `packages/shared`. Do not redeclare them in an app.
- Read synced rows from their collection and change them through `write()`
  (`apps/web/src/lib/collections.ts`), from an operation in `lib/<name>.ts`. Every write is
  replay-safe, and the last one wins per field: there is no refusal log to port.
- Only `packages/shared/src/engine` turns an instant into a date in the home's time zone
  (`dateInZone`) or does date math. Elsewhere, pass dates as `YYYY-MM-DD` text and call it; add a
  helper there if one is missing. Never store the tracker state it computes (`docs/data-model.md`
  lists what is stored).
- Style with Tailwind utilities and the tokens in `apps/web/src/styles.css`. Tokens already
  handle dark mode via `light-dark()`, so avoid `dark:` variants. The neutrals are Catch's and
  Throw's; `--brand` is Bounce's cobalt (`docs/branding.md`), which a new accent must match in
  contrast. The chosen pill of a settings picker or a filter's choice is `segment-chosen`, lighter
  than its track in dark mode; on the phone's glass (`SegmentedTabs`) it is a tint of the ink.
- Design for touch first: no hover-only controls on mobile widths, and targets at least 44 px
  tall. The app draws edge to edge, so pad fixed UI with the `--safe-*` tokens.
- Controls appear only when they are usable. Do not add UI that advertises capability.
- Feature components go in `apps/web/src/components/<Name>/<Name>.tsx` with a
  `<Name>.test.tsx` next to them.
- Keep comments for the *why*; do not narrate the code.

### Shared files

`foundation.json` lists the files kept the same in Catch, Throw, Bounce and Dial through
[foundation](https://github.com/iiloni/foundation). `check` and CI fail when one was edited only
here. To change one:

1. Edit and test it here as usual.
2. Carry the edit into a worktree of the `foundation` checkout beside this repo, on a new branch:
   `node scripts/foundation.ts propose <worktree>`. Open a draft PR there that names every app it
   affects. The owner approves it like any other PR.
3. Once it has merged, run `node scripts/foundation.ts sync` here and commit the result with the
   change that needed it. The other apps get their own sync PRs.

If this app has to go first or needs a lasting difference, add the file to `forks` in
`foundation.json` with the reason. Foundation's sync PRs (`foundation/sync`) merge when CI passes,
without another approval; leave them alone unless one fails.

### Porting from Throw and Catch

Much of what Bounce needs already exists in Throw, and some of it only in Catch. Port a piece
when a task needs it rather than ahead of time. Keep the file's path from Throw, so a fix in one
app carries to the other as a small patch. Do not add a dependency on either repository or make
a shared package: the apps release independently, and only the files above are shared.

## Gotchas

- A new workspace package needs its own `node_modules` volume in `docker-compose.dev.yml`,
  or the container will install dependencies into the bind-mounted checkout.
- `pnpm-lock.yaml` was cut down from Throw's, so versions match it. Dependency names that contain
  "catch" are real; do not rename them.
- `.env.worktree` is written once per checkout. A value added to `scripts/worktree.sh` later
  does not reach worktrees that already exist.
- A route gets a home only from `requireHome` (`lib/requireHome.ts`), which reads it from the
  signed-in user's membership. Requests never carry a home id; do not add one to a schema.
- Development stacks run with `REGISTRATION: open`, because seeding and the E2E tests make
  accounts. Production is `closed`, which `production-smoke` covers.
- Every route under `/api` except `/api/auth`, `/api/compatibility`, `/api/health` and the reads
  of `/api/updates` answers 426 without `X-Bounce-Protocol`, unknown routes included. Clients go
  through `compatibleFetch`, except version discovery (`bootstrap` in `lib/api.ts`). A backup's
  download is the one other exception: a plain link, it carries a signed ticket instead.
- While a backup restores, every `/api` route but `/api/health` answers 503 with `Retry-After`.
  Server work that writes on its own, as the reminder scheduler does, must pause meanwhile.
- A backup holds every table but `session`. A new table needs no change there, but one that holds
  a credential belongs in `CREDENTIAL_TABLES` (`backups/postgres.ts`), and server state kept in
  memory must be dropped after a restore, as `forgetVapidKeys` drops the push keys.
- The release workflows' job outputs must not contain "bounce": the signing key's alias is a
  secret with that value, and GitHub drops any output holding a secret. Name images and APKs in
  `env` instead, as `release.yml` does.
- Completions change only through the two `lib/completions.ts`. The server's holds the tracker's row
  (`lockTracker`) for the whole write; a write that takes more locks takes the tree lock for structural writes, then tags by id, trackers by id,
  then the rest, or it deadlocks.
- A row read from a collection also has the collection's own `$` fields. Parse it with its schema
  before keeping or comparing it.
- Signup hooks run inside Better Auth's transaction (`currentTransaction` in `auth.ts`). A write
  that uses `db` there is not rolled back with the account.
- A page belongs to one account for its whole life (`lib/auth.ts`). Changing account is a full
  page load, and routes never see the `/u/<n>` prefix: use `accountPath` for a full load.
- `lib/localData.ts` clears what the device keeps for an account. Anything new that a device
  keeps per account is named after the user id and deleted there.
- Loading `lib/collections` opens the account's database and outbox. Import it only from
  components the router loads lazily: anything else would open them on the sign-in page, or before
  `finishSignOuts` has deleted what a signed-out account left.
- A write the server has taken leaves the outbox and is shown from `lib/takenWrites.ts` until its
  rows are saved on the device. It must never cover a newer row: the rule is in `docs/sync.md`.
- The outbox gives up on errors whose message names a 4xx. Retried errors keep their fixed messages
  (`classifyWriteError`).
- Electric names the rows of a shape by its key columns, so `home_id` is synced with every collection
  but `homes`; devices drop it. An edit that changes nothing must still touch `updated_at`, or answer
  a null txid, or the device waits for a transaction that never streams.
- `patches/` carries a fix to the SQLite persistence: a collection reset by a `schemaVersion` bump
  must also forget where it was in its shape.
- The service worker exists only in a production build. `scripts/production-offline.mjs`, which
  `production-smoke` runs, is its test.
- Browsers give OPFS, Web Locks and service workers only to HTTPS and localhost. On a stack's
  other addresses rows stay in memory and the app does not open offline.
- `.pnpmfile.mjs` drops Better Auth's optional peers on build tools. Without it their native
  binaries end up in the production image, whose build refuses them.
- The production server sends a content security policy (`lib/securityHeaders.ts`) that
  Vite's dev server does not. A script, frame or request to another origin works in
  development and is blocked in production until the policy allows it. Its WebAssembly and
  data URL allowances are for the device database.
- Import `test`, `expect` and Playwright types from `./fixtures` in E2E specs. Its browser
  fixture restarts app loads that Chromium drops with `net::ERR_NETWORK_CHANGED` when
  another stack changes the host's networks. The app retries its own data requests.
- An E2E test that only uses `request` is tagged `@api` and runs once in the `api` project
  instead of once per layout. The `android` project is Chromium with a phone viewport.
- Traces slow every E2E test, so only the rerun of a failed test records one
  (`playwright.config.ts`). A test that passes on its rerun is reported as flaky, which fails CI.
- Integration tests that need Postgres read `BOUNCE_TEST_POSTGRES`, which is set only inside a
  stack. Name these files `*.integration.test.ts`. CI runs just those server tests in Docker
  on the first Android shard for server and full plans. The local `./scripts/dev.sh check`
  still runs all tests against the stack.
- A shard count in `ci.yml` can change freely. Each E2E project's result is reported by its
  `e2e (<project>)` job, whose name the CI reuse scripts look for.
- `lib/localStore.ts` makes one `SQLiteConnection` per page on Android. A second one's consistency
  check would close the first's databases.
- On Android a route that reads rows holds the launch screen (`holdsLaunchScreen`), and an overlay
  that is not in the URL closes on Back through `useBackHandler`.
- `ResumeRepaint.java` is a shared file (above). `MainActivity` is this app's own and calls it from
  its lifecycle and `onTrimMemory`; keep those calls when changing it.
- Favicons, PWA icons, lockups and Android launcher and splash PNGs are generated. Change
  `bounce-brand/` and run `pnpm brand:generate` in the stack; `pnpm check` refuses hand edits and
  any brand source whose hash is not in its manifest.

## Shipping and operating

The release workflows exist but publish nothing until the owner configures signing and sets
`RELEASES_ENABLED` (`docs/releases.md`); there are no releases or deployments yet. Publishing
anything, running a release workflow, pushing tags, creating repository secrets or variables and
changing repository settings each require specific owner approval. Collect credentials only
through private secret entry, never chat; never commit signing keys.
