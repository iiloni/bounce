---
paths:
  - "bounce-brand/**"
  - "apps/web/public/**"
  - "apps/web/android/app/src/*/res/**"
  - "apps/web/src/styles.css"
  - "apps/web/src/components/AppIconPicker/**"
  - "apps/web/src/components/BrandLockup/**"
  - "scripts/generate-brand-assets.mjs"
---

# Artwork and accent colors

**Read [docs/branding.md](../branding.md) before changing artwork or accent colors.**

- `bounce-brand/` is the owner's source package. Never edit it by hand: an approved revision goes
  through its own tools.
- Favicons, PWA icons, lockups and Android launcher and splash PNGs are generated. Change
  `bounce-brand/` and run `pnpm brand:generate` in the stack; `pnpm check` refuses hand edits and
  any brand source whose hash is not in its manifest.
- The neutrals are Catch's and Throw's; `--brand` is Bounce's cobalt, which a new accent must match
  in contrast.
