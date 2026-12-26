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
- `patches/` carries fixes to the SQLite persistence (`sync.md` here), which an update of those
  packages must keep. Each fits one version. After a change to one, a running stack needs
  `./scripts/dev.sh up`, then `./scripts/dev.sh restart app`: Vite serves the old one until it starts
  again.
- Do not add a dependency on Throw's or Catch's repository, or make a shared package. The apps
  release independently, and share only the files in `foundation.json`.
