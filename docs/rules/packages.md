---
paths:
  - "**/package.json"
  - "pnpm-lock.yaml"
  - "pnpm-workspace.yaml"
  - ".pnpmfile.mjs"
  - "patches/**"
  - "docker-compose.dev.yml"
---

# Packages and dependencies

- A new workspace package needs its own `node_modules` volume in `docker-compose.dev.yml`,
  or the container will install dependencies into the bind-mounted checkout.
- `pnpm-lock.yaml` was cut down from Throw's, so versions match it. Dependency names that contain
  "catch" are real; do not rename them.
- `.pnpmfile.mjs` drops Better Auth's optional peers on build tools. Without it their native
  binaries end up in the production image, whose build refuses them.
- `patches/` carries a fix to the SQLite persistence, which an update of that package must keep
  (`sync.md` here).
- Do not add a dependency on Throw's or Catch's repository, or make a shared package. The apps
  release independently, and share only the files in `foundation.json`.
