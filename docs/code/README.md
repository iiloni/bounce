# Code maps

Where each feature's code is and how its parts fit together, for whoever changes it next. What
the product should do is in [the spec](../spec.md), fields and write rules are in
[the data model](../data-model.md) and the reasons are in [the decisions](../decisions).

| Map | Covers |
| --- | --- |
| [accounts.md](accounts.md) | Accounts, the hidden home, the Settings pages and user settings |
| [shell.md](shell.md) | The docks, the page pager and pulling a page away |
| [pulse.md](pulse.md) | Pulse, its cards, the due-line meter, haptics and sound |
| [trackers.md](trackers.md) | The new tracker form; a tracker's view, notes, history and past dates |
| [catalog.md](catalog.md) | The Trackers page: groups, search, filters, selections and deleted trackers |
| [tags.md](tags.md) | Tag components and Settings › Tags |
| [insights.md](insights.md) | Drift, Completion Rhythm and History |
| [engine.md](engine.md) | The shared time engine, schedule types and usage counters |
| [reminders.md](reminders.md) | Reminders in the app and on the server, and Web Push |
| [updates.md](updates.md) | The release pipeline and update prompts |
| [../sync.md](../sync.md) | Collections, the outbox and the device's database |
| [../android.md](../android.md) | The Android app: its plugins, launch, updates and alarms |
| [../backups.md](../backups.md) | Server backups |
| [../branding.md](../branding.md) | Artwork, `BrandLockup`, accent colors and the app icon switcher |

Paths are shortened. Capitalized names such as `TrackerCard` are components, in a folder of that
name in `apps/web/src/components`, or in the folder of the feature they belong to. `lib/…`,
`ui/…` (in `components`), `_app.tsx` (in `routes`), `sw.ts` and `styles.css` are in `apps/web/src`,
unless the text says the server's. `auth.ts` and `/api/…` are the server's, whose routes are in
`apps/server/src/routes`. `engine/…` is in `packages/shared/src`.

A change to a feature updates its map in the same pull request, once it lands rather than while it
is planned. Say what the code cannot: which file to start in, and what depends on what. Leave out
what the spec or a decision already says, and put a rule for whoever edits the code in the matching
[rules file](../rules).
