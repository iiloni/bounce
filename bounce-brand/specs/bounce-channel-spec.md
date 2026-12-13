# Bounce — channel paint specification

## Architecture

Shared Inverted Funnel geometry + shared neutral surface/detail colors + one channel paint file = a complete icon. Stable (Deep Cobalt) is Bounce's product identity; preview (Indigo) and dev (Sky Blue) identify builds. Dev is not an official public release channel. No channel token changes the application UI. Preview also overrides the background gradient's vector, running left to right; every other vector is shared.

## Shared colors

| Semantic name | HEX | RGB | Alpha | Usage |
|---|---|---|---:|---|
| cream | `#FFF9F0` | 255, 249, 240 | 1 | shared warm tile surface and light wordmark |
| creamHighlight | `#FFFCF7` | 255, 252, 247 | 1 | tile gradient start; subtle surface lighting |
| charcoal | `#292B2D` | 41, 43, 45 | 1 | dark wordmark and monochrome mark |
| tileLine | `#C3C4C2` | 195, 196, 194 | 1 | one rounded habit-detail line |
| microLine | `#AEB3B0` | 174, 179, 176 | 1 | micro-only detail line contrast adjustment |

## Channel palettes

### Stable (Deep Cobalt — Option B, matched to Throw PR #58 perceptual spread ΔL = 0.240)

| Semantic name | HEX | RGB | Alpha | Usage |
|---|---|---|---:|---|
| backgroundStart | `#3372CC` | 51, 114, 204 | 1 | stable background gradient stop at 0% |
| backgroundMid | `#1B4C96` | 27, 76, 150 | 1 | stable background gradient stop at 55% |
| backgroundEnd | `#102F66` | 16, 47, 102 | 1 | stable background gradient stop at 100% |
| ringUpperStart | `#4583DE` | 69, 131, 222 | 1 | upper ring back rim (0%) |
| ringUpperMid | `#95C9FC` | 149, 201, 252 | 1 | upper ring midpoint (55%) |
| ringUpperEnd | `#E0F2FF` | 224, 242, 255 | 1 | upper ring luminous front rim (100%) |
| ringLowerStart | `#336EC9` | 51, 110, 201 | 1 | lower ring back rim (0%) |
| ringLowerMid | `#79B6F6` | 121, 182, 246 | 1 | lower ring midpoint (55%) |
| ringLowerEnd | `#C6E5FF` | 198, 229, 255 | 1 | lower ring luminous front rim (100%) |
| habitAccentStart | `#4583DE` | 69, 131, 222 | 1 | habit circle gradient stop at 0% |
| habitAccentMid | `#1B4C96` | 27, 76, 150 | 1 | habit circle gradient stop at 55% |
| habitAccentEnd | `#102F66` | 16, 47, 102 | 1 | habit circle gradient stop at 100% |
| tileShadow | `#071430` | 7, 20, 48 | 0.18 | tile-attached primary shadow only |
| microUpper | `#CFE8FF` | 207, 232, 255 | 1 | stable micro upper ring flat fill |
| microLower | `#A6D2FC` | 166, 210, 252 | 1 | stable micro lower ring flat fill |

### Preview (Family Indigo)

Background `#8C68FF` → `#6044CF` → `#3B2AA6`, left `(0, 512)` to right `(1024, 512)`: Catch's and Throw's preview tile. The rings, circle, shadow and micro fills take Throw's preview family, keeping Bounce's back-to-front ring lighting.

| Semantic name | HEX | RGB | Alpha | Usage |
|---|---|---|---:|---|
| backgroundStart | `#8C68FF` | 140, 104, 255 | 1 | background stop at 0% (left) |
| backgroundMid | `#6044CF` | 96, 68, 207 | 1 | background stop at 55% |
| backgroundEnd | `#3B2AA6` | 59, 42, 166 | 1 | background stop at 100% (right) |
| ringUpperStart | `#AD93FF` | 173, 147, 255 | 1 | upper ring back rim (0%) |
| ringUpperMid | `#CDBCFF` | 205, 188, 255 | 1 | upper ring midpoint (55%) |
| ringUpperEnd | `#EDE6FF` | 237, 230, 255 | 1 | upper ring luminous front rim (100%) |
| ringLowerStart | `#9276EC` | 146, 118, 236 | 1 | lower ring back rim (0%) |
| ringLowerMid | `#B8A1FA` | 184, 161, 250 | 1 | lower ring midpoint (55%) |
| ringLowerEnd | `#D9CCFF` | 217, 204, 255 | 1 | lower ring luminous front rim (100%) |
| habitAccentStart | `#9C7BFF` | 156, 123, 255 | 1 | habit circle gradient stop at 0% |
| habitAccentMid | `#7052E0` | 112, 82, 224 | 1 | habit circle gradient stop at 55% |
| habitAccentEnd | `#5138BE` | 81, 56, 190 | 1 | habit circle gradient stop at 100% |
| tileShadow | `#231457` | 35, 20, 87 | 0.18 | tile-attached primary shadow only |
| microUpper | `#E3D6FF` | 227, 214, 255 | 1 | preview micro upper ring flat fill |
| microLower | `#BFA9F5` | 191, 169, 245 | 1 | preview micro lower ring flat fill |

### Dev (Family Sky Blue)

Background `#9AD6FA` → `#69B3F4` → `#3C86EC`, matching the Catch/Throw family dev convention. Ring, accent, micro, and shadow values are recorded in `dev/bounce-dev-tokens.json`.
