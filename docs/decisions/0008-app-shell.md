# 0008: The app shell

Status: accepted (2026-12-02); amended (2026-12-06) to open a tracker in one view, in the pane
beside the page where the screen splits and over the whole screen on a phone, in place of a sheet;
amended (2026-12-07) for the new tracker form's preview and its controls in a phone's dock;
amended (2026-12-14) to close what covers a phone's screen by pulling it away

## Context

Phones need a floating dock and a swipe pager, and desktops a split pane, with Pulse, Trackers
and Insights as the main pages. Catch has the dock and the pager (its ADR 0003), Throw a
navigation rail and its page motion (its ADR 0013). Bounce ports them rather than designing its
own, so the three apps move alike and a fix in one carries to the others as a small patch.

Throw's rail suits a list of destinations that grows, such as Throw's projects. Bounce has three
pages and one action, which will not change much: a rail 80 to 248 px wide is mostly empty for
them, and its second set of controls (sync, account, Settings) duplicates the header's.

## Decisions

**Phones: Catch's dock and pager.** Below 48rem the dock floats above the gesture bar, the keyboard
and `--safe-*`: three icon tabs (Pulse, Trackers, Insights) and a detached New tracker button. It
slides away after 48 px of scrolling down and back after 48 px up (`lib/dockScroll.ts`). Tabs
replace history, so Back leaves the app rather than cycling tabs. A horizontal swipe moves between
the three pages with the finger (`MainPagePager`, `lib/pageSwipe.ts`), and so does a tab, on the
same spring; the dock's indicator follows the pager's position. The page views live in
`routes/_app/-pages`; the three file routes only choose the URL. On other pages no tab is chosen
and the button becomes Back to the last main page, but for the new tracker form, which takes the
dock (below). In Settings the tabs become Catch's picker of its pages (`SettingsTabPicker`), which a desktop lists beside
the open page instead (`SettingsLayout`); moving between them replaces history, so Back leaves
Settings in one step. The header is Catch's: a large
centred title that becomes a glass pill in the top left once the page scrolls 20 px, with the sync
indicator, Settings and the account at the top right, and the edge blurs (`PageBottomBlur`).

**Desktops: the same dock, on its side.** From 48rem the dock stands at the left edge, centred
(`SideDock`): the same glass, indicator and tab order, top to bottom, with each page named under
its icon, and the New tracker or Back button below. A desktop has width to spare and height to
keep, so the dock takes the width and stays put while the page scrolls; the page column starts
beside it (`--dock-inline-space`). The header is the phone's at every width, so the sync
indicator, Settings and the account are in one place everywhere. Moving between the three pages
slides them on the pager's spring, as on a phone, without swiping, beside an open tracker's pane
too; the pages and their fixed headers are cut off at the column's edges (`PageColumnLayer`), so
nothing slides beside the dock or under the pane. The glass the pages scroll under at the top spans
the screen instead, behind the dock, the filter panel and the pane, and stands still while the pages
slide (`PageTopBlur`, Catch's), so no seam shows at the column's edges. Catch keeps its dock at the
bottom on desktops; this one is a candidate to port back if it serves well.

**A tracker opens in one view, beside the page or over it.** Where the screen is at least 672 ×
480 px a tracker opens in a pane beside the page (`DetailPane`, `lib/splitView.ts`, Catch's split
view without its note expansion), and the page stays usable and narrows for it, so Pulse's and the
catalog's cards reflow by their container queries. Fixed UI over the page leaves `--detail-pane`
free. The page column takes its new width at once, so the page lays out once, and everything on
the page glides to its new place on the pane's spring, as in Catch (`pageGlideAt`): the page crosses
evenly from its gutter with the pane out to its gutter with it in, a page of rows (Insights,
Settings) narrowing or widening as it goes, while the masonry of the catalog and of Pulse
springs its cards and its height to their new places (Deleted follows its width), and the header's left corner stays over the
page's edge (`useHeaderGutterShift`). Nothing is moved at rest. Elsewhere, on a phone, it covers the whole screen, as a Catch note opens there; the page
below takes no input and the pager does not swipe. Either way it is the same view
(`TrackerDetailHost`) with the same dock. It replaced a modal sheet on phones, which put Undo
inside it and opened a sheet for Log past date or a reminder over a sheet.

It lives in the address as the `tracker` search parameter of whichever page is open
(`lib/trackerView.ts`, Catch's `useOpenNote`), and the pane shows whatever that names. Opening
pushes one history entry and opening another replaces it, so Back, Android's back gesture, Escape,
Close and the page's own tab in the dock all close it in one step; a reload keeps it, and a
notification's link, which already named the tracker there, is the view's address. The dock's
other tabs keep it, so the pane stays open beside the next page. The page keeps its scroll
(`keepScrollAcrossTrackers`). Beside the page, Escape closes the pane only from within it, or with
nothing focused, so the page keeps its own.

The view is laid out as a Catch note opens: Close and Delete on glass toolbars at the top, and the
tracker as its card opened up, in its primary tag's color. In the pane the card stands between the
toolbars and its dock; over a phone the color fills the screen and the toolbars float over it, with
glass beneath them only once something scrolls there.

The view reads and changes the tracker in one place. Its name is changed where it stands. Its
schedule, duration and energy, and Timing & Severity each open their fields in a panel of its dock,
with Save and Cancel, from the same fields as the new tracker form (`TrackerSectionForm`), so
`/trackers/<id>/edit` only redirects to the view. They first opened inline among the details,
which pushed everything below and was too long to read there; in the dock the details never move.
Each panel keeps Close in its corner while it scrolls. Timing & Severity's fields are bare, with
what each means in an explainer that a help toggle shows in their place (`TimingHelp`), here and in
the new tracker form: their sentences under every field made the panel too long to take in. A custom
number is a stepper as wide as the choices above it (`NumberStepper`).
Its actions are on a dock of its own (`TrackerDock`), Catch's note toolbar: Tags, Reminders and Log
past date on one glass bar, each growing a panel upward out of the dock rather than a sheet over the
view, and Bounce where the main dock keeps New tracker. A panel follows the height of what it
shows, so one giving way to another eases. The dock stands at the foot of the pane beside the page,
and over a phone it takes the main dock's place. The view is not modal, so what a tap can undo is
offered in a toast, as everywhere else.

**The new tracker form is a page.** New tracker opens `/trackers/new`, which shows the tracker form
(`TrackerForm`, `TrackerFormPage`). The form has too much in it for a sheet over the page: a
schedule, Last Done, primary and secondary tag creation, effort and the Timing & Severity panel. A
page gives it the screen, scrolls like any other, and is in the URL, so Back and the dock's Back
leave it. Saving or cancelling goes back where the form was opened from. Making a tracker asks one
thing a step: what it is, how often, and when it was last done, which is enough to make it. Under
Last Done the optional details are offered by name (Tags, Duration & energy, Timing & Severity), and
open one group at a time, as the tracker's view opens them in its dock. A single long sheet and a
single long page were tried first and felt like a chore. Beside the steps, or above them on a phone,
is the tracker's card as it will be (`TrackerPreview`), so each choice shows what it does, such as
when it will next be due, in its primary tag's color. Steps are not in the URL, so on Android the
back gesture goes back a step (`useBackHandler`), as Escape does.

On a phone the form takes the dock, as a tracker's view does: its Cancel or Back and step dots stand
in for the tabs and New tracker widens into Next, then Create, in reach of a thumb, as it widens into
Bounce for a tracker. The form publishes them (`lib/trackerFormDock.ts`) and the dock draws them, so
the dock stays the one live element through the page's view transition. A desktop's side dock keeps
Back, and the form's own buttons sit under the step. Leaving a form that holds anything, by any of
those ways, never asks: a toast says it was discarded, with Undo to open it again where it was. A
confirmation would stand in the way of the common case, leaving on purpose. The tracker's view could
make one as well, an empty view that asks for a name first; that is left for later.

**Motion.** Other navigations use view transitions with `forward` and `back` types
(`lib/pageTransition.ts`), a short slide while the pages cross-fade on one timing, clipped beside
the desktop's dock; both docks stay live through them. The pager shows the route the router has
resolved, not the one it is loading, so the transition's picture of the page it leaves is that page. A
page flung into its top or bottom bounces (`lib/scrollBounce.ts`), as a scroller inside it does. One
that changes height, as a sheet does while the keyboard opens, stays still.

**Pulling away.** On a phone, what covers the screen closes by a pull down from its top or up from
its bottom, as Catch's notes and Throw's tasks and settings do (`lib/useSwipeToDismiss.ts`): a
tracker's view, Settings and the new tracker page. It follows the finger less the further it goes,
up to 180 px, with a haptic where letting go would close it, and closes past 110 px or on a fling;
anything less springs back, as does a short pull held still for 100 ms before letting go. Scrolling
between the edges, a scroller inside that is not at its edge, a sideways swipe, a field, a control
that takes its own drags (`touch-action: none`) and a sheet, menu or picker over the page all keep
their touches. A tracker's view shrinks a little and rounds its corners over the page dimmed below,
and lets go into its usual close; beside the page it is part of the layout and does not pull. While
its dock has a panel open or its notes are being edited it does not pull either, nor does the press
that folds a panel away. Settings and the new tracker page pull with their title, content and the
dock together, by one shared offset (`lib/settingsSwipe.ts`, `Page`'s `onPull`), and leave as the
dock's Back and Cancel do, the form with its Undo. Reduced motion keeps the surface still under the
finger; a pull still closes it. Springs come from `lib/motion.ts`. Reduced motion turns page
transitions into a 150 ms cross-fade, and makes the pager and the dock jump.

## Consequences

- A fourth main page means a fourth tab, a place in `TAB_PATHS` and `PAGE_ORDER`, and a page view in
  `routes/_app/-pages`.
- Pages must not put a transform or filter on an ancestor of their fixed header or the dock.
- The split has no resize handle yet; Catch's `SplitHandle` is there to port when needed.
- Over a phone a tracker's view morphs as Catch's note does (`lib/trackerTransition.ts`): it grows
  out of the card it opened from, with a still copy of the card's face fading out over it, and
  shrinks back into that card on close; without a card on screen it settles in or sinks away. The
  card is found from the press or focus that opened it, so the cards need no hook for it. In the
  pane it never morphs: the pane slides, and another tracker fades in over the one it replaces,
  whose text fades out, with the dock left where it is.
- The view lays out its details beside its notes and history by its own width (a container
  query), so a wide pane gets two columns and a phone one.
- The desktop's dock fits three tabs and a button in about 300 px of height. Many more main pages
  would need it to scroll or a rail after all.
