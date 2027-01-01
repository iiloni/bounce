# Sync and offline writes

How a collection gets from Postgres to a device and its edits back, and how to add one.
The rules a write must follow are in [data-model.md](data-model.md). The design is
[Throw's](https://github.com/iiloni/throw/tree/main/docs/decisions): its ADR 0002 (offline
persistence), 0003 (protocol gate) and 0016 (several accounts). Its ADR 0005 (refused changes)
does not apply: here the last write wins per field
([ADR 0004](decisions/0004-completions-and-conflicts.md)).

## How it works

The seven collections are `homes`, `tags`, `trackerTags`, `trackers`, `completions`,
`reminders` and `userSettings`. A tracker’s primary tag is a nullable field. Each secondary
assignment has its own key. Moving a tag changes only its row. An offline branch delete hides
the local subtree and clears its assignments optimistically. Its queued transaction sends only
the selected tag id, so the server deletes the branch as it exists when the write arrives.

Protocol 4 adds usage counters (`scheduleType` `usage`) and their uses, completions whose `kind`
is `use`, which a protocol 3 client cannot read or would count as Bounces; it pauses at the
compatibility gate until it updates. The completions shape gains the `kind` column, so the
collection's `schemaVersion` is 2 and a device fetches its completions again. A create queued
before the update has no `kind`, which the server reads as `complete`, as it is.

Protocol 3 adds trackers with no schedule (`scheduleType` `none`), whose rows a protocol 2 client
cannot read; it pauses at the compatibility gate until it updates. Nothing stored or queued
changes shape, so a device keeps its rows and outbox across the update.

Protocol 2 introduces the tag tree. Protocol 1 clients pause at the compatibility gate.
On upgrade the device drops the retired category cache and fetches fresh version-2 tag and
tracker shapes. The outbox translates queued category operations and tracker references using
the same id mapping as the server migration. Existing flat tags become uncolored roots.
When several stored categories shared a color, the first by position and id keeps it. If a queued category write requests a color already claimed when it reaches the server, it replays without the color and keeps the other fields.

**Down.** The server's shape proxy (`apps/server/src/routes/shapes.ts`) chooses the table, the
columns and the filter; a request chooses only where to resume. Each tab streams every shape,
and saves what it streamed to the account's SQLite database on OPFS (`lib/localStore.ts`).
Without one, rows are kept in memory. The Android app keeps them in a native SQLite database
instead, through the same adapter and the same saves in order. Electric's client ends a stream for good over an answer that
is not Electric's, such as a proxy's, or one cut off halfway. `compatibleShapeFetch` makes those
errors, and `retryingShape` (`lib/shapeRetry.ts`) tries again after them. Electric's client would
make each stream wait by itself, for up to 32 seconds, so one collection could stay behind while the
others were syncing again. Here a stream waits 10 seconds at most, and all that wait try again
when one gets through, when the server answers the compatibility check after it had not, or when the
device has a connection. After a failure the check is made before the next request, because it is answered at once and
a held shape request is not. A try brought forward comes no sooner than a second after the stream's last
one. A 429 or an answer with a `Retry-After` is left to Electric's client, which waits at least as
long as the server asks. Any answer to the compatibility check but Bounce's own counts as a server
that is away, a 404 too: a proxy gives one while the server restarts. When Electric refuses the
server's own secret, the shape proxy answers 502, because a device takes the server's own 401 for the
end of its session.

**Saved rows are those of the offset saved with them.** Electric sends a device only what comes
after its offset, so a row that is missing from before it stays missing. `saveInOrder`
(`lib/localStore.ts`) runs a collection's saves one at a time across tabs, and takes only one whose
offset is past the saved one in the same log. A save that fails, or that does not follow the saved
rows, is not made, and that tab saves no more of the collection until it starts again, takes a
snapshot or finds that another tab saved as much. Its screen stays right, and the next start streams
the rest from the older offset.

Electric's collection holds back what streams until the device's rows are loaded, and then stamps all
of it with the last offset it read. Saved in two parts, the first would claim the rows of the second.
So a stream that has caught up asks for nothing more until those rows are there
(`ShapeLogs.fetchFor` in `lib/shapeLog.ts`). It holds the request outside `retryingShape`, where
Electric can still call it off.

**A start asks only for what has changed.** Electric gives each row of a shape whose filter has a
subquery "tags", which say what let it in, and names those when rows move out, as when the user no longer
belongs to a home. Its collection does not save them, so by itself it takes a new snapshot of all but
`userSettings` on every start: the whole home is downloaded, saved and drawn again. A page here goes on
from the saved offset without them (`Stream` in `lib/shapeLog.ts`). It takes a snapshot when the log says
that rows have moved out, or changes a row that the device does not have. So the rows of a home that the
user has left go at the next start, or at once on an open page.

- The log says only once that rows have moved out. So an answer that says so is refused (`fetchFor`), also
  when its request was called off, as when the tab is hidden: Electric could still use it. It is asked for
  again.
- When the server no longer has the log (409), Electric's collection hears of it and drops the device's
  rows. What came before can still make it start over, as it is only looked at once the device has given its
  rows.
- Electric's client can also go back to the start of a log without a 409, as when its answers bring it no
  further, and does not tell its collection. The device's rows would then stay beside the new ones, on the
  screen but not on the device, until a reload. So a page that went on from them takes a snapshot then
  too. It tells the two apart by the `cache-buster` that the client adds to its next request after a 409.
- The device's rows stay on the screen until the snapshot is in. A page keeps the place it began from until
  then, and has heard of everything from there on (`hasAllSince`).
- A snapshot tells which transactions it has, and saved rows do not. So a page that went on from them knows
  only by a change's place whether they may have it (`isNewer`, and "Taken" below).
- The saved state goes on saying that the rows had tags. An older build on the same device then still takes
  its snapshot, as it does not look for rows that move out.
- The first snapshot counts only once all of it is saved, which can take ten seconds and more for a home
  with thousands of completions. If the page closes before that, the next one takes it again.

If the device's rows cannot be read, or its database has answered nothing for ten seconds while the
server would give that collection's rows, the collection starts over without the device: that page takes
all its rows from the server and saves none, and the next page tries the device again. Without a
connection it waits on, and so it does behind a proxy that refuses the table, while the server fails or
takes longer than ten seconds over the table, and while sync waits for an update or a sign-in: the device's rows are all
there is then. The compatibility check does not tell of such a proxy, and a page that starts asks for no
table before the device has said how far its rows go. So the page asks for the collection's own table,
from the start of its log, and leaves the answer unread (`serverGivesRows` in `lib/compatibility.ts`).
The database can answer meanwhile, for this collection or another. Then its ten seconds begin again.

**Up.** `write()` (`lib/collections.ts`) changes the collections at once and stores the change
in the account's outbox, an IndexedDB database, before it is sent. The outbox sends changes one
at a time, in the order they were made:

| What happens | What the outbox does |
| --- | --- |
| No connection, a server error, a timeout | Retries, for as long as it takes. |
| An answer of something in front of the server, such as a proxy's 403 or 404 | The same, and says that the change is blocked if the server itself is there. |
| A proxy's 401 | The same as with no connection. |
| The server's own 401, or a protocol it no longer speaks (426) | Waits for a sign-in, or an update. |
| Bounce's own 4xx | Drops that change, undoes it, says so and sends the rest. |
| The change was applied already | Takes `{ txid: null }` for an answer, with the `appliedTxid` that made it where the server can tell. |

**A change is on the device as soon as it is on the screen.** Left to itself, the browser commits a
transaction only once the page has heard its last answer, and undoes it, with all that wait behind it,
if the page goes away first. A page that is busy drawing hears late. So every transaction on the outbox
is committed as it is made (`commitNow` in `lib/localStore.ts`), the reads too, since changes wait behind
them. One that writes after a read (`forget`) is committed in the read's answer. A change can still be
lost with the page in a tab without the outbox, which stores nothing, in one that is just taking it over
and has yet to read what was left there, behind a `forget` that has not heard its answer yet, which on
a busy page takes as long as the page is busy, and in a webview from before 2019, which has no
`commit()`.

**Whose answer it is.** A proxy, a firewall or a tunnel in front of the server can refuse a request
too, which says nothing about the change in it. So the server marks each answer under `/api` with
`X-Bounce-Protocol`, and every refusal of a change says why in the `error` of a JSON body
(`writeRefusals.integration.test.ts`). A device drops a change only over an answer with both
(`isRefusal` in `lib/api.ts`). It learns from the compatibility check whether the server marks its
answers. One that does not, or whose mark a proxy takes off, is believed by the reason alone. A 2xx whose
JSON names no transaction is not the server's either. A 404 without a reason is a route the server
does not have yet, and the change waits for its update.

**Only the server's own 401 ends the session.** Something in front of the server, such as a proxy or the
network's sign-in page, can answer 401 too. The device then behaves as when the server cannot be reached:
it keeps the session and its changes, says that it is offline and tries again (`observeSignedOut` in
`lib/compatibility.ts`, Throw's ADR 0003).

- A 401 with the mark ends the session at once.
- So does any 401 when the last check came without the mark. The device cannot tell whose it is, and one
  sign-in too many is better than going on with a session that has ended.
- A 401 without the mark from a server that has it is a proxy's, or the server's under a page that the
  proxy put in its place. So the device asks `/api/auth/get-session`, which answers 200 for an ended
  session too, with `null`, and a proxy that replaces errors lets that through. Only `null` ends the
  session. The compatibility check also runs before the next request, so a server that was put back to an
  older version is believed on the next try.
- Version discovery does not wait for the first check, so it asks too while the device does not know yet
  whether the server marks its answers. An older server answers the question the same way.

All requests that are refused at once share one question, which is given 10 seconds, and none of them waits
longer than its own time limit. Better Auth's client forgets the session's user over any 401, so one
without the mark is handed to it as a 503 (`lib/auth.ts`), and the admin pages stay open. Android's
reminder requests do not know whether the server marks its answers, so they ask about every 401 without
the mark (`ReminderServer.java`).

The proxy can let the check through and refuse the tables (`refusedTables` in `lib/compatibility.ts`).
Then the server gives no rows, so a page goes on waiting for a slow device's own (`serverGivesRows`,
described above), and the app stays offline until a table is answered. A page that has asked for no table
yet hears of the refusal from that question. It notes that, and any other failure, as the table's own
request would, so it says "Offline" too. Rows in answer to it end nothing and are no return of the
server: the table's own request follows, and tells. The first request after a refusal leaves out `live`,
as described next, so the server answers it at once. Not if the table was let through less than 30
seconds before: then the server answers only after 20 seconds while nothing changes. So a request that
is held for two counts as let through as well. That ends "Offline" once no table is refused any more,
unless one fails for another reason, a change waits or the device has no connection. It is no return of
the server, as described next.

**When the server is back.** After each failed try the outbox waits twice as long, up to 78 seconds,
and keeps that count over a reload. The connection returning or the app coming back ends the wait. So
does the server, which can be away while the device keeps its connection (`onServerBack` in
`lib/compatibility.ts`). It is back when it answers the compatibility check after it had not, or when
a table that had failed gets through, as after the database was away and the check still worked. The
tables wait up to 10 seconds between tries, at random, so devices do not all return at once. A check
that hangs takes up to 10 seconds more. The outbox adds no request to a server that is still away.

A table that is up to date asks with `live`, which the server holds for some 20 seconds while nothing
changes. Tried again like that after a failure, it would tell of the return only then. So the first request
after a failure leaves out `live` and asks for what is there now (`canTellOfReturn`, `lib/shapeFetch.ts`),
until this table, another or the check has told of the return. The next is held as usual. For 30 seconds,
or until the outbox goes on to another change, a new failure of that table does not lead to another such
request: if only its live ones failed, each answer would end the wait between tries, and it would be asked
without end. As it is, such a table wakes the outbox every 30 seconds. What a table said while a change
was blocked told the outbox nothing, so those 30 seconds end once none is.

- The outbox is woken once for each return, not once for each table. A table that synced all along
  does not wake it, or a blocked change would be sent over and over while another table keeps failing.
  While a change is blocked, only the check wakes it, as tables can also fail now and then.
- The check wakes it every 30 seconds at most, and so do the tables, or a change that cannot get
  through would be sent each time that a server which comes and goes is back. A return too soon after
  the last counts once that time is over, unless the server is away again by then or, for a return that
  a table told of, any table has failed since. Only a return while changes wait starts the time, and the
  first try of the next change ends it, with any return still held back (`noteFirstTry`). Otherwise an
  earlier return could delay what is sent after an outage. A change kept for a sign-out has not been
  tried yet.
- It does not make the tables try again, for the same reason. The check does that itself, once.
- It does not say that the device is online: a change or a table that gets through does.
- Only the tab with the outbox sends, first what is first in the queue. What a try has sent as the
  server comes back may have left before that, so if the try fails, there is one more at once, also
  when the device could not store that it failed. That goes to the same change, not to the next one,
  and no other request causes it (`sendChange` in `lib/compatibility.ts`). So it
  is when the connection or the app comes back during a try, the check after a refusal included.

**Blocked changes.** A change that something in front of the server refuses stays first in the queue and
holds up the ones after it, and it may never get through: a firewall can take its text for an attack.
The sync indicator then says "Blocked", names the change and lets the user discard it
(`discardBlockedWrite`), which undoes it as a refusal does and sends the rest.

- A proxy whose server is away can refuse a change too, and that change only has to wait. So right after
  such an answer the device makes the compatibility check (`sinceServerIsAway`), and says "Blocked" only if
  that gets through. If it does not, the device is offline. Until it is known, up to ten seconds, the
  indicator goes on as it was. An answer with the server's mark needs no check.
- A tab without the outbox does not try again, so it undoes the change at once and says why.
- Discard goes by the outbox, not by what the indicator says when it is pressed: the change can have been
  sent meanwhile, or wait as offline again. It is discarded if it is still there. A failure is shown in the
  question, or as a toast if the question is gone.

What needs the discarded change goes with it, since the server would refuse it, or would do something
else than its user saw. `planDiscard` (`lib/blockedWrites.ts`) goes through the later changes in order, over
what the server has, with the discarded change and without it. It follows the server's routes:

| Discarded | Goes too | Stays |
| --- | --- | --- |
| A new tracker | Its Bounces, tags and reminders, later edits of any of them, its deletion | Changes to other trackers |
| A new tag | Tags made under it, at any depth, with their edits; its place on trackers; its own deletion | A new tracker that names it, without it. An edited tracker, with the tag it had and the rest of the edit. A tag moved under it, where it was and as it looked. The deletion of its parent |
| A Bounce | Its edits and its Undo | Later Bounces, without what it did to their due dates |
| The Undo or removal of a Bounce | An Undo of that, or the entry would be there twice | Everything else |
| The removal of a reminder | An Undo of that, which is a new reminder set alike, or both would ring | Everything else |
| The deletion of a tracker | Its removal for good, unless it was deleted once more | Its edits |
| The edit, move or deletion of a tag | The color of a later tag that is still taken, or that only a top-level tag has. A move that would put a tag under itself. The deletion of a tag that it was moved out from under | The rest of those changes |
| Any other edit | Nothing | Later edits of the row, over the value from before |

- The question names what goes, up to four changes, before Discard can be pressed. If more needs it by the
  time it is pressed, nothing is discarded and it asks again. What the user did not do themselves, such as
  the due date of another Bounce, is not named.
- A later change goes in part where only a part of it needs the discarded one.
- If the server has the discarded row after all, as when its answer was lost, nothing goes with it.
- What the server would refuse in any case, over what another device did, is left to it, and is reported.
- The device stores all of it in one transaction (`Outbox.rewrite`), so a page that closes in the middle
  sends all of it or none.
- Discard first waits for changes that the device is still storing, for five seconds at most.

**When the device cannot store how a try went**, as when it is full, the outbox goes on. By itself the
library would stop there with no time for its next try, and all that waits would stay until something
else woke it. `keepTrying` (`lib/outboxLeader.ts`) has a failed try repeated after the usual wait, and
the next change sent after one that is done. That one may still be stored, and the next page sends it
again, since only this page knows that it is done. So `FinishedWrites` (`lib/finishedWrites.ts`) takes
changes out in the order they were done, wherever that happens:

- While an older one that is done is still stored, no newer one is taken out or stored in part. The next
  page, or a tab that takes the outbox over, then sends both in order, and the newer one stands. Were
  only the older left, it would undo the newer one on the server.
- A queued change that has changed itself, because the server took a part of it or an older one was undone,
  is stored as it is now once that works again, also without a connection.
- What is left is tried again before each later change of the outbox, and by a timer after 1 second, then
  2 and so on, up to a minute. The timer ends when nothing is left, and does nothing while the account is
  signing out or being counted for that. It never sends anything.
- What is done is not unsent. The page holds a Web Lock named after each one that is left, by which a
  count in any tab leaves it out (`countQueuedWrites`). The browser lets go of it with the page, as the
  next one does send it. Without Web Locks another tab still counts it.
- The console gets one warning until the device can store again.

A blocked change that the user discards leaves the store before anything else, in the same order and with
what needs it, and is then undone at once. If the device cannot take it out, nothing is discarded, and the
user is told to try again.

A change leaves the outbox when the server has it. Its optimistic row stays until Electric
streams the transaction the server named, and the changes after it wait meanwhile, for up to 30
seconds. So the stream also says when the server cannot be reached: a shape request that gets no
answer, or one that is not Electric's, shows the device offline until the stream or a write gets
through again.

**Taken.** The rows of a change the server has taken are not on the device until Electric streams
them and they are saved, which also waits while later changes are in the outbox. Without the change,
a page that opened offline in between would show the rows from before it, and editing a field that
is saved whole, as a tracker's notes are, would put the old text over what the server has. So
`lib/takenWrites.ts` keeps it: one IndexedDB transaction moves it from its `tx:` key in the outbox
to a `taken:` key, with each transaction the server named. It is never sent again. Every page
shows what is there as it opens, over the saved rows and under what is still in the outbox, and so
does a tab that takes the outbox over. A page that stays open goes on showing a change that has not
streamed after the 30 seconds.

A taken change must never cover a newer row. Electric's log of a shape is in the order of commits,
and the device saves its place in the log (`handle` and `offset`) with the rows. This decides it,
with no clock:

- Before a change is sent, it is given a place in its collection's log: the further of what this tab
  has streamed (`lib/shapeLog.ts`) and what any tab has saved. The server's transaction comes after
  it, so all that the device had read by then is older than the change.
- A page that opens shows a change only if the place saved with the rows, read after the rows
  themselves, is in the same log and no further than the change's. If it is further, the rows may
  have the change or a newer one, also when an older build saved them, and the change is dropped.
- All that streams before the change's own transaction is older too, so the change's place moves
  along with the stream until then. The change goes as soon as that transaction streams, or a
  snapshot that includes it, and leaves the device once the rows are saved. A later change of this
  device to the same row ends it too when that one streams.
- A page that finds a change in the store drops it only as it found it: another tab may have moved
  its place along with the rows since.
- Tabs that follow the same change share its record, and each reads the log at its own speed. So a tab
  that has read on compares its place with the one that is kept, for each part of the change
  (`withPlaces`). In one log the later place wins, as the saved rows may be that far along. Two logs
  cannot be compared: there the place in the log of the saved rows wins, as a page that opens can use no
  other. If it is in neither, or the device does not say which log that is, what is kept stays. Any place
  wins over none. All of them are right, so the choice cannot put the change over something newer.
- A record that another tab has dropped does not come back. So a tab that only lost track of a change,
  as one that goes on from rows another tab saved, leaves the record if another tab has kept a place in
  it that its own does not reach (`isFurther`).
- Only the fields the change set are shown, over the row as it is then. Another device may have
  changed the others. A first settings change shows so too over a row that another device made, as
  the server merges it.
- When the stream has gone on for 30 seconds from when it caught up without bringing the
  transaction, the server's rows stand and the change is dropped.

The comparison (`revise` in `lib/localStore.ts`) reads the record in one transaction and writes it in
another, each committed as it is made. A single one would stay open until its page has heard what was
read. A change made in any tab would wait behind it, and be lost if that tab closed while the first was
busy. A Web Lock for each record keeps other tabs out in between. Moving a change out of the outbox does
not take it, and neither does storing a new one. If the account signs out meanwhile, the comparison
fails and the outbox stays deleted. Without Web Locks a browser keeps no rows, and so no taken changes.
The Android app with live reload can lack them too, but is one page.

**A change without a place.** One sent before the device has read anything, as right after signing in,
has no place in the log, and it is not held up for that. The first snapshot settles it: Electric says
which transactions a snapshot has, so the page forgets the change if it is in there, and otherwise
gives it the snapshot's place once that is saved. A log that starts again is read the same way, so a
change made in the old one is not dropped for it. A page that opens and cannot compare the places goes
by the row (`isNewer`):

- One that is not there shows, so that a new tracker does not vanish before the first sync. Had it been
  deleted for good since, it would show until the stream has caught up without it, so offline until the
  next sync. If the transaction is only late, the tracker is off the screen until it streams.
- One that is there stands, since it may be newer, and the change is dropped. That takes rows saved in
  the meantime, by another tab or by a page that closed before it could note the place. An edit can
  then be off the screen until the device syncs.

Earlier builds stored the same null and dropped the change as they opened, so either can read what the
other left.

**A change whose answer was lost** is sent again, and the server finds that it has it. It names the
transaction that left the row so (`appliedTxid`, beside the null `txid`), and the device keeps the
change as taken until that one streams. This is so for each new row, an Undo of a Bounce and a Snooze
from an Android notification.
What that transaction made may have streamed before the second answer came, with something newer after
it, so such a change counts from an earlier place:

- The outbox keeps with each write how far its collections' logs had been read as it was made
  (`places` in its metadata). The change shows only over rows from before that. It has no place for a
  collection whose rows the device had not given yet, or that had not synced once.
- If this page started with rows from further along, it is not kept, and the rows stand. They may have
  it, and Electric would not say so again. For a change without a place that is any rows at all. A page
  that reads the log from its start hears of every transaction, and keeps it.
- Nothing waits for that transaction to stream, or the changes behind it would.
- What the change did to other rows of its collection, as a backdated Bounce does to the next one's
  `dueOn`, is kept only with an Undo. The transaction of a row can be later than that, and another
  device may have changed those rows in between.

The transaction is Postgres's `xmin` of the row (`alreadyApplied` in the server's `lib/txid.ts`). It
may be a later write to the same row, which has the change in it. For an Undo it is that of the
tombstone, which is written with the removal and never again. Freezing a row keeps it. After a restore
it is the restore's, which empties the tables, so Electric starts a new log, whose snapshot has it.
A repeated edit needs none of this: it is written again, and names a new transaction.

An older server sends no `appliedTxid`, and the change is then not kept, as before. An older app
ignores it, and `places` too. A change that an older app queued has no `places`: it is sent as it is,
and if its answer was lost it counts as one without a place. None of this needs a higher protocol version.

Nothing can be edited before that: a page that finds taken changes opens only once the device has
given their rows, however slow it is, or the server has answered instead. Only a database that has
answered nothing for 10 seconds ends the wait. The page then opens without those rows, and shows the
changes if the database answers after all.

Electric sends its changes late now and then: Postgres can miss the wakeup for a commit and hold back
all that follows for up to 20 seconds on a quiet server. The server watches for that and wakes it
(`db/walNudge.ts`), but one from before that does not. So the two limits after which a change is no
longer waited for, `SYNC_WAIT_MS` and `GIVE_UP_MS`, stay well above that.

Signing out deletes taken changes with the outbox, and does not count them as unsent. A tab that
still waits for an answer then keeps nothing, and one whose outbox was deleted does not open it
again, which would make it anew. A change that cannot be moved leaves the outbox all the
same. The tabs without the outbox keep the changes they send in the same place. An older build
neither shows nor sends what is under `taken:`, though it counts it as unsent when signing out.

**Older changes under newer ones.** TanStack DB shows a queued change as the whole row it was made
on, and the outbox stores it so. One made before the page had read an older change to another field
of the row would hide that one: a tab that takes the outbox over and is edited at once has not seen
what the closed tab left. Once the older changes and the taken ones are read, `showThroughNewer`
(`lib/collections.ts`) copies the fields they set into the rows of the newer changes, except those a
newer one set itself or that are sent with them, and stores the newer ones again. So the older change
still shows when it has synced and a page opens with only the newer one in the outbox. A row that an
older change deletes stays off the screen: a later edit does not bring it back.

What a change sends stays the same: a copied field is never sent. When a change fails for good, as
one the server refuses does, the later ones to its rows get back what it had replaced, on the screen
and in the outbox, before it leaves the outbox: what an older change set, or else what the server has
now. They would otherwise go on showing what the server
does not have. A change that has been taken is not stored again, or it would be sent again.

A write whose first changes the server takes before a later one fails is split. What was taken
leaves it and is kept as a taken change of its own, so a retry sends only the rest, and a refusal of
the rest does not undo it. It also leaves the lists the collections show, or what streams later to
those rows would stay hidden until the rest is through.

The older changes show in the order the server gets them: over what this tab sent without the outbox
before it took over, and under what it queued behind them.

**Tabs.** One tab per account keeps the outbox (`lib/outboxLeader.ts`), and the next in line takes
it over when that one closes, and reads what was left in it before it sends anything new. It waits
10 seconds first, so that a tab which only reloads has its outbox back: what a tab left unsent when
it closed goes out that much later, unless a page opened meanwhile takes the outbox at once. So does
a waiting tab with a change of its own, which is queued behind what was left: sent straight away it
would be undone by the older changes that follow. The other tabs in line hold the lock for an
instant each, so it tries a few times before it takes one of them for the tab that has the outbox. A
tab that was only reloading then comes back without the outbox. When what was left cannot be read, the
reading is tried again once the connection returns, the app comes back or there is a new write,
which is refused rather than sent ahead of it if that fails too. A page that opens over an outbox it
cannot read does the same. The other tabs send straight away and need a connection. A write that
one of them could not send is reported as such, also when that tab has taken the outbox over by the
time it fails. In the browser, tabs that start at once use
the SQLite database one after another, because the file changes hands slowly (`startInTurn` in
`lib/localStore.ts`).

**Android.** The app is one page, so it needs no Web Locks and no tabs take turns. Native
connections outlive the page that opened them: `nativeConnections` is the page's only
`SQLiteConnection`. It first rolls back a transaction that an earlier page left half done, then
closes that page's connections with its one consistency check: a connection closed in the middle of
a transaction keeps the database locked until the app's process ends. `NativeOnlineDetector` asks
the OS for the connection.
A bundled build serves the page from `https://localhost` and sends requests to the server's own
origin. Live reload serves it from the stack's `http://` address, which has Web Locks only when
it is `localhost`; the native driver does not use them.

**Accounts.** A page belongs to one account. Its database, its outbox and its lock are named
after the user id, and its requests carry that account's token and no cookie. Signing out marks
the account as leaving, so nothing is written for it any more and no tab saves its session again
from an answer that arrives meanwhile, then deletes its data (`lib/localData.ts`). The server gets 5
seconds in all to stop the account's notifications and end its session. The request for the second
is sent all the same, and outlives the page. If the first did not work, the browser gets up to a second
more to drop its subscription.

While the account is marked, no change of it leaves the device either, as its user agreed to lose
those. Many things wake the outbox: its own next try, the connection or the server returning, the tab
that had it closing, the change before getting through. So it is one place that keeps them:
`sendUnlessHeld` (`lib/collections.ts`), before each request, and once more after the compatibility
check, which can take ten seconds. A change that is kept waits there. It has not failed, so it stays on
the screen and in its place in the queue. It goes at once when the mark is gone, because the account
signed in again or its sign-out failed before anything was deleted (`lib/signOutMark.ts`). If another tab's
sign-out did delete the outbox, what this page still has from before that is never sent, also when the
account is back, and it does not ask before it closes. A request that has already left cannot be called back: the server may still take that one
change.

**Counted again.** The question before a sign-out says how many unsent changes it deletes, but another
tab can save one while it is open. So once it is confirmed they are counted again, after no tab can
save any more (`countHeld` in `lib/signOutMark.ts`). With no more than the user agreed to, the sign-out
goes on. With more, or if they cannot be counted, nothing has happened yet and the user is asked again.

- The account's mark says `counting` meanwhile, which holds its changes as signing out does. Nobody
  finishes such a count for a sign-out: if its tab closes, the next page and the open tabs keep the account,
  and take the mark off after two to three seconds. While it asks again there is no mark.
- A mark can take up to a second to reach another tab. So each tab holds a shared Web Lock while it can
  save (`tellWhenHeld`). It lets go once it has heard of the mark and stored what it was saving, and the
  count waits for that: a few milliseconds, or a second at most for a tab that does not answer. A tab
  can be as late to hear that a count is over, so the next count in the same tab begins a second after
  the last one at the earliest.
- What is left: a change of a tab that has still not heard of the mark after that second, or, in a
  browser without Web Locks, one saved in the moment before the mark arrives. And one that a tab without
  the outbox is still sending after a second, which is in no queue to count. Changes are counted, not
  told apart: when one was sent and another made, the number is the same and nobody is asked.
- A page that loads just after a tab closed during a count refuses changes until it takes the mark off:
  two to three seconds, or about twelve without Web Locks. Taking it off sooner could undo a sign-out
  that was confirmed in another tab.

A sign-out that was cut short, as when its tab was closed midway, is finished rather than dropped: its
user asked for it, and agreed to lose what was not sent. The mark stays until then, so nothing that
came later is queued, and nothing is deleted that the user was not asked about.

- The next page to load finishes it before it opens anything (`finishSignOuts`). So it does one whose
  database did not close within 5 seconds, or on Android was not deleted by then, which holds up no
  sign-out.
- A tab that is still open on the account does so too (`followAccountChanges` in `lib/accounts.ts`),
  as it would otherwise refuse every change until it was reloaded. The tab signing out holds a Web
  Lock, which the browser frees with the tab, and the open one looks for that every second, for 20
  seconds: after that the other tab is stuck. Without Web Locks it waits 10 seconds. It signs out in
  full, asking the server again, and then leaves the account as it does after any sign-out in another
  tab: once it holds no unsaved form. Signing in again meanwhile calls it off, and the tab loads again:
  the sign-out may have deleted its outbox already.
- A tab that still holds an unsaved form when the account is signed out and in again elsewhere loads
  again once the form is closed: its outbox was deleted, so it could keep no more changes.
- The browser can take a moment to let go of a closed tab's files, and nothing can delete them until
  then. So a page that starts tries again after 0.1, 0.4 and 1.5 seconds (`deleteOnceFree` in
  `lib/localData.ts`), only for a database that is in use, and without holding up the start. Signing
  out an account that is not showing does the same, as no page loads after it. Each try takes the
  account's lock and checks that it has not signed in again. After the last one, the next page to load
  deletes what is left.
- While a database file cannot be deleted, its journals stay too: the account may sign in again and
  need them. A journal that is stuck by itself holds up nothing else.

**A stuck tab holds nobody up for good.** An account can sign in again in one tab while another still
deletes its data. Both take the account's lock (`withAccountStorage`), so the sign-in waits
(`storeSession` in `lib/signOutMark.ts`), and its button says "Finishing sign-out…" meanwhile. After 20
seconds, longer than a sign-out takes, it takes the lock over (`withLock`). So does whoever else waits
for it, as a page that starts does, and nobody waits for the same tab twice. With several in line, one
can lose the lock that has only just taken it over. So the lock alone protects nothing:

- The sign-in takes the mark off first and stores the new session a second later. A tab that is late to
  hear of it can only delete what is old. The sign-in's own tab may have slept in that second, so it
  asks for the Web Lock described next before it adds the session to the list of accounts, or it could
  write an old list over a newer one.
- Whoever deletes looks for the mark before each step (`stillMarked`), and deletes nothing more once it is
  gone: no file, outbox, preference, notification or session. If its last look is more than two seconds
  old, the tab may just have woken up, so it first gives other tabs' changes a second to arrive. That
  makes a sign-out a second longer when the server is slow to answer. The browser can be late with every
  timer of a hidden tab, so it waits three times at most. If more than a second has passed since its last
  look, or since its last wait began, a new session can be stored by now. So it also asks the browser for
  a Web Lock before it looks (`hearOthers`): a timer that is overdue as a tab wakes can run before the tab
  hears of what others did, and the answer comes after that. Without Web Locks it cannot ask, and can
  still go by the old mark.
- The browser's subscription is dropped by the same rule, after the wait for the service worker
  (`dropPushSubscription` in `lib/push.ts`). It is one for all accounts: one that has really left is
  enough to drop it, and the others get it back when the app next starts. One that another tab has
  renewed meanwhile, without the account that left, stays.
- The same goes for a sign-out that has yet to delete anything, as while it asks the server. The sign-in
  calls it off. The old session still ends on the server, and changes that were not deleted yet are sent.
- A tab that has closed its database gives up its turn to save too (`inTurn` in `lib/localStore.ts`), even
  in the middle of a read, which then never ends, and also if closing failed: its worker has ended by
  then. The new session would otherwise wait for that collection until the stuck tab is closed.
- A sign-out that is done leaves its mark, but has forgotten the account, and its tab has let go of its
  other lock (`signOutLock`). Then the sign-in waits for nothing. Without Web Locks nothing says whether
  another tab deletes, so it waits a second whenever there is a mark.
- A count of the unsent changes that was stuck, or a sign-out that was in line while the account signed in
  again, asks its user again. Nobody agreed to lose anything of the new session.
- What is left: a step that a stuck tab had already begun cannot be called back. If the page that signs in
  closes within that second, it has not signed in, and what the sign-out had yet to delete stays until the
  account signs out again. A tab that is stuck while it changes the notifications of this browser keeps
  other tabs from changing them until it is closed (`inTurn` in `lib/push.ts`).

**The service worker** (`src/sw.ts`) caches the app's files, never an answer of the API. Requests to
`/api` and `/build.json` go past it (`addRoutes`). To let a new build take over, Chromium stops the
old worker, and a request that reaches it in that moment starts it again. The new one then stays
`installed`, and the page says "The app update took too long. Try again."

Known limits:

- An edit whose answer was lost is sent again, and counts as arriving then: it wins over one that
  another device made in between. A create sent again after another device deleted the row brings
  the row back. The server keeps no list of changes it has seen.
- A row can name another that is gone: a tracker's primary tag that was just deleted, or a
  completion whose tracker was. Each shape streams on its own, too. Readers take it for none.
- A page in the background streams nothing, so it does not notice that the server is back. If it has the
  outbox, what waits there goes out at the outbox's own next try, or when the page is shown.
- A change that needs a discarded one, and is made in the moment that the device stores the discard, is
  sent and refused, which is reported. A page that closes just after that moment can go on showing the
  discarded value of an edited row until the later edits of the row have synced. It is not sent.
- A second tab's changes are not ordered with those the first has queued. What needs a discarded change
  is looked for in this tab's queue alone: the other tab sent its own already.
- A change can overwrite what another device saved since this one last synced: the last write wins
  ([ADR 0004](decisions/0004-completions-and-conflicts.md)). For notes that is the whole text, and
  no history keeps it.
- A page that closes after the server took a change, but before it could move it out of the outbox,
  leaves it to be sent again. So does one on a device whose storage fails until the page closes. That
  puts an edit over what another device, or a tab without the outbox, saved since, and brings back a new
  row that one deleted. This device's own later changes are sent again after it.
- A delete that was sent again and that the server had already names no transaction to wait for, as no
  row is left to tell it: that of a tag, a tag on a tracker, a reminder or, for good, a tracker. It is
  not kept as taken, so what was deleted shows again if the page opens offline before it has synced.
  An Undo of a Bounce is kept. The same limit holds for changes the server makes in other
  collections than the one written to, such as the assignments of a deleted tag.
- A new row whose answer was lost is not kept either on a page that started with rows from after it
  was made, as when another tab saved more meanwhile. It shows again once it streams.
- An update can still fail to take over in Chromium when another tab loads one of the app's own files
  in the few milliseconds in which the old service worker stops. Reloading the page helps, pressing
  "Reload to update" again does not. Nothing is lost.
- Without IndexedDB or a database for the rows, nothing taken is kept over a reload.
- A taken change that several tabs follow can be off the screen, or show its older text, on a page that
  opens offline, until the device syncs. That takes a tab that still runs a build from before places were
  compared, a page that opened between another tab's save of the rows and of the place and dropped the
  change, or a tab that closed while a busy one had the record's lock.
- A queued change hides what other devices, or tabs that sent theirs without the outbox, did to the
  other fields of its row, until it is sent. An edit left alone in the outbox when the page opens
  even shows a row that has been deleted since, until the server answers that it is gone.
- Two tabs that each make the user's first settings change show only one of them while they are
  queued: each is a whole new row on the device, though the server merges them.
- A taken change whose own transaction never streams shows over what other devices change, for up to
  half a minute. No request answers with one: Electric (measured on 1.8.1) streams every `UPDATE` in a
  shape whose filter has a subquery, also one that changes nothing, and `user_settings`, which has
  none, always changes `updated_at`. An Electric upgrade, or a change to a shape's filter, must pass
  `e2e/sync-taken.spec.ts`.
- If a database that was silent for 10 seconds answers after all, its rows show a moment before the
  taken changes do. An edit begun in that moment starts from the older text.

## Add a collection

1. **Row.** In `packages/shared`, add the row's Zod schema with `idSchema` for ids and
   `timestampSchema` for the server's times, and the create and update schemas derived from it. The
   update schema is partial, `strict` and refuses an empty change, and a part of fields that travel
   as one. Neither has a `homeId`.
2. **Table.** Add it to `apps/server/src/db/schema.ts` with the primary key `(homeId, id)`, so an
   id another home uses is neither blocked nor given away, and an `updatedAt` with `$onUpdate`.
   Run `./scripts/dev.sh generate` and commit what it writes. One branch at a time may do this.
3. **Writes.** Every 4xx to a write has an `error` in a JSON body, or the device takes it for a
   proxy's and never drops the change: add the route to `writeRefusals.integration.test.ts`. Add
   `routes/<name>.ts` behind `requireHome`, and mount it in `app.ts`, or under its
   parent as completions are under `/trackers/:trackerId`. Every query
   filters on `c.get('homeId')`. Return `currentTxid(tx)` from inside the transaction. A create
   that finds its id answers `alreadyApplied`, and a delete that finds nothing `{ txid: null }`; an
   edit that finds nothing answers 404. An edit writes only the fields it was sent, and touches the row even when
   they are what it had: a device sends an edit again when its answer was lost, and keeps it only by
   a transaction that it can wait for. Without an `updatedAt`, as completions are, it sets a field to
   the value it has. Electric streams that where the shape's filter has a subquery.
4. **Shape.** Add it to `SHAPES` with an explicit column list and the membership filter. Include
   every key column, which Electric names rows by, and `updated_at`, so that such an edit streams.
5. **Collection.** In `lib/collections.ts`, add it with `schemaVersion` 1, its key in
   `writableCollections` and its requests in `writers`. Build requests in `lib/writeRequests.ts`
   from the mutation's fields alone: the outbox keeps nothing else of it, so what a request needs
   besides the row's own columns is an optional field of the device's row (`restores`). If a row names
   one of another collection, say in `lib/blockedWrites.ts` what becomes of it when that one is discarded.
6. **Operations.** Add `lib/<name>.ts` with functions that call `write()`, as `lib/tags.ts`
   does, with ids from `uuidv7()`. Make one change per `write()` where you can: changes in one
   `write()` are sent as separate requests, and when one is refused the device undoes it and those
   after it, not what the server has taken by then.
   A change the server makes by itself, such as another completion's new `dueOn`, belongs in the
   `write()` that causes it. It is shown at once, and its request is null, so nothing is sent.
7. **Tests.** Add the collection to `sync.integration.test.ts` (isolation), its routes to a suite
   like `trackers.integration.test.ts` (replay, races, last write wins), its requests to
   `writeRequests.test.ts` and `collections.test.ts`, its shape to `sync-api.spec.ts`, and edit it
   offline in an E2E spec. `expectAgreement` waits until a page shows what the server has.

Import `lib/collections` only from components the router loads lazily, never from a route's
`beforeLoad`, `main.tsx` or the sign-in page. Loading it opens the account's data.

## Change a collection

- Changing the columns a shape syncs needs a higher `schemaVersion`. Devices then drop their copy
  of that collection and sync it again. Queued writes are kept apart and are still sent.
- A queued write outlives updates of the app. Never rename a collection's `id` or its key in
  `writableCollections`, and keep the request builders able to read rows of the shape an earlier
  version queued: a change they cannot read is dropped, with a notice.
- A request or an answer that older clients cannot use needs a higher protocol version
  (`packages/shared/src/protocol.ts`).
- Collections sync eagerly, and fetch through `shapeLogs.fetchFor` (`shapeOptions`). `saveInOrder` in
  `lib/localStore.ts` counts on both.

## Test it

- `shapeLog.test.ts` and `sharedDatabase.test.ts` cover that no offset is saved ahead of its rows,
  with the real persistence package on one SQLite database.
- `shapeLog.test.ts` and `e2e/start-from-saved.spec.ts` cover that a start asks only for what has changed,
  and that the rows of a home go once its user no longer belongs to it. The second takes the user out in
  the database, since nothing in the app does.
- `takenWrites.test.ts` and `e2e/sync-taken.spec.ts` cover what the server has and the device does
  not, and that it never covers anything newer. `outboxDatabase.test.ts` and
  `e2e/sync-taken-tabs.spec.ts` cover several tabs that follow the same change.
- `replays.integration.test.ts` and `e2e/sync-lost-answer.spec.ts` cover changes whose answer was
  lost, and that what the server names for them streams.
- `e2e/sync-return.spec.ts` covers a server that is away for so long that the outbox waits, and comes
  back without an `online` event, also during a sign-out, one whose database alone is away, with the
  tables' requests held as in production, and one that fails on a change while a table
  fails now and then, or while it comes and goes itself. It also covers what waits while an account
  signs out, and that it is sent if the account stays.
- `e2e/sync-accounts.spec.ts` covers signing out with several tabs and accounts: what it warns of and
  deletes, a change that another tab saves meanwhile, and a tab that closes midway. `e2e/accounts.spec.ts`
  covers signing in again while a tab is stuck signing out.
- `blockedWrites.test.ts` has a test for each row of the table of what goes with a discarded change.
- `e2e/blocked-changes.spec.ts` covers answers that are not the server's, with the server there and away,
  and discarding, also with a reload in the middle and a second tab. A test that fakes one of the
  server's own refusals sends `OWN_ANSWER` (`e2e/helpers.ts`) with it.
- `e2e/sync*.spec.ts` and `trackers.spec.ts` drive the development stack. It has no service worker,
  so they cut off `/api` and leave the app's files reachable. `disconnect` keeps its route once
  it reconnects: removing a route turns Chromium's request interception off, which strands the
  requests of a page that is loading.
- `./scripts/dev.sh production-smoke` also runs `scripts/production-offline.mjs` against the
  production image: opening offline, queueing, a lost answer, an update and the content security
  policy, over HTTP/2 with a certificate made by `openssl`. Add `E2E_FIREFOX=1` to run it in
  Firefox too. Give each new wait a limit with `within` or `until`
  (`scripts/production-waits.ts`): `page.evaluate` has none, and `navigator.serviceWorker.ready`
  never settles when the worker fails to install. A step that fails prints the worker's state and
  the browser's failed requests. When another stack changes the host's network while the app
  first loads, the page is opened again, at most twice.
- Browsers give OPFS, Web Locks and service workers only to `https://` and `localhost`. On a
  stack's other addresses rows are kept in memory, a lone tab takes about ten seconds to get the
  outbox, and the app does not open offline. Use `http://localhost:<port>` to try those.
- Over HTTP, development polls shapes once a second, because long polls would use up the
  browser's six connections to the server. Production holds them open, so serve it over HTTP/2:
  over HTTP/1.1 the seven shapes leave no connection, and a write waits up to 20 seconds for one.
