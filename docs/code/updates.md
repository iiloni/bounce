# Releases and updates: where the code is

A map of the release pipeline and how clients learn of an update. [The index](README.md) says how
paths are shortened.

How to run a release and how each client updates: [releases.md](../releases.md). Decision: ADR
0010.

## In the app

The web app is a PWA that opens offline (`sw.ts`) and offers updates.

`lib/updates.ts` checks the server, the installed app and the web build (`lib/webUpdates.ts`);
Settings › Update shows them, `UpdateDot` marks the ways into Settings, `WebUpdatePrompt` and
`AppUpdatePrompt` (Throw's dialogs, on `ui/dialog.tsx`) offer an optional update or say a required
one is needed to sync; once that is put off, the header's `SyncIndicator` and Settings › Update go
on saying so. An ended session is the indicator's too, with Sign in again, and so is a change that
something in front of the server refuses, with Discard change… (`docs/sync.md`, "Blocked changes"). There is no banner
on the page.

## The pipeline

Releases are Throw's pipeline (ADR 0010, `docs/releases.md`), with publishing off until the owner
sets `RELEASES_ENABLED`: `tag-release.yml`, `promote-release.yml` and `release.yml` tag, build the
GHCR image and the signed APKs, and publish them, from
`scripts/{release,tag-release,changelog}.ts`. Android version codes are 1,100,000,000 plus the
Release run number. The server reports its release at `/api/updates`, outside the protocol gate,
and its channel's releases at `/api/updates/releases`.
