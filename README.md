<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="apps/web/public/wordmarks/bounce-lockup-stacked-stable-light.svg" />
    <img src="apps/web/public/wordmarks/bounce-lockup-stacked-stable-dark.svg" alt="Bounce" width="160" />
  </picture>
</h1>

Bounce is a tracker you host yourself for recurring chores and maintenance: the things that
never stay done, from bed sheets every two weeks to a water filter every six months. It
remembers when each was last done and shows what needs attention again, and it keeps working on
your phone or laptop when you are offline. It is a companion to
[Catch](https://github.com/iiloni/catch) (notes) and [Throw](https://github.com/iiloni/throw)
(projects).

It runs in any modern browser, installs as an app from the browser (PWA), and has a native
Android app.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/readme/desktop-pulse-dark.png" />
    <img src="docs/screenshots/readme/desktop-pulse-light.png" alt="Pulse on a desktop, with a tracker open beside it" width="820" />
  </picture>
</p>

<p align="center">
  <img src="docs/screenshots/readme/phone-pulse-light.png" alt="Pulse on a phone, with Home Freshness and what needs a Bounce" width="30%" />
  &nbsp;
  <img src="docs/screenshots/readme/phone-tracker-light.png" alt="A tracker open on a phone, with its details and notes" width="30%" />
  &nbsp;
  <img src="docs/screenshots/readme/phone-trackers-dark.png" alt="The trackers on a phone in dark mode, grouped by tag" width="30%" />
</p>

## What it does

- **Pulse, a radar for the home.** What needs a Bounce, what is coming up and what is fresh,
  with Home Freshness % on top. Each card has a due-line meter that shows how far along it is
  and how late, and one tap on Bounce marks it done, with Undo. A long press logs a past date.
- **Schedules that fit the chore.** Every so many days, weeks or months after it was last
  done; on fixed calendar dates, such as rent on the 1st, with windows for early and late; after
  so many uses, with a +1 for each, such as a razor blade every 5 shaves; or no schedule at all,
  only a log of when it was done.
- **Trackers and tags.** Every tracker in one catalog, grouped by tag, schedule type or
  priority, with search and filters for tags, energy and duration. Nested tags, and a tracker's
  color comes from its primary tag. Select several to change their tags or timing at once.
  Deleted trackers can be restored.
- **Trackers you can read.** Each tracker opens beside the page (or full screen on a phone)
  with its details, rich-text notes and a calendar and log of every time it was done.
- **Insights.** Drift ranks trackers by how late they usually are, Completion Rhythm shows
  the days and hours chores get done, and History lists every entry across trackers.
- **Reminders.** Before each due date or just once, as notifications in the browser and as
  exact alarms in the Android app, whose Bounce and Snooze work offline.
- **Works offline.** Everything is kept on the device. Changes made without a connection are
  sent when it comes back. Several accounts can be signed in on one device.
- **Backups built in.** Admins back up and restore the whole server from Settings, by hand
  or on a daily schedule.

Bounce stays calm about what is late: no streaks, points, badges or scolding, and no nudges to
change your schedules. See the [spec](docs/spec.md) for what is planned and what is out of
scope.

## Get Bounce

Bounce has no hosted service: you need a Bounce server, either your own or one somebody runs
for you.

- **In a browser:** open your server's address and sign in. Your browser can install it as
  an app from there.
- **On Android:** download the APK of the newest version from the
  [releases page](https://github.com/iiloni/bounce/releases), install it and enter your
  server's address on first launch. Later versions are offered in Settings > Update.

Bounce has only *preview* versions so far. They install as a separate Bounce Preview app, and a
stable version will follow. Every version is listed with its changes on the
[releases page](https://github.com/iiloni/bounce/releases).

## Run your own server

Bounce runs with Docker Compose on any machine that can stay on, such as a home server or a
small VPS, and it can run beside Catch and Throw on one host. It needs a web address with
HTTPS, from a reverse proxy in front of it. If yours keeps idle connections to Bounce for 3 minutes
or longer, which Caddy, Traefik and nginx don't by default, set a lower limit there, or a request now
and then gets a 502.

Copy `.env.example` to `.env` beside `docker-compose.yml` and fill it in. Until a stable version
is out, set `BOUNCE_IMAGE=ghcr.io/iiloni/bounce:preview` there. Then start it with
`docker compose up -d`. [Server backups](docs/backups.md) covers backing up and restoring.

An update or restart lets the server finish: changes being sent get up to 2 seconds, and a backup, a
restore or a notification up to 8. Open apps carry on by themselves when it is back. Docker kills a
container after 10 seconds, so in a Compose file of your own leave `stop_grace_period` out or above
that, and start the server with `exec` if you set a `command`.

### Who can make an account

The first account made on a server is its admin's, so make it before anyone else can reach the
address. After that, `REGISTRATION` in `.env` decides:

- `closed`, the default: an account needs an invite link, which admins make under Settings,
  Users. A link is good for one account and seven days.
- `open`: anyone who reaches the server can make an account.

A closed server still honors the invites already handed out. Once they are revoked, used or
expired, nobody can join until an admin makes another. Deleting an admin revokes the invites
that admin made. An invite that is used, expired or revoked is refused on an open server too.

## Work on Bounce

Bounce is a TypeScript project: a React web app, a Node server and an Android app built from
the same code. The whole development environment starts with one command in Docker, and each
Git worktree gets its own stack.

```bash
./scripts/dev.sh up    # this checkout's stack; prints its URL
./scripts/dev.sh check # lint, typecheck, unit tests, build
```

**[Development guide](DEVELOPMENT.md)** covers setup, tests and how changes get merged.
[AGENTS.md](AGENTS.md) has the conventions, and [the code maps](docs/code/README.md) say where each
feature lives.

> [!NOTE]
> Bounce is not accepting external contributions at the moment. You are welcome to read the
> code, run it and fork it under the license below.

## AI development notice

Bounce is developed primarily with AI coding tools. The maintainer designs the product, its
frontend and its backend, and directs agents through implementation. Code quality is
validated through manual and automated testing and supplemental AI review. As with all
self-hosted projects, you are encouraged to keep regular backups of your Bounce server.

## More documentation

| For | Read |
| --- | --- |
| Server admins | [Server backups](docs/backups.md), [Releases and channels](docs/releases.md) |
| Contributors | [Development](DEVELOPMENT.md), [Conventions](AGENTS.md), [Code maps](docs/code/README.md), [Product spec](docs/spec.md), [Data model](docs/data-model.md), [Design decisions](docs/decisions), [Sync](docs/sync.md), [Android app](docs/android.md), [Branding](docs/branding.md), [Worktrees](WORKTREES.md), [Pull requests and CI](docs/ci.md) |

## License

[MIT](LICENSE)
