# Bounce — wordmark and lockups

## Lettering authority

`bounce-wordmark-dark.svg` is the canonical six-path lettering master. `bounce-wordmark-light.svg` changes only ink. `bounce-wordmark-tokens.json` contains full-precision dimensions and layout. Every build displays the same title-case **Bounce** with no channel suffix and no tagline.

Use **Manrope ExtraBold 800**, matching Catch and Throw. Bundled font: `source/Manrope-wght.ttf` (v4.505, SIL Open Font License 1.1, `source/OFL-Manrope.txt`). Editable typography spec: 2000 UPM, native GPOS kerning enabled, additional tracking −18 font units (−0.009 em).

The outlined visible-ink viewBox is **4934.19506463 × 1024**. Frozen paths are the distribution authority; no runtime font is required. Dark ink is `#292B2D`; light ink is `#FFF9F0`.

## Horizontal construction (I = 1024)

| Measurement | Value |
|---|---|
| Tight canvas | `4171.12992068 × 1024` |
| Icon box | `(0, 0, 1024, 1024)` |
| Gap from tile edge to lettering ink | `256 = 0.25 I` |
| Lettering ink box | `(1280, 204, 2891.12992068, 600)` |
| Lettering scale | `0.5859375` |
| Optical centering | `8` units above geometric vertical ink centering |

## Stacked construction (I = 1024)

| Measurement | Value |
|---|---|
| Tight canvas | `1536 × 1534.76810288` |
| Icon box | `(256, 0, 1024, 1024)` |
| Gap from tile bottom to lettering ink | `192 = 0.1875 I` |
| Lettering ink box | `(0, 1216, 1536, 318.768102882)` |
| Lettering scale | `0.31129697547` |
| Shared horizontal center | `x = 768` |

## Usage & clear space

Reserve **192 units = 18.75% of displayed icon width** outside tight artwork bounds. Minimum tight display widths: `112 CSS px` horizontal, `96 CSS px` stacked, `18 CSS px` wordmark-only ink height. Below minima, use icon-only sources. No tagline is prescribed.
