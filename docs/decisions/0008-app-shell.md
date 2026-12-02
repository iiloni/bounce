# 0008: The app shell

Status: accepted (2026-12-02)

## Context

The spec gives phones a floating dock and a swipe pager, and desktops a rail and a split pane,
with Pulse, Trackers and Insights as the main pages. Catch has the dock and the pager (its ADR
0003), Throw the rail and its page motion (its ADR 0013). Bounce ports them rather than designing
its own, so the three apps move alike and a fix in one carries to the others as a small patch.

## Decisions

**Phones: Catch's dock and pager.** Below 48rem the dock floats above the gesture bar, the keyboard
and `--safe-*`: three icon tabs (Pulse, Trackers, Insights) and a detached New tracker button. It
slides away after 48 px of scrolling down and back after 48 px up (`lib/dockScroll.ts`). Tabs
replace history, so Back leaves the app rather than cycling tabs. A horizontal swipe moves between
the three pages with the finger (`MainPagePager`, `lib/pageSwipe.ts`), and so does a tab, on the
same spring; the dock's indicator follows the pager's position. The page views live in
`routes/_app/-pages`; the three file routes only choose the URL. On other pages (Settings) no tab
is chosen and the button becomes Back to the last main page. The header is Catch's: a large
centred title that becomes a glass pill in the top left once the page scrolls 20 px, with the sync
indicator, Settings and the account at the top right, and the edge blurs (`PageBottomBlur`).

**Desktops: Throw's rail.** From 48rem a glass rail holds the brand, New tracker, the three pages,
the sync indicator, the account and Settings. It names its items from 75rem and shows icons with
hints below that. Pages keep a large title at their top. Moving between the three pages slides them
on the pager's spring, as on a phone, without swiping.

**A detail pane, ready for tracker detail.** Where the screen is at least 672 × 480 px a detail
opens in a pane beside the page (`lib/splitView.ts`, Catch's split view without its note
expansion), and covers the page elsewhere. Fixed UI leaves `--detail-pane` free. Nothing opens one
yet.

**New tracker** opens a sheet on a phone and a dialog on a desktop, over any page, with the
stand-in form until the full one lands.

**Motion.** Other navigations use view transitions with `forward` and `back` types
(`lib/pageTransition.ts`), clipped beside the rail; the rail and dock stay live through them. A
page flung into its top or bottom bounces (`lib/scrollBounce.ts`). Springs come from
`lib/motion.ts`. Reduced motion turns page transitions into a 150 ms cross-fade, and makes the pager
and the dock jump.

## Consequences

- A fourth main page means a fourth tab, a place in `TAB_PATHS` and `PAGE_ORDER`, and a page view in
  `routes/_app/-pages`.
- Pages must not put a transform or filter on an ancestor of their fixed header or the dock.
- The rail has no collapse toggle and the split has no resize handle yet; both are Throw's and
  Catch's to port when needed.
