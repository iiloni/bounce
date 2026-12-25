# Tags: where the code is

A map of the tag tree's components and Settings › Tags. [The index](README.md) says how paths are
shortened.

Behavior: `docs/spec.md`, "Organization". Write rules: `docs/data-model.md`, "Tag tree".

## Showing and picking tags

The tag UI is Throw's (its `docs/tags.md`): `TagTree`, a searchable, collapsible tree with
ancestry guides whose collapsed branches the device remembers (`useCollapsedTags`); `TagBadge`, a
tag's name with its root's color and icon and its path on hover, focus or a tap; `TrackerTags`, a
tracker's tags with its primary first, which tracker detail and the catalog's cards show;
`ColorTagPicker`, the primary tag by its root's color swatch and then its children; and
`TagPicker`, the secondary tags as checkboxes in the tree.

## Managing tags

Settings › Tags, under Home, has the tags (`TagManager`): create, rename, color and icon a root
(`TagEditor` in `TagForm`, with `ColorPicker`), move under another tag, order siblings (`moveTag`,
`lib/tagTree.ts`) and delete a branch after a confirmation that counts the trackers it affects.
The tracker form's pickers make a tag in place (`NewTag`). Every change is a write in
`lib/tags.ts`.
