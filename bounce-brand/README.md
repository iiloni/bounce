# Bounce brand source package

Production sources for **Inverted Funnel — Two-Ring Vertical Takeoff**. Stable deep cobalt, preview indigo and development sky blue share one canonical icon geometry. No tagline is prescribed. This package does not modify Bounce, Throw, or Catch application code.

## Start here

1. Read `specs/bounce-brand-spec.md` and `specs/bounce-channel-spec.md`.
2. Inspect `validation/bounce-channel-comparison.png`, `bounce-adaptive-mask-proof.png`, and `bounce-wordmark-proof.png`.
3. Give the complete folder and `specs/bounce-codex-handoff.md` to the integration agent.

## Authority hierarchy

1. `shared/bounce-icon-geometry.svg` — exact icon paths, circle, rectangles, rotation and layer order. It is a renderable canonical master with stable paint for inspection.
2. `shared/bounce-brand-tokens.json` — shared colors, construction metadata, gradient vectors, detail tiers, clear space and platform transforms. Canonical SVG geometry wins if metadata disagrees; resolve the disagreement before generating assets.
3. `{stable,preview,dev}/bounce-*-tokens.json` — explicit channel paint values only. `extends` documents inheritance; JSON itself does not perform merging. The supplied generator resolves it.
4. Generated icon, adaptive, maskable, monochrome and wordmark-lockup SVGs — portable distribution sources derived mechanically.
5. `validation/` PNGs — QA proofs, not editable design masters or platform resources.

`wordmarks/bounce-wordmark-dark.svg` separately freezes the six lettering outlines (`Bounce`). `wordmarks/bounce-wordmark-tokens.json` defines lockup layout. The light wordmark changes ink only. Font/license/provenance are in `wordmarks/source/`; no runtime font is required.

## Regeneration

From any working directory:

```bash
python3 /path/to/bounce-brand/tools/derive-assets.py
python3 /path/to/bounce-brand/tools/derive-assets.py --check
```

The derivation tool requires Python 3 standard-library modules only. It writes the 57 derived SVGs and `shared/bounce-derived-manifest.json`. The 36 lockups cover three treatments, two orientations, two lettering inks and three icon detail tiers.

For full `librsvg`/`sharp` validation locally, install Node.js with `sharp`, and Python with Pillow/numpy:

```bash
node bounce-brand/tools/render-validation.cjs
python3 bounce-brand/tools/validate-and-proofs.py
```

`tools/outline-wordmark.py` can recreate the frozen lettering from the bundled font using `fontTools`. This is an optional design-source operation, not part of routine asset generation.

## Scope and omissions

- Channel colors apply only to release-identification artwork. All `applicationUiOverrides` objects are empty.
- Dev is an active development/testing treatment, not an official public release channel.
- Catch and Throw source files remain unchanged.
- Colored standalone artwork is intentionally omitted: pale rings and cream are unreliable on arbitrary light surfaces. Use the supplied transparent monochrome marks instead.
- No raster artwork is embedded in SVGs. No wordmark belongs in launcher icons, favicons or adaptive-icon layers.

`package-manifest.json` lists all other packaged files and their hashes.
