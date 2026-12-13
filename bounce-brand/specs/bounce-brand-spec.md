# Bounce — Inverted Funnel construction specification

## Final identity

The identity is an elevated warm-cream habit tile (`10°` clockwise) launching vertically above two perpendicular-axis perspective rings arranged in an inverted funnel—a wider grounded base ring below and a tighter rising ring above. The tile retains one filled color circle and one rounded gray pill line. There are no arrowheads, coils, third rings, landing ellipses, letters or badges.

## Canonical geometry

All numbers are SVG units on a **1024 × 1024** canvas. SVG y increases downward. Positive rotations are clockwise. Every channel uses the same measurements, paths, order and transforms.

| Element | Exact measurement | Canvas percentage |
|---|---|---|
| Background | x/y 0; width/height 1024; radius 228 | radius 22.265625% |
| Tile center | `(512, 326)` | `(50.0%, 31.835938%)` |
| Tile local rectangle | `(-182, -192, 364, 384)` | size `35.546875% × 37.5%` |
| Tile corner radius | 68 | 6.640625% |
| Tile transform | `translate(512 326) rotate(10)` | 10° clockwise |
| Habit circle | local `cx=-55, cy=-65, r=59` | diameter `11.523438%` |
| Gray line | local `(-120, 42, 248, 56)`; radius 28 | size `24.21875% × 5.46875%` |
| Upper ring (medium) | outer `(512, 644)` radii `(236, 54)`; inner `(512, 636)` radii `(164, 26)` | `y: 590–698` |
| Lower ring (large) | outer `(512, 812)` radii `(352, 82)`; inner `(512, 800)` radii `(264, 44)` | `y: 730–894` |
| External clear space | at least 96 outside the icon tile / standalone mark bounds | 9.375% of displayed tile width |

Tile-local internal geometry rotates together with the tile. The habit accent is a solid circle (`r=59`) rather than a square or checkbox, distinguishing Bounce inside the Catch (two lines) / Throw (square + line) / Bounce (circle + line) family.

### Ring paths — exact authority

Both rings are closed `fill-rule="evenodd"` elliptical-arc paths, not stroked outlines. Inner cutouts sit slightly higher (`Δy = -8` upper, `Δy = -12` lower) to create a natural thicker front rim in perspective. Draw lower ring, upper ring, tile surface, habit circle, then gray line.

## Shared surfaces, gradients and depth

All gradients are linear, `gradientUnits="userSpaceOnUse"`, explicitly sRGB-interpolated, with stop opacity 1.

| Paint role | Vector | Stops | Coordinate space |
|---|---|---|---|
| Channel background (stable, dev) | `(0, 0)` → `(1024, 1024)` | 0%, 55%, 100% | canvas; 45° down/right |
| Preview background | `(0, 512)` → `(1024, 512)` | 0%, 55%, 100% | canvas; left to right, as Catch's and Throw's preview; set by the preview tokens |
| Upper ring | `(512, 590)` → `(512, 698)` | 0%, 55%, 100% | canvas; back-to-front luminous rim |
| Lower ring | `(512, 730)` → `(512, 894)` | 0%, 55%, 100% | canvas; back-to-front luminous rim |
| Habit circle | `(-114, -124)` → `(4, -6)` | 0%, 55%, 100% | tile-local; rotates with tile |
| Tile surface | `(-182, -192)` → `(182, 192)` | creamHighlight at 0%, cream at 100% | tile-local; rotates with tile |

Primary depth is a **tile-attached drop shadow** on the surface rectangle: `dx=0, dy=14`, Gaussian standard deviation `12`, opacity `0.18` (stable/preview) or `0.14` (dev), sRGB filter interpolation, filter bounds `(-242, -252, 484, 504)`.

## Detail tiers and size behavior

| Displayed icon size | Source | Changes from primary |
|---|---|---|
| 128 px and above | `bounce-icon-{channel}.svg` | Full gradients and tile-attached shadow |
| 48 px to below 128 px | `bounce-icon-{channel}-small.svg` | Omit shadow; flat cream tile; retain ring/circle gradients |
| 16 px to below 48 px | `bounce-favicon-{channel}.svg` | Flatten ring and circle paints; line becomes `(-120, 38, 248, 64)` with `rx=32` and `#AEB3B0` |

## Monochrome, Android adaptive and PWA maskable geometry

- **Monochrome (`shared/bounce-mark-mono-{dark|light}.svg`):** Transparent background, solid rings and solid tile with transparent circle/line knockouts. Because the card floats cleanly above the upper ring, no extra clearance mask is required.
- **Android adaptive (`108dp` layer / `66dp` safe circle, `r = 312.889`):** Maps canonical point `p` to `q = (512, 512) + 0.64 × (p - (512, 510))`, or `matrix(0.64 0 0 0.64 184.32 185.6)`. Maximum foreground radius is `~300.4`, safely inside `312.889`.
- **PWA maskable (`r = 409.6` safe circle):** Maps canonical point `p` to `q = (512, 512) + 0.84 × (p - (512, 510))`, or `matrix(0.84 0 0 0.84 81.92 83.6)` over a full-bleed channel background. Maximum foreground radius is `~394.3`, safely inside `409.6`.
