# Server backups

Admins make, download, upload, restore and schedule whole-server backups in Settings > Admin >
Backups. The first account is the server's admin. Every backup route checks the server role;
downloads use short-lived signed tickets checked against the current admin role.

The port follows Throw's, which follows Catch's: see [ADR 0009](decisions/0009-server-backups.md).
The entire database is covered: accounts, invites, homes and their members, tags,
trackers, completions and their tombstones, reminders, user settings, and push keys and
subscriptions. No list of tables needs updating for a new feature.

## Format and storage

`bounce-backup-<UTC date>_<time>-<kind>.zip` holds `database.dump` (Postgres custom format) and
`manifest.json` (format and version, the release that made it, the newest migration, users and
trackers counted, the database's size on disk, a fingerprint of `BETTER_AUTH_SECRET`, and the
SHA-256 and size of every file). ZIP64 and streaming avoid memory and 4 GiB limits. Checking an
archive refuses unexpected members, damaged checksums, and Throw's and Catch's archives. Any unzip
tool can read it, and `pg_restore` can read the dump without Bounce.

Sessions are left out, also when restoring a dump that has them: everyone signs in again after
a restore, except the admin who started it in the app, if the backup has their account.

Push keys and subscriptions are kept, as Catch keeps them: a restored server, also a new one,
still reaches the browsers that subscribed to notifications. The VAPID private key is therefore
in every backup.

Invite hashes and their use are restored as of backup time. An unexpired link used or revoked
since the backup may work again; revoke it after the restore if needed.

Backups are **not encrypted**. They hold password hashes, the push private key and everyone's
homes. Files are owner-only. Keep credentials and copies of backups securely off the server, and
test restores. The `.env`, TLS and proxy configuration and `schedule.json` are not in the dump.

| Kind | Trigger | Retention |
| --- | --- | --- |
| `manual` | App or host CLI | Until deleted |
| `scheduled` | Daily at a local time in an IANA zone; catches up after downtime, also past midnight | 7 by default; 1 to 365 |
| `update` | Before a new release or pending migrations | `BOUNCE_UPDATE_BACKUPS_KEPT`, default 10 |
| `pre-restore` | Just before live data is replaced, once the backup has proved good | 3 |
| `upload` | An imported archive, once checked | Until deleted |

Retention is per kind, so the daily schedule never removes a manual backup. The schedule lives
beside the backups and survives a restore. A failed scheduled backup is reported and tried again the
next day, not every minute. A backup or an upload is stopped when less than 64 MB would stay free:
the disk is often the database's too. Only one app process may manage a backups
directory, and host CLI operations must not overlap the app's own backups and restores.

Compose mounts the `backup_data` volume at `/data/backups`. To survive losing the database's
disk, set `BOUNCE_BACKUPS_MOUNT` to an existing directory on another disk, writable by the
container's `node` user (UID 1000). The settings page asks you to check that the disks are
separate: the app cannot see where a remote Postgres keeps its data. Without a mount, backups die
with the container and the page warns; the CLI refuses to make one unless told
`--allow-ephemeral`.

```dotenv
BOUNCE_BACKUPS_MOUNT=/mnt/backups/bounce
```

Copy finished archives elsewhere with rsync, restic or another tool you manage, leaving out
`.tmp/`. Scheduled backups and downloaded copies are the way to keep backups off the server.

## Reminders during a restore

The server stops ringing reminders before it replaces the database, once a pass under way has
finished, and starts again when the restore is done. Every reminder is then worked out again from
the present: one whose time passed between the backup and the restore does not ring, because
the live server may have rung it already. A restore loses a ring rather than repeating one. If
working them out fails, the restore still stands and says so: every reminder then stays quiet
until its tracker next changes or the server starts again, since the rings it brought back are
cleared on the way in. A start works out every reminder that waits for nothing, so it also mends a
restore that was cut off just after the data was in.

## Updating and recovery

Before startup migrations, the server makes an `update` backup when migrations are pending or the
release changed since it last ran. A server that cannot start and is restarted over and over makes
one, and every later update makes its own. If that backup fails, the server does not migrate or
start. `BOUNCE_UPDATE_BACKUPS=false` turns this off.

Two notes beside the backups keep track, and every start writes them, also with these backups turned
off: `.last-version` has the release, and `update.json` when it started. Releases up to
`v0.2.1-preview` know only `.last-version`, and leave it empty when the disk is full. An image without
a release notes `unreleased`. After going back to one of those releases, the next update makes a
new backup. If that update fails too, trying it again more than 15 minutes later makes another, since
nothing tells whether the old release has run in between.

`POSTGRES_MAJOR=17` in the Dockerfile follows the Postgres in Compose: changing Postgres needs
matching client tools. Going back to an older image does not undo its migrations.

Copy `scripts/backup.sh` next to the deployment's Compose file; it also works from a checkout. Set
`BOUNCE_COMPOSE_DIR` when the Compose file is elsewhere, and `BOUNCE_APP_SERVICE` when the app's
service is not called `app`.

```bash
./backup.sh create
./backup.sh list
./backup.sh inspect <backup-name>
./backup.sh export <backup-name> [destination.zip]
./backup.sh import <file.zip>
./backup.sh restore <backup-name-or-file.zip>   # asks first; -y for automation
./backup.sh prune --kind manual --keep 5
```

A restore in the app checks the archive, refuses one made by a newer Bounce or a live database
migrated by one. It loads and migrates the dump in a scratch database, refuses one without an admin
account, makes a `pre-restore` backup of the live one unless that has no accounts, then empties and
refills the live tables in one transaction. The tables keep their identity in Electric's
publication, and emptying them makes every device fetch its data again. A failure before that
transaction commits leaves the live data as it was. Meanwhile the API answers `503` with
`Retry-After`, except the health and compatibility checks, and devices' queued writes wait and apply
to the restored data afterwards. Everyone's data goes back to the backup.

A restore needs free space for a while, about eight times the size of the database: for copies of
the data, and for what Postgres logs and sets aside for Electric meanwhile. It does not start
without it, and 64 MB to spare: a Postgres whose disk is full stops. The message that refuses it
names all that has to be free. Notes with text that repeats itself, such as pasted logs, take far
less room in the database than written out, so a restore counts the backup's rows as text first and
asks for more where that is larger. The size of a backup from before manifests had it is worked out
from that text too, on the safe side. Measured with 60 to 150,000 rows of a kind, on disk beside the
9 MB of an empty database:

| Rows | Text, compared to the dump | On disk, compared to the text |
| --- | --- | --- |
| Completions | 7 times | 1.0 times |
| Trackers without notes | 9 | 1.0 |
| Tags on trackers | 20 | 1.3 |
| Long notes | 6 | 0.4 |
| Notes with pasted logs | 15 | 0.1 |
| Notes that repeat one phrase | 370 | 0.002 |

The space is measured where
the backups are, so with `BOUNCE_BACKUPS_MOUNT` or a remote Postgres, check the database's own disk yourself. If that
one has the room and the backups' disk does not, `backup.sh restore` takes `--skip-space-check`.

A server that is stopped, as by an update, waits up to 8 seconds for a backup or restore. After that, or
when it is killed, a backup leaves no archive, only files in `.tmp/`, and a scheduled one is not made
again before the next day. One that had not begun when the server was told to stop is made at the next start. A restore that
is cut off leaves the data as it was before, or all of the backup's. In the second case nobody stays
signed in, and the next start works out the reminders. So let a restore finish before you update.

If Postgres goes away during a backup or restore, that ends within about a minute with an error, and a
server that was restoring answers again. A backup or restore gives up after a minute on a table that another
session keeps locked. A restore
that was killed halfway changes nothing, but Postgres can take a minute to notice. Until then it keeps the
tables locked, and Bounce waits. The restore also leaves its scratch database, a full copy of the
data, and the role that loaded it. The server looks for both five times, a minute apart, after it
starts and after each restore of its own, and drops them once they are no longer in use. It never
looks while it makes or restores a backup, and a time that it cannot reach Postgres does not count.
The next restore looks too. The files it left in `.tmp/`, which hold the data too, are removed by a running server once
they are six hours old.

The database user needs `CREATEDB` and to own the tables. A superuser connection makes a
restricted temporary role to load the dump, which may have come from anyone who could upload it.
A user that is not a superuser but can make roles or reach the database host's files or programs
is refused.

**Restore only files you trust.** With a plain owner there is no sandbox role, so a backup file is
loaded with that owner's rights. One written to do harm could then change or destroy Bounce's live
database before anything is checked, and loading it in one transaction does not prevent that.

`backup.sh restore` stops only the app and runs the shipped CLI in a one-off container, so it
also works when the server cannot start. Keep a copy of the `.env`, and keep `BETTER_AUTH_SECRET`
when moving servers; each manifest records a fingerprint of the secret it was made under
(`secretMatches` in the API's list). To move, start the same or a newer image on the new server,
import and restore a backup, then sign in.

### Going back after a bad update

Prefer restoring a pre-update backup with the current image, letting its migrations run forward.
To return to an older image, give it an empty database first, because an older image cannot
restore into a newer schema: export the backups somewhere safe, stop the stack, and remove only
its Postgres and Electric volumes, keeping the backup volume. Check the real names with
`docker compose config --volumes` and `docker volume inspect`. Pin the older image, start it on
the empty database, and restore the pre-update archive. Deleting a volume cannot be undone: check
the exports and the targets first.

### Behind PgBouncer

Backups, also those before an update, work when `DATABASE_URL` goes through a pooler such as
PgBouncer. Use session pooling (`pool_mode = session`): in transaction mode, what a backup sets, such
as giving up on a lock after a minute, can stay on connections that the app gets next.

Restore with a `DATABASE_URL` that goes to Postgres itself. As a superuser, a restore makes a role and
a database of its own. A pooler with a fixed list of users or databases does not know them, and the
restore then stops before it changes anything. Postgres also cannot see through a pooler whether a
killed restore is gone, so how soon it lets go of the tables is up to the pooler.

## Development

`apps/server/src/backups` makes, checks, schedules and restores the archives, `/api/admin/backups`
has the routes, and the settings page is `ServerBackups` in `apps/web/src/components`. The image
ships the CLI as `dist/backups/cli.mjs`.

`./scripts/dev.sh backup <command>` runs the same CLI against the worktree's database, keeping
backups in the checkout's ignored `.backups/`. Development stacks make no update backups. The
Postgres tests (`./scripts/dev.sh test`) back up and restore real databases, and
`./scripts/dev.sh production-smoke` backs up and restores a production image with the host CLI.
