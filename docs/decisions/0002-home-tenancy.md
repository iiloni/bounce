# 0002: Rows belong to a hidden home

Status: accepted (2026-11-29)

## Context

The first version has isolated accounts on one server. Shared households are a distant idea.
Rows keyed by user would make sharing a rewrite of every table and filter.

## Decisions

**Product rows hang off a home.** Every account gets one `homes` row and one `home_members`
row at signup, in the account's transaction. Trackers, categories, tags and completions carry
a `home_id`.

**The server checks membership on every query.** An id in a request is never trusted on its
own; a row in another home answers as if it did not exist.

**Shapes filter by membership**, as Throw's do for workspaces:
`home_id IN (SELECT home_id FROM home_members WHERE user_id = $1)`, with an explicit column
list.

**The home holds the time zone**, since due dates belong to it.

**Reminders, settings and push stay per user.** What rings on someone's phone is theirs, even
in a shared home. A completion records who made it (`completed_by`).

**The home is invisible.** There is no name, switcher, member list, invitation or role.

## Consequences

- Sharing could be added by inserting membership rows, without reshaping tables. Roles, a
  choice of home and account deletion would need decisions then.
- Invites create accounts on the server. They never add a member to a home.
