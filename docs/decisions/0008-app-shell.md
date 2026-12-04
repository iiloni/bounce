# 0008: The app shell

Status: accepted (2026-12-02)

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
`routes/_app/-pages`; the three file routes only choose the URL. On other pages (Settings, a
tracker's form) no tab is chosen and the button becomes Back to the last main page. In Settings
the tabs become Catch's picker of its pages (`SettingsTabPicker`), which a desktop lists beside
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
slides them on the pager's spring, as on a phone, without swiping. Catch keeps its dock at the
bottom on desktops; this one is a candidate to port back if it serves well.

**A detail pane for tracker detail.** Where the screen is at least 672 × 480 px a detail opens
in a pane beside the page (`lib/splitView.ts`, Catch's split view without its note expansion),
and rises in a sheet over the page elsewhere. Fixed UI leaves `--detail-pane` free. Tracker
detail opens one (`openTrackerDetail`). The sheet is modal, so what a tap there can undo is offered
in the detail rather than in a toast outside it.

**The tracker form is a page.** New tracker opens `/trackers/new`, and a detail's Edit closes the
detail for `/trackers/<id>/edit`; both show the tracker form (`TrackerForm`,
`TrackerFormPage`). The form has too much in it for a sheet over the page: a schedule, Last Done,
primary and secondary tag creation, effort and the Timing & Severity panel. A page gives it the screen,
scrolls like any other, and is in the URL, so Back and the dock's Back leave it. Saving or
cancelling goes back where the form was opened from, and an edit then shows the tracker's detail
again. Making a tracker asks one thing a step: what it is, how often, and when it was last done,
which is enough to make it; an optional last step holds the rest. Steps are not in the URL, so on
Android the back gesture goes back a step (`useBackHandler`). An edit is usually for one field, so
it shows everything at once, grouped on cards: Basics, Organize, Effort, and Timing & Severity.

**Motion.** Other navigations use view transitions with `forward` and `back` types
(`lib/pageTransition.ts`), clipped beside the desktop's dock; both docks stay live through them. A
page flung into its top or bottom bounces (`lib/scrollBounce.ts`). Springs come from
`lib/motion.ts`. Reduced motion turns page transitions into a 150 ms cross-fade, and makes the pager
and the dock jump.

## Consequences

- A fourth main page means a fourth tab, a place in `TAB_PATHS` and `PAGE_ORDER`, and a page view in
  `routes/_app/-pages`.
- Pages must not put a transform or filter on an ancestor of their fixed header or the dock.
- The split has no resize handle yet; Catch's `SplitHandle` is there to port when needed.
- The desktop's dock fits three tabs and a button in about 300 px of height. Many more main pages
  would need it to scroll or a rail after all.
