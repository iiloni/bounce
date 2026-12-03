# Codex handoff — integrate Bounce branding

Integrate the attached `bounce-brand/` sources into Bounce's web and Android projects. Stable is deep cobalt (`#3372CC → #1B4C96 → #102F66`), preview is indigo and dev is sky blue for local development/testing. Do not modify Catch or Throw.

First read `README.md`, `specs/bounce-brand-spec.md`, `specs/bounce-channel-spec.md` and `wordmarks/bounce-wordmark-spec.md`. Run `python3 bounce-brand/tools/derive-assets.py --check` before integration.

## Mechanical source-to-output mapping

| Output/context | Source |
|---|---|
| Large ordinary web/PWA icons (≥128 px) | `{channel}/bounce-icon-{channel}.svg` |
| Known 48–127 px displayed icon | `{channel}/bounce-icon-{channel}-small.svg` |
| 16/24/32 px favicon; 16/32 ICO frames | `{channel}/bounce-favicon-{channel}.svg` |
| 48 px favicon/ICO frame | `{channel}/bounce-icon-{channel}-small.svg` |
| Android adaptive foreground | `{channel}/bounce-adaptive-foreground-{channel}.svg` |
| Android adaptive background | `{channel}/bounce-adaptive-background-{channel}.svg` |
| Android themed/monochrome foreground | `shared/bounce-adaptive-monochrome.svg` |
| PWA `purpose: maskable` assets | `{channel}/bounce-maskable-{channel}.svg` |
| Transparent monochrome product symbol | `shared/bounce-mark-mono-{dark|light}.svg` |
| Branded horizontal or stacked lockup | `wordmarks/{channel}/bounce-lockup-{horizontal|stacked}-{channel}-{dark|light}[-small|-micro].svg` |
| Text-only brand placement | `wordmarks/bounce-wordmark-{dark|light}.svg` |

## Integration requirements

1. Keep launcher icons, adaptive layers, PWA icons, favicons and Android system splash-icon slots icon-only.
2. Convert the full 1024 adaptive layer to 108 dp without adding a second foreground inset; Android supplies the mask.
3. Keep icon/channel paints out of application theme colors, controls and UI typography. All `applicationUiOverrides` objects are empty.
4. No tagline is prescribed for Bounce; do not invent or insert one.
5. Select icon tiers by displayed CSS/dp width, not raster density.
