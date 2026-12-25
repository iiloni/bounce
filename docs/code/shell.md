# The app shell: where the code is

A map of the docks, the page pager and the pulls that close a page. [The index](README.md) says
how paths are shortened.

Decision: [ADR 0008](../decisions/0008-app-shell.md), which has the measurements, the motion and
the reasons. Read it before changing the shell.

## The dock and the pager

The app shell is Catch's (ADR 0008): a floating dock and a swipe pager (`MainPagePager`) between
Pulse, Trackers and Insights, with the dock at the bottom of a phone and on its side at the left
of a desktop (`SideDock`). Its tabs slide the pages at every width, beside a tracker's pane too,
with the headers cut off at the page column's edges (`PageColumnLayer`) and the glass under them
across the screen (`PageTopBlur`); only a phone swipes.

## Pulling away

On a phone, a tracker's view over the screen, Settings and the new tracker page close by a pull
down at their top or up at their bottom (`lib/useSwipeToDismiss.ts`, Catch's and Throw's), which
leaves scrollers, sideways swipes, fields, open panels and sheets their touches; Settings and the
form move with their title and the dock by one offset (`lib/settingsSwipe.ts`, `Page`'s `onPull`).
