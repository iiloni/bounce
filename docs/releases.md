# Releases

Bounce publishes `ghcr.io/iiloni/bounce` for linux/amd64 and linux/arm64, and signed Android
APKs with SHA-256 files on [GitHub Releases](https://github.com/iiloni/bounce/releases). The
image holds the web build, the server and its migrations. Publishing never deploys to anyone's
server: an operator pulls the image (`BOUNCE_IMAGE` in `.env`, [DEVELOPMENT.md](../DEVELOPMENT.md)).
The pipeline is Throw's ([ADR 0010](decisions/0010-release-channels-and-updates.md)).

**Publishing is off.** Every workflow below stops before it builds, tags or publishes anything
until the owner configures the [one-time setup](#one-time-setup) and sets `RELEASES_ENABLED`.

## Channels and versions

| Channel | Git tag | Image tags | Android package |
| --- | --- | --- | --- |
| Stable | `v0.1.0` | `0.1.0`, `stable`, `latest` | `org.iloni.bounce` |
| Preview | `v0.1.0-preview` | `0.1.0-preview`, `preview` | `org.iloni.bounce.preview` |
| Dev | none | none | `org.iloni.bounce.dev` |

These are Catch's and Throw's rules: explicit SemVer core versions, a single unnumbered
`-preview` suffix, no leading zeroes or build metadata. Preview advances independently of
stable. Backports never move a channel alias backwards. A preview is promoted by tagging its
exact commit without the suffix, then rebuilding the stable image and APK. Never move or reuse
a published tag. The build-only `BOUNCE_CHANNEL` defaults to dev; released artwork follows
[branding](branding.md), including the app icon switcher on dev and preview builds.

### Android version codes

Android's version name is the tag without `v`. Its version code is **1,100,000,000 plus this
repository's Release workflow run number**, restricted to run numbers 1–99,999,999, so Bounce's
codes are **1,100,000,001 to 1,199,999,999** (`ANDROID_VERSION_CODE_BASE` in
`scripts/release.ts`; `build.gradle` refuses a release build outside it).

| App | Version codes |
| --- | --- |
| Catch | its Release run number, unoffset |
| Throw | 1,000,000,000 plus its Release run number (1,000,000,001–1,099,999,999) |
| Bounce | 1,100,000,000 plus its Release run number (1,100,000,001–1,199,999,999) |

The three never share an application ID either, so the ranges only keep the apps' codes
recognisably apart. All stay under Android's limit of 2,100,000,000. Preserve `release.yml` and
its workflow identity: a reset run counter needs a higher base. Reruns keep the original code.
Finish or retry a release before starting the next one. As in Catch and Throw, a later backport
run can give an older version a higher code than an already published newer APK. A device that
installs that backport needs a later forward release to upgrade; never overwrite published APKs
to work around the sequence.

## One-time setup

Bounce is public. No signing secret, release variable or repository setting was configured when
this was added, and adding the workflows changed none. Each step below is the owner's; an agent
needs the owner's specific approval for each, and collects nothing through chat.

1. Create and securely back up a persistent signing key outside every checkout, using JDK 21:

   ```bash
   umask 077
   mkdir -p ~/.local/share/bounce-signing
   keytool -genkeypair -storetype PKCS12 \
     -keystore ~/.local/share/bounce-signing/release.keystore \
     -alias bounce -keyalg RSA -keysize 3072 -validity 10000
   ```

   Answer keytool's password and certificate prompts. With PKCS12, use the store password as
   the key password. Losing this key prevents updating existing installs. Use a key of Bounce's
   own, not Catch's or Throw's.
2. Configure four **repository Actions secrets**:

   | Secret | Value |
   | --- | --- |
   | `ANDROID_KEYSTORE_BASE64` | Base64 of the keystore file |
   | `ANDROID_KEYSTORE_PASSWORD` | Store password |
   | `ANDROID_KEY_ALIAS` | `bounce` for the example above |
   | `ANDROID_KEY_PASSWORD` | Key password (the store password for PKCS12) |

   Enter them privately through GitHub's settings, or from a terminal:

   ```bash
   base64 -w 0 ~/.local/share/bounce-signing/release.keystore | gh secret set ANDROID_KEYSTORE_BASE64 -R iiloni/bounce
   gh secret set ANDROID_KEYSTORE_PASSWORD -R iiloni/bounce
   gh secret set ANDROID_KEY_ALIAS -R iiloni/bounce
   gh secret set ANDROID_KEY_PASSWORD -R iiloni/bounce
   ```

   The last three prompt without printing the values. The workflows decode the key into a
   temporary owner-only file, disable Gradle's configuration cache, and remove the file even
   after a failure.
3. To enable publishing, set the **repository Actions variable** `RELEASES_ENABLED=true`. Unset
   or any other value, `TRUE` included, stops Release before it builds, and makes Tag release and Promote release
   fail before they tag. No personal access token is needed: scoped `GITHUB_TOKEN` permissions
   publish images, tags and releases and dispatch CI.
4. After the first publication, change the **`bounce` GHCR package** to Public. The
   repository's visibility does not carry over; until then operators need registry credentials
   ([GitHub's guide](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry)).
   Releases must stay public too: the Android updater downloads them anonymously.
5. Recommended: a tag ruleset that protects `v*` tags from being moved or deleted, while letting
   the release workflows create them. Release checks that its tag still names the commit it built
   before each step that publishes, but only the ruleset covers the moments in between, and the
   exact image version, which is pushed as it is built.

Nothing else is required. Opening or merging the change that added this does not release, push
a tag, create a secret or change a setting.

## Workflow and recovery

`tag-release.yml` takes `channel` and `version_type` (patch, minor, major). A read-only job runs
the default branch's helper at an immutable commit against a separate checkout of the selected
target. A separate privileged job creates the annotated tag through GitHub's API without running
checked-out code, then dispatches Release, since tags created with `GITHUB_TOKEN` trigger no
workflow. `promote-release.yml` resolves an explicit preview tag (annotated ones too), creates the
stable tag at its commit and dispatches Release. Both share the `bounce-tag-release` queue;
neither overwrites a tag.

`release.yml` takes a pushed `v*` tag, or a dispatch on an existing release tag. It rejects branch
refs, and validates the version and signing inputs. Stable and preview use the same CI gate. A full
pass of **check, android build, e2e (desktop), e2e (android)** on the exact tagged commit qualifies
at once. Otherwise Release waits for active CI and checks the
[approved PR](ci.md#what-gets-merged) that introduced the commit on `main`: it compares the tagged
tree and parent, and accepts the PR only if it passed the full suite. A green push with skipped jobs
proves nothing by itself, and neither does a PR that went
[without the Android build](ci.md#native-android-build).

While the last [full run on `main`](ci.md#full-runs-on-main) is red, nothing older than its commit
can be released, and that includes promoting a preview. The commit itself or a later one can, once
it passes a full run of its own.

If Release cannot verify either pass, it requests full CI on the tag once and waits up to 2 hours.
Without a full pass on the commit, failed or cancelled CI there blocks the release until someone
reruns it.

The signed APK and the multi-platform image build in parallel. Only after both succeed, and
only while the tag still points at the commit they were built from, does publication upload the
APK and its checksum to a draft, advance eligible channel aliases, and
publish the GitHub Release. Preview is a prerelease and never GitHub's latest release. The exact
image may remain after an APK failure; aliases do not advance then. An interrupted unpublished
release resumes from its draft. A published release cannot be overwritten: choose a new version.
Retry the existing Release run to keep its version code; rerunning Tag release makes another
version. To recover a promotion, dispatch Release on the stable tag it already created.

If GitHub refuses to create the stable tag (403 `Resource not accessible by integration`), the
likely cause is that a file in `.github/workflows` differs between the preview's commit and `main`,
for example because a CI change was merged after the preview. GitHub does not state the reason, but
the built-in `GITHUB_TOKEN` cannot be given the `workflows` permission that the API lists for this
request. No tag is created, no release starts, and rerunning does not help while the files still
differ. Create and push the tag with your own Git credentials; the failed run's summary has these
commands filled in with the version and the preview's full commit SHA:

```bash
git fetch origin --tags
git tag -a -m "Bounce 0.1.0" v0.1.0 <full preview commit SHA>
git push origin v0.1.0
```

Pushing the tag starts Release, so do not dispatch it as well. **Tag release** can meet the same
refusal when its commit is not the tip of `main`: on another branch, or when `main` advanced while
the run was queued. Its summary gives the same commands for that commit.

Examples, **only after authorization and setup**:

```bash
gh workflow run tag-release.yml -R iiloni/bounce --ref main -f channel=preview -f version_type=minor
gh workflow run promote-release.yml -R iiloni/bounce --ref main -f preview_tag=v0.1.0-preview
# Recovery after a tag exists:
gh workflow run release.yml -R iiloni/bounce --ref v0.1.0-preview
```

Local helpers use Node 24 and installed dependencies, never fetch or push, and bump from the
highest reachable stable or preview core version (0.0.0 with no tags):

```bash
git fetch origin --tags
./scripts/release.sh preview minor --dry-run
./scripts/release.sh stable promote v0.1.0-preview --dry-run
./scripts/release.sh changelog                 # unreleased changes
./scripts/release.sh changelog v0.1.0-preview  # one release
```

Without `--dry-run` the helper creates a local annotated tag; pushing it is a separate,
publishing step. Changelogs come from Conventional Commits and tags, include breaking changes and
the protocol upgrade order, and link to GitHub comparisons. There is no committed changelog.
Release notes record the image digest, source commit and Android version code. Actions APK
artifacts expire after seven days; published Release assets persist.

A local signed build needs `BOUNCE_VERSION`, `BOUNCE_VERSION_CODE` (in Bounce's range),
`ANDROID_KEYSTORE_PATH`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and
`ANDROID_KEY_PASSWORD`. Sync the matching `BOUNCE_CHANNEL` before `assembleStableRelease` or
`assemblePreviewRelease`. A missing input fails the build; dev has no release build. Debug builds
need none of them. A debug stable or preview APK cannot replace a release signed with another
key: sync pending work before uninstalling it.

## Client updates

Settings › Update shows the server's channel and version, the installed Android app's, the
channel's recent releases (the server reads them from GitHub and keeps them for five minutes),
and a manual check. Launch, focus, resume, reconnecting and a five-minute timer refresh it, and
the ways into Settings carry a dot while an update waits.

**Android** targets the server's **exact**, newer published version within the installed channel.
`AppUpdatesPlugin` builds the address from the version alone, downloads only from
`github.com/iiloni/bounce/releases/download/` and the GitHub hosts it redirects to, over HTTPS,
and verifies the SHA-256 file, package name, version name, increasing version code and signing
certificate before opening Android's installer through a FileProvider that shares only the
update cache. Installation, and the permission to install unknown apps, still need the owner's
confirmation. Dev builds get no updates; a different channel installs as a separate app beside
this one. An in-place update keeps SQLite, the outbox, accounts and the server address. Android
backup stays off: a server backup covers synced rows, not unsent writes, so sync before
uninstalling or replacing a device. Downgrades and differently signed APKs cannot replace the
app through the updater.

**Web and PWA** builds publish an uncached `build.json` with a UUID embedded in the client. A
changed build offers **Reload to update** or **Later** in a dialog, and Settings › Update keeps
the reload after dismissal. Old or malformed metadata and network failures invent no update. Reload waits
for pending writes to reach the outbox, activates a waiting worker, then reloads only that tab.
Open editors hold it off through `lib/useUpdateReloadBlocked.ts`.

Release versions are separate from the API protocol. A 426 pauses sync and keeps local rows and
the outbox. A client the server has outgrown is told so first in a dialog, **Update required to
sync**, which a newly required update shows even after its build was put off as optional. Once
**Keep working offline** puts that off, the header's sync label says **Update the app to sync**,
and Settings › Update explains it beside the browser's reload or the Android app's install. A
server that is too old is said the same way, **Update the server to sync**, and asks for a server
upgrade. `/api/updates` and `/api/updates/releases` need a session but skip the protocol
gate, so that recovery works; neither changes the protocol or a synced collection.
