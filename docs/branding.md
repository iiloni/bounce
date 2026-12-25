# Bounce branding

`bounce-brand/` is the complete, unmodified supplied Inverted Funnel source package, laid out like
Throw's `throw-brand/`: canonical geometry, shared and channel tokens, outlined lettering, font
provenance and license, derivation tools, integrity manifests and reference proofs. Its
specifications (`bounce-brand/specs/`) define the artwork. Do not edit the public SVG copies or
the generated platform resources.

Stable is deep cobalt, preview the family's indigo and local development the family's sky blue.
Every channel shares one icon geometry: a cream habit tile, tilted 10°, with a filled circle and
a gray line, rising above two rings. The circle tells Bounce apart from Catch's two lines and
Throw's square. No tagline is prescribed, and none is shown. The package's application UI
overrides are empty: channel paints identify builds, not the interface.

## Application palette

All builds use the same cobalt accent, whatever artwork they are installed with. It is authored in
`apps/web/src/styles.css` from the stable palette rather than imported from the package's tokens:

| Role | Light | Dark |
| --- | --- | --- |
| `--brand`: primary action fill, switch, dock's chosen tab, links, focus ring | `#1B4C96` (stable background mid) | `#79B6F6` (stable lower ring mid) |
| `--brand-foreground`: lettering and icons on `--brand` | `#FFF9F0` (cream) | `#292B2D` (charcoal) |

Light pairs the icon's deep cobalt with cream lettering, and dark its pale ring blue with charcoal,
as Catch and Throw letter their accents. Contrast, with surfaces composited as the app paints them:

| Pair | Light | Dark |
| --- | --- | --- |
| Lettering on `--brand` | 7.96:1 | 6.66:1 |
| `--brand` on the page background | 7.53:1 | 8.40:1 |
| `--brand` on a card | 8.33:1 | 7.40:1 |
| `--brand` on a popover | 8.33:1 | 6.96:1 |
| `--brand` on secondary | 6.78:1 | 6.40:1 |
| `--brand` on glass | 7.90:1 | 7.35:1 |
| `--brand` on a settings card | 6.84:1 | 7.47:1 |

Every pair clears 4.5:1 for text and 3:1 for controls. A new accent or indicator color must do the
same against these surfaces in both schemes. Pulse's `--attention`, the warm status and border of
the cards that most need a bounce, has 5.62:1 light and 7.64:1 dark on a card, 5.08:1 and 8.68:1 on
the page background, and 5.10:1 and 6.82:1 on a severe card's tint.

The due-line meter's colors are tokens in the same file. The lead fill is `--brand`; fresh's faint
fill is a lighter cobalt rather than a lower opacity, so it still clears 3:1. The severity ramp
gains contrast against the surface as it rises, darker on light and lighter on dark, and its
strongest step is `--attention`, kept for severe cards. The fills sit in a rounded track,
`--meter-track`: a light tint on light and a darker well on dark. Against the surfaces a meter is
drawn on (a card, Coming Up's translucent card, Fresh's cards on the page background, a severe
card's tint) and against the track on each, the lowest of each is:

| Meter color | Light | Dark |
| --- | --- | --- |
| `--meter-lead-faint` | 3.19:1 | 3.30:1 |
| `--severity-calm` | 3.25:1 | 3.80:1 |
| `--severity-raised` | 3.69:1 | 5.12:1 |
| `--severity-severe` (`--attention`) | 4.53:1 | 6.82:1 |

The due line uses `--foreground`, and the dashed track `--muted-foreground`. The track's
own tint is only a guide. `e2e/pulse.spec.ts` measures every part as painted, in both schemes.

The neutrals, glass, typography and motion stay Catch's and Throw's, except that the light
`--muted-foreground` and `--destructive` are Dial's, a step darker: at Catch's values the muted ink
had 4.49:1 on `--secondary` and `--accent`, and the red 4.19:1 there and 4.23:1 on a settings card.
Now the lowest are 4.69:1 and 4.94:1. `src/styles.test.ts` holds both, in both schemes, to 4.5:1 on
every surface. The install manifest's theme color is the light `--brand`; the browser's light and
dark bars stay warm (`index.html`).

## Generation

From the repository root, with the locked pnpm dependencies installed (inside the stack:
`./scripts/dev.sh exec ...`):

```bash
python3 bounce-brand/tools/derive-assets.py --check
pnpm brand:generate   # node scripts/generate-brand-assets.mjs
pnpm brand:check      # node scripts/generate-brand-assets.mjs --check
```

The platform generator checks every packaged file against `bounce-brand/package-manifest.json`
before it renders or copies anything, then writes, or with `--check` compares, every platform
file. It renders with sharp, libvips and librsvg (locked in `pnpm-lock.yaml`), which keep the
sRGB gradients, the attached shadow, alpha and the knockouts. `pnpm check`, and so
`./scripts/dev.sh check` and CI's `check` job, starts with `pnpm brand:check`. Biome skips
`bounce-brand/` to keep its hashes. `scripts/brand-assets.test.ts` checks the rasters and
`scripts/generate-brand-assets.test.ts` the check itself.

For an approved artwork revision, change the canonical geometry, the shared or channel tokens, or
the lettering, run the package's derivation tool, review every treatment together, update
`package-manifest.json`, then regenerate the platform files. The generator refuses a partly
updated package. Reference PNGs in `bounce-brand/validation/` never supply production artwork.

## Web and PWA

`BOUNCE_CHANNEL` picks the default favicons, Apple touch icon and install manifest: stable at the
root of `apps/web/public`, preview in `/preview/` and dev in `/dev/`. Channel paths keep browser
caches apart. Every build also emits `manifest-stable.webmanifest`, `manifest-preview.webmanifest`
and `manifest-dev.webmanifest` for the [app icon switcher](#app-icon-switcher); they differ only in
their icons and share the app id `/`. The service worker precaches all of them.

| Surface | Source |
| --- | --- |
| 192 and 512 px PWA icons | The channel's primary icon |
| 16, 24 and 32 px favicons, 16 and 32 px ICO frames, the SVG favicon | The channel's micro favicon |
| 48 px favicon and ICO frame | The channel's small icon |
| 512 px maskable PWA icon | The channel's maskable SVG, full bleed with its own safe zone |
| 180 px Apple touch icon | The channel's maskable SVG; the platform supplies the mask |
| Transparent symbols | `bounce-mark-mono-{dark,light}.svg` |
| The wordmark alone | `wordmarks/bounce-wordmark-{dark,light}.svg` |
| Lockups | `wordmarks/bounce-lockup-{horizontal,stacked}-{channel}-{dark,light}[-small,-micro].svg` |
| `favicon.ico` at the repository root | The stable web `favicon.ico`, for tools that show a project icon |

`BrandLockup` keeps the supplied canvas, proportions and clear space (18.75% of the icon). It
measures the width it has, picks the icon's detail tier by its displayed CSS size rather than the
device pixel ratio, and shows the icon alone below the lockup's minimum width. Its lettering
follows the resolved theme. Each placement is one image named “Bounce”, with no channel suffix.
In-app surfaces show the stable artwork, as Catch's and Throw's do: the page header a horizontal
lockup with a 28 px icon, sign-in a horizontal one with a 48 px icon, and server setup a stacked
one with a 96 px icon. The bundled Manrope font is kept only as provenance; the lettering is
outlined.

## App icon switcher

Settings > Appearance has the App icon section (`components/AppIconPicker`, `lib/appIcon.ts`)
on dev and preview builds: the chosen icon above a segmented control. A build starts with its own
channel's icon and offers those of the channels released before it: stable none (no section),
preview Stable and Preview, dev all three. The choice is the device's (`bounce-app-icon`); a stored
choice the build does not offer is ignored. The channel is the web build's `BOUNCE_CHANNEL`, which
on Android is the bundled build of the app's own flavor.

On the web, the choice repoints the favicons, Apple touch icon and manifest link, and an inline
script in `index.html` restores it before the app starts, offline too. The preview is the
manifest's 512 px PWA icon. An installed web app may ask to approve the new icon, and browser
support varies. On Android, `AppIconsPlugin` enables one of MainActivity's `StableIcon`,
`PreviewIcon` and `DevIcon` launcher aliases; MainActivity stays enabled for other intents and
existing shortcuts. Each flavor's `default_*_icon` booleans enable its own alias, and the plugin
refuses icons the build does not offer. The preview is the alias's own adaptive icon, drawn at
256 px with the platform's mask. The Android splash follows the icon it launched from (below), and
in-app artwork is always Stable's.

Reminder notifications follow the choice as far as each platform lets them. A Web Push
notification wears the chosen icon's precached `pwa-192x192.png`: the page keeps its choice in a
Cache API entry (`rememberNotificationIcon` in `lib/notifications.ts`), since a service worker
cannot read local storage, and `sw.ts` reads it at each push, falling back to the build's own icon
when nothing was chosen, the build does not offer the choice or the Cache API is missing (an
insecure origin). The browser decides where the icon shows, and some draw their own instead. On
Android the small icon is one mark for every channel, tinted with the chosen icon's glow, and a
shade that draws app icons shows the application icon below.

## Android resources

`apps/web/android/app/src/main/res` holds every channel's launcher artwork, so the switcher can
choose any of them: stable under the plain names (`ic_launcher`, `ic_launcher_background`,
`ic_launcher_foreground`, `ic_launcher_monochrome`) and preview and dev beside it with `_preview`
and `_dev` suffixes. Flavor source sets carry no launcher artwork; the generator removes stale
overlays and its check refuses them. Each launcher alias uses its channel's icon for both icon and
round icon. The application icon (app info, recents, and the notification shade where it draws
app icons, as Samsung's One UI and SystemUI's redesigned shade do) is fixed in the APK, and no
switcher choice changes it: stable and preview builds use Stable's, as Catch's and Throw's do, so a
preview build set to Stable shows Stable in the shade; the dev manifest sets Dev's. A preview build
that keeps the Preview icon therefore shows Stable's there too.

- Every density from mdpi to xxxhdpi has PNGs.
- Legacy icons use the small source, since a launcher shows them at 48 dp.
- Adaptive layers map the whole 1024 canvas to 108 dp. The sources already hold the 0.64 safe-zone
  transform, so there is no second inset; Android applies the mask.
- Each channel's adaptive icon pairs its own background with its own foreground, since the rings
  and the circle take the channel's color. On Android 13 and later it also has the shared
  monochrome layer, which the system tints.
- The notification small icon, `drawable-*/ic_stat_bounce.png`, is the shared mono mark
  (`bounce-mark-mono-light.svg`) with its canvas cropped to the mark, its taller side 20 dp of the
  24 dp box, centered. Android draws it from its alpha alone, in the status bar's color and the
  shade's tint, so the circle and line are holes, as in the source. It is one for every channel.
  The monochrome layer would not do: Android scales its whole 108 dp canvas into the box, which
  draws the mark at about 11 dp.
- From Android 12 the system splash shows the launched alias's adaptive icon, or the application
  icon when MainActivity opens directly, as a notification's tap does. Earlier versions use the
  288 dp `splash*` PNG of the chosen icon (`AppIcons.compatSplashIcon`). The launch screen's glow
  is a color of that same channel's background (`splashGlow*` in `values/colors.xml`), picked by
  `AppIcons.launchIndex`; preview's is Throw's preview glow.

Sync a channel's web build before building it natively (`docs/android.md`). `AppIconsTest` checks
the aliases, the splash choice and each channel's rendered preview in every flavor.
