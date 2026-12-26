# 0009: Server backups and restore

Status: accepted (2026-12-03)

## Context

A self-hosted server needs a way back from a bad update, a mistake or a lost disk. Catch (its
ADR 0012) and Throw (its ADR 0011) have the same answer: whole-server backups that an admin makes,
downloads, uploads, schedules and restores. Bounce ports Throw's, which has no attachments, and
takes Catch's handling of push keys, which Throw does not have.

## Decisions

**Throw's design, as it is.** A backup is a streaming ZIP64 archive of `database.dump` (`pg_dump`'s
custom format) and `manifest.json` (format `bounce-backup`, version 1, the release, the newest
migration, the users and trackers counted, the database's size, a fingerprint of
`BETTER_AUTH_SECRET`, and the size and SHA-256 of each file). Its kinds are `manual`, `scheduled`,
`update`, `pre-restore` and `upload`, each pruned on its own. The schedule is `schedule.json` beside
the backups, so a restore does not bring back the schedule of the day it was made. Startup backs up
before pending migrations or a new release touch the database, and does not start if that fails,
unless `BOUNCE_UPDATE_BACKUPS=false`. The image ships the Postgres 17 client tools and the CLI
(`dist/backups/cli.mjs`), which `scripts/backup.sh` runs on a deployment's host. An archive of Throw
or Catch is refused.

**The whole database, but sessions.** Nothing in the backup code lists Bounce's tables, so a new
table is backed up without a change here. Only `session` is left out, also from what a restore
loads from an archive that has it: a backup is a file that gets copied around, and a session is a
way in. Everyone signs in again after a restore, except the admin who started it from the app,
whose session is put back when the backup has their account.

**Push keys and subscriptions are backed up, as in Catch.** The VAPID key pair (`push_keys`) is
the server's identity to push services, and each browser's subscription was made under it.
Restoring both keeps notifications reaching the browsers that asked for them, also on a new
server. The private key is in every backup, which is one more reason backups are as secret as the
database. A restore drops the key the server holds in memory, and `/api/push/key` is never
cached, so browsers see a restored key at once.

**Reminders pause during a restore, and are worked out again after it.** The server stops ringing
(`pauseReminders`, which waits for a pass under way) before it touches the database, and goes on
once the restore is done. A restored reminder's `fire_at` is as of the backup, and what it waited
for may have rung since, so the restore works out every reminder again from the present, without
keeping a ring that has already passed: a restore loses a ring rather than repeating one, as the
scheduler does after a crash ([0007](0007-reminders.md)). The rings are cleared before the rows
replace the live ones, so if working them out fails, reminders stay quiet until their trackers
next change rather than ring again; the restore stands and warns. The host CLI does the same,
with the server stopped.

**The server refuses requests while it restores.** Every `/api` route but the health and
compatibility checks answers `503` with `Retry-After`, so nothing writes to tables being replaced;
the outbox retries. The live tables are emptied and refilled in one transaction rather than dropped,
so Electric keeps following them and the truncate makes every device fetch its shapes again.

**Admin-only, as Settings > Admin > Backups.** The routes are under `/api/admin/backups`, behind
the admin guard and the protocol gate. A download is a plain link, which cannot carry the bearer
token or the protocol header, so it holds a ticket, signed with `BETTER_AUTH_SECRET`, that names
one file and expires a minute after it is issued; the server checks again that its user is an
admin. That one route is mounted before the gate, and the request log replaces its ticket with
`redacted`.

**A lost restore lets go by itself.** A restore locks every table while it replaces the rows. When
its container is killed or its network is cut, Postgres hears nothing, and would keep those locks
for up to two hours. The connections of a restore therefore ask Postgres to give up on a silent
client within a minute, and give up themselves on a table that stays locked for one. Both are set in
a statement after connecting, because PgBouncer refuses them as startup settings, and set again
before a connection that was idle is used, because one that was cut off starts anew without them.
All connections to a restore's scratch database carry its name, which is how a server that clears up
after a killed restore knows one that is still under way.

The other way round, a connection that lost Postgres while it waited for an answer may never say that
it ended, and a proxy may take new ones with no Postgres behind it. Ending one takes five seconds at
most, and a new one has 30 seconds to answer, or the restore would never be over and the server would
answer 503 until it was started again.

**Two notes on updates.** `update.json` says when this version last started and which backup its
update has. The release itself (`unreleased` for an image without one) stays in `.last-version`, where
the first releases keep it: going back
to one of those and forward again is then seen as the updates they are.

## Consequences

- Backups are not encrypted. They hold password hashes, invite hashes, the push private key and
  everyone's homes. Files are owner-only; keep copies off the server, as securely as the server.
- Backups default to a volume on the database's disk. That covers bad updates and mistakes;
  surviving the disk needs `BOUNCE_BACKUPS_MOUNT` on another one, or downloaded copies.
- A restore needs free space for copies of the data, for what Postgres logs and sets aside for
  Electric meanwhile and for the safety backup, about eight times the database's size in all, or more
  when its text repeats itself, and refuses to start without it. The space it names includes the 64 MB that must stay free. It makes
  the server unavailable meanwhile. Writes a device queued before it are sent after it and apply to
  the restored data.
- A backup without an admin account is refused, since nobody could manage the server or undo the
  restore from the app. A server without accounts is replaced without a copy of it.
- An invite link used or revoked since the backup may work again after a restore.
- A reminder due between the backup and the restore does not ring for it.
