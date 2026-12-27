---
paths:
  - "packages/shared/src/**"
  - "apps/server/src/**"
  - "apps/web/src/lib/**"
---

# API contracts

- Request and response shapes come from `packages/shared`. Do not redeclare them in an app.
- Review old client → new server **and** new client → old server when changing requests,
  responses, synced shapes or write/replay behavior; shared TypeScript types only check one build.
  A request or an answer that older clients cannot use needs a higher protocol version
  (`packages/shared/src/protocol.ts`); `docs/sync.md`, "Change a collection", has the rest.
- Every route under `/api` except `/api/auth`, `/api/compatibility`, `/api/health` and the reads
  of `/api/updates` answers 426 without `X-Bounce-Protocol`, unknown routes included. Clients go
  through `compatibleFetch`, or `sendChange` for the outbox's changes (`sync.md` here), except version
  discovery (`bootstrap` in `lib/api.ts`). A backup's download is the one other exception: a plain
  link, it carries a signed ticket instead.
- Every answer under `/api` carries `X-Bounce-Protocol` (`markAnswer`), which tells the server's
  own from a proxy's. A refusal of a write also says why, in `error` (`server.md` here).
- Only the server's own 401 ends a session (`docs/sync.md`, "Whose answer it is"). `compatibleFetch` and
  `sendChange` see to that, and reject over a proxy's as `fetch` does without a connection. A request made
  any other way goes by `observeSignedOut`, not by the status.
- Clients sign in with Better Auth bearer tokens, not cookies. The server ignores the session cookie
  that Better Auth still sets (`hooks.before` in `auth.ts`): it can be another account's. An older
  server answers for it, so a request also leaves cookies out (`credentials: 'omit'`).
- Requests never carry a home id; do not add one to a schema. The server reads it from the
  signed-in user's membership (`server.md` here).
