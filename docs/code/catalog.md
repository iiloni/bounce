# The catalog: where the code is

A map of the Trackers page: groups, search, filters, selections and deleted trackers. [The
index](README.md) says how paths are shortened.

Behavior: `docs/spec.md`, "Trackers".

## Grouping, search and filters

Trackers is the catalog (`components/TrackerCatalog`, worked out by `lib/catalog.ts`): every
tracker once, grouped by its primary tag's root (those without one under No primary tag), Schedule
Type or Priority, filtered by tags (any or all of them, each with its whole subtree, primary or
secondary), by Energy and by Duration bands, each option with how many it would leave, and
searched by name. Search and filters are Throw's (`CatalogSearch`, sections in `CatalogFilters`):
on a desktop, a Search and filter button below the side dock's New tracker opens a full-height
glass panel beside the dock with every section, the active filters and the search field at its
foot; the page gives up only the width its gutter lacks, laid out once and sliding with the panel
and its header on one spring (`filterPanelReveal` in `lib/filterPanel.ts`, which other pages can
offer too). On a phone, a glass field and filter button float at the catalog's foot, above the
dock, whose button raises a card of tabbed sections (`SegmentedTabs`), with the active filters to
take off above the field. The grouping and filters are kept per account on the device and cleared
with its data.

There is no search beyond the catalog's.

## Cards

Each group is a gallery of Catch's warm cards (`CatalogCard`), each in its primary tag's root
color as Throw's are, at its own height in Catch's masonry (`CatalogMasonry`, `lib/masonry.ts`):
one column on a phone, two or three as the page's width allows, every group in one canvas keyed by
tracker, so a change of grouping, filters or a tracker's tag springs each card to its new slot,
across groups too, while headings glide and what comes or goes fades. Every card stays in the
page, in reading order. A card has the name, one line of its bold status, schedule and last date,
the due-line meter, and one row of its tags, duration and energy with one-tap Bounce and its Undo
toast, in the parts Pulse's cards share (`TrackerCard`); a tap on the card opens its detail, which
has the rest.

## Selecting several

Cards are selected together as Catch's notes are (`lib/catalogSelection.ts`): Catch's corner check
(`SelectCheck`), which a mouse finds on hover, and border mark a selected card; Ctrl or Cmd and
Shift for a range, Ctrl or Cmd+A, or on a phone a long-press and then taps. Escape, Back or
leaving the page lets them go. A selection outlives a search that hides some of it but never holds
a deleted tracker. While selecting, the page header's corners (`HeaderSelection`, Catch's) turn
into the count and the actions (`SelectionToolbar` in `BulkActions`): Select all, Tags (the
tracker form's tag fields, New tag included, with what they do not share marked Mixed) and
Priority & timing, sheets whose Apply sets primary and secondary tags, priority, escalation and
lead time in one write (Priority & timing leaves trackers with no schedule as they are, and sets a
lead in days only on dated ones: a usage counter's lead, in uses, is its schedule's), and Delete,
each with Undo (`editTrackers`, `undoBulkEdit`, `deleteTrackers` in `lib/trackers.ts`).

## Deleted trackers

Deleted trackers are in a collapsed Deleted section (`Trash`), to open, restore or remove for good
after a confirmation, one at a time or chosen together.
