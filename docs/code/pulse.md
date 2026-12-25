# Pulse: where the code is

A map of the default page, its cards, the due-line meter and feedback. [The index](README.md) says
how paths are shortened.

Behavior: `docs/spec.md`, "Pulse", "Cards" and "The indicator".

## The page

Pulse, the default page (`components/Pulse`), is the radar: Home Freshness %, Needs Bounce ranked
by `compareNeedsBounce`, Coming Up and a collapsed Fresh, as cards with one-tap Bounce, an Undo
toast and Add note (`lib/bounce.ts`; its words are in `lib/pulse.ts`), and Log past date from a
long-press (`useLongPress`, `lib/longPress.ts`) or, for a mouse or keyboard, a button beside
Bounce, which shows on hover or focus and not on a touch screen, also with an Undo toast.

## Cards

A card wears the view's section card (`VIEW_CARD`), or its primary tag's root color as the
catalog's and the view do (`bg-tint`, fullest in Needs Bounce, lighter in Coming Up and a wash in
Fresh, with `tint-ink` and the meter's tint tokens in `styles.css` keeping contrast on every
color; severity shows by its edge). It is laid out as the catalog's card is, from the parts they
share (`TrackerCard`): its name across the card, one line of its bold status, dates, a miss and a
pending reminder, the meter, then a footer of its duration and energy with Bounce, in the
`--radius` rather than a pill, at the bottom right; Pulse leaves out the tags. A tap on it opens
its tracker, and it stays marked while that is open in the pane.

## Layout

The sections are laid out as the catalog's groups are, in its masonry (`CatalogMasonry`,
`page="pulse"`): each heading across the page above its cards, one column on a phone and two or
three as the page's width allows. Pulse is a `gallery` page, and a card that changes section
springs to its new place. Home Freshness % is hidden when the user turns off Show Home Freshness
%.

## The clock and the meter

`lib/clock.ts` gives Pulse the home's date, read on a tick, when the app comes back and at the
home's midnight. Each card shows the due-line meter (`components/DueLineMeter`, its geometry,
motion and words in `lib/meter.ts`), which the catalog's cards and tracker detail share. After a
completion that satisfies an occurrence, Pulse holds the card in place, with its new state, while
the meter resets (`placeHeld`), then moves it on.

## Haptics and sound

A Bounce, a tap that satisfies nothing (or logs a use) and an Undo each have their own haptic
(`lib/haptics.ts`) and short WebAudio sound (`lib/sound.ts`), played by `feel` (`lib/feedback.ts`)
from the taps on Pulse, the catalog's cards and a tracker's detail (`lib/bounce.ts`), never for a
completion that syncs in. The sound follows the user's `sound` setting (Appearance's Sound), and
the Android app is quiet on silent or vibrate (`RingerModePlugin`).
