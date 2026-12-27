# 0010: Release channels and app updates

Status: accepted (2026-12-03)

## Context

Bounce had three build channels (`BOUNCE_CHANNEL`, three Android application IDs) but nothing
that tagged, built, signed or published a release, and no way for a client to learn that the
server had moved on. Throw has all of it (its ADR 0010, after Catch's ADR 0009), with the same
stack and the same channel rules.

## Decision

Bounce ports Throw's pipeline and updaters, keeping their file paths so a fix carries between the
apps as a small patch ([releases.md](../releases.md)):

- Explicit stable and preview tags; dev builds are never published. GHCR multi-platform images
  hold the web build; signed APKs and their SHA-256 files go on GitHub Releases. Release waits
  for full CI at the tagged commit or, since [0011](0011-shared-files.md), verified CI on the approved
  PR for the same files. Tagging and preview promotion are manual workflows that
  never run checked-out code with write permissions.
- Changed on 2026-12-27: `main` runs the [full suite every 4 hours](../ci.md#full-runs-on-main), not
  after each merge. A PR that ran only part of it no longer qualifies for a release, because the
  commit before it may only have been checked. While the last full run on `main` is red, only that
  commit or a later one can be released.
- **Publishing is off until the owner turns it on**: every workflow refuses to build, tag or
  publish unless the repository variable `RELEASES_ENABLED` is `true`, which needs the signing
  secrets first. No secret, key or setting is part of the code.
- Bounce has its own signing key, artifact names, package IDs and workflow queues
  (`bounce-release`, `bounce-tag-release`). Android version codes are **1,100,000,000 plus the
  Release run number** (1,100,000,001–1,199,999,999), clear of Catch's unoffset run numbers and
  Throw's 1,000,000,000 range.
- Version discovery (`/api/updates`, `/api/updates/releases`) is authenticated but outside the
  protocol gate, so a client the server has outgrown can still find its update. It changes no
  protocol or synced collection.
- Web prompts compare uncached build IDs and reload only after writes are durable. The Android
  app installs only the server's exact, newer version in its own channel, and only after checking
  the checksum, package, version, increasing code and signing certificate.
- The update prompts are Throw's centred dialogs, in a browser and in the Android app alike: an
  optional update says **App update available**, and one the server requires says **Update
  required to sync**, with **Keep working offline** to put it off. Then, as in Throw, the
  header's sync label says **Update the app to sync** and Settings › Update says why, with the
  reload or the install. There is no banner on the page.

Differences from Throw:

- `AppUpdatesPlugin` follows redirects itself and refuses any hop that leaves HTTPS,
  `github.com/iiloni/bounce/releases/download/` or GitHub's release asset hosts, where Throw
  trusts Java's automatic redirects. The checksum and certificate checks are Throw's.
- There is no combined deployment example, update helper or backup-before-migrate step here:
  Bounce documents building and running its own image (DEVELOPMENT.md), and server backups are
  their own decision.

## Consequences

- The owner must create and back up a signing key, enter four secrets, set `RELEASES_ENABLED`,
  and make the GHCR package public after the first publication. Losing the key strands installed
  apps on their version.
- A later backport can carry a higher version code than a newer release, as in Catch and Throw;
  a forward release fixes that, and published APKs are never replaced.
- GitHub's release asset hosts are part of the updater's allowlist. If GitHub moves downloads to
  another host, updates fail closed until the allowlist follows.
