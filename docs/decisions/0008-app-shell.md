# 0008: The app shell

Status: accepted (2026-12-02); amended (2026-12-05) to open a tracker in a full view rather than
a detail pane or a sheet

## Context

Phones need a floating dock and a swipe pager, with Pulse, Trackers and Insights as the main
pages, and a tracker needs somewhere to open. Catch has the dock and the pager (its ADR 0003), Throw a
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

**A tracker opens in a view of its own.** A tracker opens over the page it was opened from, as
a Catch note or a Throw task does: the whole screen on a phone, and the page column beside the side
dock on a desktop, with the side dock still live (`TrackerDetailHost`). It replaced a pane beside
the page on wide screens and a modal sheet on phones (`DetailPane`, `lib/splitView.ts`): the sheet
was modal, so Undo had to live inside it, and a sheet for Log past date or a reminder opened over a
sheet; the pane halved the page and the detail both. The view is the same on every screen.

It lives in the address as the `tracker` search parameter of whichever page is open
(`lib/trackerView.ts`, Catch's `useOpenNote`). Opening pushes one history entry and opening another
replaces it, so Back, Android's back gesture, Escape, Close and the page's own tab in the dock all
close it in one step; a reload keeps it, and a notification's link, which already named the
tracker there, is the view's address. The page below stays mounted, keeps its scroll
(`keepScrollAcrossTrackers`), and is inert while the view is open; the pager does not swipe.

The view reads and changes the tracker in one place. Its name is changed where it stands; its
schedule, duration and energy, and Timing & Severity each open their fields in place, with Save and
Cancel, from the same fields as the new tracker form (`TrackerSectionForm`), so `/trackers/<id>/edit`
only redirects to the view. Its actions are on a dock of its own (`TrackerDock`), Catch's note
toolbar: Tags, Reminders and Log past date on one glass bar, each growing a panel upward out of the
dock rather than a sheet over the view, and Bounce where the main dock keeps New tracker. On a phone
it takes the main dock's place while the view is open. Delete is at the top right, as Catch's trash
is. The view is not modal, so what a tap can undo is offered in a toast, as everywhere else.

**The new tracker form is a page.** New tracker opens `/trackers/new`, which shows the tracker form
(`TrackerForm`, `TrackerFormPage`). The form has too much in it for a sheet over the page: a
schedule, Last Done, primary and secondary tag creation, effort and the Timing & Severity panel. A
page gives it the screen, scrolls like any other, and is in the URL, so Back and the dock's Back
leave it. Saving or cancelling goes back where the form was opened from. Making a tracker asks one
thing a step: what it is, how often, and when it was last done, which is enough to make it; an
optional last step holds the rest. Steps are not in the URL, so on Android the back gesture goes back
a step (`useBackHandler`). The tracker's view could make one as well, an empty view that asks for a
name first; that is left for when the form is revisited.

**Motion.** Other navigations use view transitions with `forward` and `back` types
(`lib/pageTransition.ts`), clipped beside the desktop's dock; both docks stay live through them. A
page flung into its top or bottom bounces (`lib/scrollBounce.ts`). Springs come from
`lib/motion.ts`. Reduced motion turns page transitions into a 150 ms cross-fade, and makes the pager
and the dock jump.

## Consequences

- A fourth main page means a fourth tab, a place in `TAB_PATHS` and `PAGE_ORDER`, and a page view in
  `routes/_app/-pages`.
- Pages must not put a transform or filter on an ancestor of their fixed header or the dock.
- A tracker's view has no morph from its card yet, as Catch's note has; it fades and rises in.
- The catalog still marks the open tracker's card through what is left of `lib/splitView.ts`, and
  the page header and catalog search still leave `--detail-pane` free, which is now always 0. They
  move to `lib/trackerView.ts` when those files next change.
- The desktop's dock fits three tabs and a button in about 300 px of height. Many more main pages
  would need it to scroll or a rail after all.
