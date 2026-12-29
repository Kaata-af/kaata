# Working without internet

Status, 2026-12-27: steps 1 to 5 of "Order" are built. On the web they are behind a
switch that is off. The rest is a plan. This covers the web workspace and the parts of
the phone app that still need internet, hawala first.

To try it in one browser, open `/app?offline=on`. `/app?offline=off` ends it and
deletes the saved copies there. Work that is not sent stays, and is still sent.

## What people should notice

- The page opens at once with the last saved copy, also with no internet.
- Saving a tally, sale, hawala or product never waits for the internet. The new
  balance shows immediately.
- Work that has not reached the server says so, on the row and in one place for
  the whole account. Nothing disappears silently.
- If the server refuses something later, the person sees what, why, and what
  they can do. The refused amount no longer counts in the balance.

## What still needs internet, and says so

- Signing in, members and invitations, connecting, joining or closing a shared
  account, making a public bill link, paying for Gold, uploading a photo or voice
  note, fresh exchange rates, deleting or restoring a whole kaata, and settings
  that belong to the whole kaata.
- Correcting or cancelling a hawala the server already has. A hawala that was
  never sent can be changed or removed on the device.
- Members with a restricted view (own entries only, hidden totals, hidden
  members). `docs/role-visibility.md` promises the owner that they need internet,
  so they get no saved copy and no queue.

## Decision: the browser's own storage, not Turso

The workspace already holds a ledger as one object in memory, and the server
already accepts work that arrives late. IndexedDB needs no download and no second
sync protocol. SQLite or Turso in WebAssembly adds more than a megabyte to a page
people open on slow connections, and would still need the queue below.

## Rules that keep the money right

These hold for the web and for hawala on the phone. Each one comes from a way the
first version could have lost or doubled an amount.

1. **A request that was sent once is never signed again.** The server recognises
   a repeat only if the clock, device, key and signature are identical
   (`creditDuplicateMatches`). The same id with a new signature is answered as
   `credit_limit_exceeded`, although the money was saved.
   A repeat may be days old, though. Before it goes again, the page downloads the
   ledger, marks it as sent if it is there, and refuses it if the row changed or
   its account was settled since. Otherwise a late delete would win over a newer
   correction, and a late tally would land inside a settled period.
2. **An answer we did not get is "uncertain", never "refused".** Only the answers
   listed under "Refused" below take an amount out of a balance.
3. **Before an uncertain item is shown as refused, look for its id** in a fresh
   ledger, journal or list. If it is there, it was saved.
4. **Checks and clocks belong to the moment of sending.** An entry recorded at
   ten, sent at twelve, must not fall into a period that was settled at eleven.
5. **A sent item stays on screen until a download that started after its answer
   has been saved.** Counting on `server_seq` does not work: repeats, cash-only
   hawalas, stock and sales have none.
6. **Sending again after a refusal is new work with new ids.** The server keeps a
   refused id refused for good. The new item and the end of the old one are one
   transaction, or a closed page leaves both and the amount counts twice.
7. **A date from a wrong clock is corrected, never refused.** Work saved while the
   clock was ahead is dated "now" when it is sent.

### Which answers mean what

| Answer                                                                                                                                 | Meaning                                                                            |
| -------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Network error, 408, 409, 426, 429, 5xx, no error code of ours                                                                          | keep, try again with growing pauses                                                |
| 401                                                                                                                                    | keep, and ask to sign in again                                                     |
| `future_hlc`, `transfer_customer_pending`, and any reason this page does not know                                                      | keep. The server stored nothing, so the same ids are signed again next time        |
| `vault_archived`, `membership_unverified`, a browser that could not be registered                                                      | keep, and send nothing else for that kaata in this round. Other kaatas go on       |
| `tally_missing` for stock while its tally is unsent                                                                                    | keep, wait for the tally                                                           |
| `person_changed`, `settlement_changed`                                                                                                 | download, compare what the person reviewed, build again; refuse only if it differs |
| `not_member`, `vault_unknown`, `visibility_restricted`, `device_removed`                                                               | refused, or "may have been saved" for an item that was sent before                 |
| The reasons in `FINAL_REFUSAL`, for example `credit_limit_exceeded` and `insufficient_role`, and validation errors for a first attempt | refused                                                                            |
| `invalid_transaction` for a sale with a typed purchase cost or exchange rate, and no word that the server supports that field          | keep. An older server answered during a deployment                                 |

An item that is kept shows its reason in the list, and the person can remove it.

After 426 the page asks for a reload. A list of 30 unsent items must never turn
into 30 refusals because the server was updated.

## Web

### Saved copy

One IndexedDB database per account (`web-store.ts`, `web-copies.ts`): vault list,
profile, Gold state with its end date, and the last ledger answer per kaata with
its ETag, the credit limits, the slip settings, and the exchange rates for whoever
switched them on. The long lists (hawalas, sales, stock and cash book) are kept row
by row with their cursor (`web-feeds.ts`, `use-feed.ts`). A shared account is one
copy per period.

- Reads show the saved copy first and then ask the server.
- The ledger answer gets an ETag, a hash of its body. An unchanged ledger costs a
  `304` instead of a full download every 30 seconds.
- A copy is used only for the same account and the same seat (`webBookScope`).
- An answer that took long never replaces a newer copy of another tab.
- A deleted kaata stays readable for its owner only.
- The copies of a kaata go when a successful list no longer contains it, when the
  seat becomes restricted, and on `not_member`, `vault_unknown`, `vault_archived`,
  `visibility_restricted` and `device_removed`. Any other 403, for example because
  Gold ended, clears only the rows it was about.
- Somebody who is not the owner can open a saved copy for 14 days after the last
  successful check. This limits what a removed member can still read.
- Without IndexedDB, or when it is full, the page works as it does today, online
  only.

### Outbox

An item (`OutboxItem` in `web-outbox.ts`) holds what the person did, as plain data
(`WebOperation` in `web-operations.ts`). It holds no signature and no event clock
until it is sent.

- **Ids** are not stored. Each one is `uuidv5(item.id, name)`, so building the
  item again gives the same ids. Event ids also contain the attempt.
- **States:** `waiting`, `uncertain` (sent, no answer yet), `sent`, `refused`.
- **`needs` and `provides`** say which earlier items must arrive first. An item
  that has to wait holds back only what needs it and other work for the same
  customers.
- **`about`** keeps names and amounts for the "Not sent" list, which also shows
  items of a kaata that is not open.

1. **Save.** Prepare the signing key first and refuse in the form if this browser
   cannot sign, as today. Under a short lock, check the operation against the
   ledger the person sees, give it its ids and write the item with
   `durability: "strict"`. Only then close the form.
2. **Show.** `projectOutbox(ledger, items)` is a pure function. It runs the same build
   step as sending and lays the result over the saved ledger. An item whose entry
   is already in the ledger adds nothing. An edit or delete applies only while
   the row still has the version that the person saw.
3. **Send.** One tab holds a second lock, taken with `ifAvailable`. No save ever
   waits for it. At the start it downloads the ledger once and lays its own
   accepted items over it. For each item it runs today's build step on that
   ledger, with the clock at now and `recorded_at_ms` after the last settlement
   and link. It signs, stores the exact request, then sends.
4. **Lost answer.** The item is `uncertain` and the stored request goes again,
   unchanged, also after a new sign-in. Events and transfers of another device of
   the same account are accepted; only `device_id` around them changes. A hawala
   must come from the device that signed it, so after a new sign-in it is looked
   up in the journal and signed again only if it is absent.
5. **Confirmed.** The item is `sent` and leaves by rule 5 above: the page notes
   which items are `sent` when a download starts, and drops exactly those after
   the copy is saved. Another tab keeps showing them until its own download.
   Sales, stock and cash book rows go into the saved list with the answer.
6. **Refused.** It stops counting, and items that need it stop as well. The
   others continue. It stays in the "Not sent" list until the person records it
   again (new ids, dependants pointed to them, old item removed, all in one
   transaction) or deletes it. If the ledger shows it after all, it leaves by
   itself and cannot be recorded again.

Unsent items are never changed in place. An edit or delete of an unsent tally is a
later item. If the first one is refused, the later ones are refused with
`needs_earlier`.

A build that fails because the kaata moved on (`person_changed`,
`settlement_changed`) starts over, at most three times. The new attempt has new
event ids, and later items that name the old ones follow.

While online, saving waits up to four seconds for the answer, so that a credit
limit or permission refusal still appears in the form.

### Rules for single operations

- **Edit and delete a tally:** if the row changed, was settled or was deleted in
  the meantime, refuse and show both versions. The server does not check this by
  itself, and a late delete would win over a newer correction.
- **Settle and archive:** compare the reviewed balance with the fresh one. If
  they differ, refuse with "the balance changed".
- **New tally, transfer or hawala:** refuse only if the customer is gone,
  archived or now shared. A changed name, phone or balance is no reason.
- **Sales, stock, cash book:** see their own section below.
- **Tally with products:** the stock change is an item of its own and needs the
  tally. If only the products are refused, the tally stays saved.
- **Refused after an uncertain try:** one more look in a fresh ledger, by id,
  before the amount leaves the balance. If access ended meanwhile, nobody can
  look, and the list says that it may have been saved.
- **A clock that is more than 48 hours ahead** holds everything until it is
  corrected. The item is then signed again, because the server never kept it.
- **Private note:** compared by its event id. The clock is compared only for
  notes from before event ids were kept.
- **A public bill, a balance check and sharing an account** wait until nothing
  about that customer is unsent.
- **Photos and voice notes** need internet. The form says so before it saves.
- **Credit limit:** checked against the shown balance, with a warning. As on
  phones, a clerk's tally for a customer with a known hard limit waits and does
  not count until the server accepts it (`docs/customer-credit-limits.md`). An
  editor's too, if the limit says so. The page keeps a copy of the limits for
  them, and the customer shows a clock.
- **An unconfirmed save from before the outbox** blocks new work until it is
  confirmed. It is on no list, so people would record it a second time.
- **Shared account:** see its own section below.

### Signing out and sessions that end

- Signing out always works, also offline. It asks first if work is unsent and
  names the number, with "Send now" as the main button. The count and the end of
  the session are one transaction, so no tab can save something in between. Then
  it erases the database, key and session here.
- With the switch on, only the server ends a session, never this computer's clock
  (`sessionClock` in `web-auth.ts`). Nobody can sign in without internet, and a
  clock can be wrong, so the books stay open and new work waits. Once there is
  internet the server answers 401 if the session is really over.
- Without internet the server is told as soon as the page is online again. The
  credential stays only in the memory of the page until then.
- A 401 from the server deletes the copies and keeps the outbox. It continues
  after the same person signs in again. Another account never sees or sends it.

### Several tabs

- Every tab closes its database connection on `versionchange` and says "reload to
  continue", so an old tab cannot block an upgrade or a sign-out.
- Every write checks in the same transaction that the session is still the same.
- When the page opens, copies that belong to no current session are deleted.

### Opening without internet

`/app-sw.js` with scope `/app` keeps the opening page and the files it needs. The
source is `src/app-sw.js`. `src/prerender.tsx` writes the version and the file list
into it at the end of the build (`src/app-files.ts`), and `src/lib/app-worker.ts` is
the page's side. The files are about 1.6 MB to download, and only what changed
is downloaded again.

- The page and its files are one version. It is installed only if every file
  answers 200 with the right content type, and the page names that version. The
  saved page opens first, and the browser's own check at every visit brings the
  next version. The version also covers the `Caddyfile`, because the page is kept
  with its headers.
- `/assets/*` answers 404 for a missing file, never a page that a browser would keep
  as that script for a year.
- It handles only page openings under `/app`, `/assets/*` and the logo. Google's
  script, API requests, the admin site, `kaata.af` itself and links under `/v`,
  `/t`, `/u` and `/go` pass by untouched. So without internet people open Kaata
  with a bookmark of `/app` or the icon, not with `kaata.af`.
- `/app/checkout-from-app` passes by as well. The phone app opens it with a code that
  works for a moment, so it needs internet, and the page must not load twice.
- It also keeps every part of the workspace and the sign-in page that loads later.
  Without them, signing out offline shows "Kaata couldn't open".
- **New versions.** Opening Kaata switches to the version that was downloaded during
  the last visit, before anything is on the screen (`openNewestVersion`). A tab
  that stays open says "A new version of Kaata is ready" after an hour, and never
  reloads by itself. Several updates on one day would otherwise be several
  notices. "Reload" buttons use `reloadNewest`: a plain reload shows the saved page
  again.
- **No room for two versions.** The worker tells the page ("full"), and "Reload" then
  removes the old version and opens the page from the server. Otherwise the old page
  would open forever.
- **Old tabs.** A tab holds a browser lock with the name of its version while it is
  open. A newer worker deletes only the files of versions without a lock.
- **A part whose file is gone** (after an update, in a browser without the worker)
  says so in its own place, and an open form stays (`LaterPart`). The automatic
  reload (`vite:preloadError`) runs only when nobody is writing.
- **People can now use an old page for weeks.** The server must keep answering the
  requests of older pages, as it does for older apps. 426 with "Reload" is the way
  to end that for one request.
- A manifest makes the workspace installable, which covers the desktop icon. The
  page adds it only with the switch on.
- The page asks the browser to keep its storage when work stays unsent. Safari, and
  every browser on an iPhone, deletes a website's storage after seven days without
  a visit, unless it was added to the home screen. There the notice about unsent
  work says so.

## Hawala

- **New hawala:** saved with its linked entries as one item. Both balances move at
  once and roll back together if refused.
- **Number:** the next number is counted from the saved journal plus the outbox.
  The slip may already be in the customer's hand, so the number must survive. A
  request that was not answered in the form carries `offline: true`, and the
  server then accepts a number already used in that direction. Both rows say
  "used twice". This is a new check over current numbers of hawalas that are not
  cancelled; `hawalaNumberUsed` answers a different question. The money never
  waits for it.
- **Unsent hawala:** can be changed or removed on the device and keeps its number.
- **Cash-only hawala:** makes no ledger event, so everything that asks "is
  anything unsent?" must look in the outbox too.

### Server, first and compatible with today's apps

1. Accept `offline` beside `hawala`, outside the stored data and the repeat check.
   No app may send it before the server knows it, because unknown fields are
   refused.
2. Answer a repeat of a saved hawala before checking permission. A clerk whose
   access was taken away must still learn that the hawala was saved.
3. Return `mutation_id` in the hawala history.
4. For stock, sales and cash book, look for the same `mutation_id` in older
   revisions before answering 409.
5. Say why a hawala without tallies was refused. It has no event to reject, so the
   409 carries `transfer_customer_pending` or `transfer_requires_private_accounts`
   instead of `hawala_conflict`.
6. ETag and `If-None-Match` for `GET /v1/sync/ledger`. The restricted view has the
   current time in its body and is left out.

### Phone

Built. The code is in `lib/hawala-queue.ts` (the rows) and `lib/hawala-sync.ts`
(download, sign, send), the screens are `HawalaPage.tsx` and `HawalaSheet.tsx`.

- **Tables** (migration 069): `hawala_journal` is what the server sent last,
  `hawala_outbox` is what waits. Unsent rows never go into the journal or into
  `book_hawala_cash`, so they cannot move the cursor. The cash book adds them when
  it reads.
- **Linked entries** are not written to `event_log`. `applyEntryCreated` runs
  directly and marks the entry in `field_hlcs` (`$.hawala_pending`). A pull
  replaces the row without the marker, so the server always wins. A refusal
  removes only entries that still carry the marker.
- **Sending:** the journal is downloaded before every send, so a hawala that was
  saved but not answered is closed and never sent again. The signed request is
  stored before it leaves and repeats unchanged. It is signed again under the
  **same hawala id** only if the server said it saved nothing, if an account was
  settled since, or if the phone has a new install id. The server accepts an id
  once, so this cannot count twice. After `transfer_requires_private_accounts` the
  phone first downloads the ledger: another phone may have settled the account, and
  then a new signature is enough.
- **Order:** the server must know a customer before a hawala can name them, also
  one that is paid in cash. Older tallies of the same customers go first too, but a
  tally that the server already answered, or that belongs to another account, may
  stay on the phone for good and holds nothing back. Settling, archiving and
  sharing a customer wait while an unsent hawala for them exists.
- **Wrong date on the phone:** a request with a clock more than two days ahead is
  answered with `future_hlc`. The hawala waits, and the phone's own clock value goes
  back to what it was. If that value is already far ahead, hawalas are signed with
  today's time, because their entries are new and compete with nothing.
- **Closing an item:** the download that brings the record deletes the outbox item
  in the same transaction, so cash is never counted twice.
- **In the form** the phone waits four seconds for an answer. A refusal in that
  time goes back into the form. Later refusals stay in the list as "Not accepted",
  with "Record again" and "Remove". So does a refused hawala that replaced another
  one, because the old one is already gone from the list. The sheet stays open until
  the answer is in.
- **Changing and removing** is possible while the hawala is unsent, but not while
  a request is unanswered. While somebody has the change open, the old version is
  not sent. A confirmed hawala can only be corrected online: without internet the
  buttons are off, and a correction checks that the server answers before it leaves
  the form.
- **Two accounts on one phone:** everybody in the kaata sees unsent hawalas of the
  other account, because their amounts are in the balances. Only that account sends
  them. Who may cancel hawalas can remove them, after a look into the journal if they
  were sent before.
- **Hard credit limit:** both entries, the cash and the slip wait until the server
  has accepted them, as with bills.
- **Opening offline:** the last grant to the cash book is kept per account and
  kaata for 14 days after the last contact with the server. The journal, the
  numbering and the settings go when access ends. If the whole kaata is denied,
  unsent rows keep waiting; if only the cash book is, they become "Not accepted" and
  Home lists them for the member (`LostHawalas.tsx`), who no longer has the page.
  The first answer after a start that only confirms the grant doesn't close forms.
- **Restricted seats** record online only.
- **Everything that asks "is anything unsent?"** knows about hawala: deleting an
  account, backup status, balance check, health report, an unregistered kaata, the
  cash book and the summary.
- **Personal backup** compares the exact list of tables and migrations, so both
  tables are in all its lists. The journal is not copied. A restored copy shows
  unsent hawalas as "Not sent" with the reason "restored" and sends none of them,
  because the first phone may have sent them already.

`npm run selftest:hawala` runs the screens, `hawala-offline-selftest.ts` with a real
SQLite database and a pretend server that has the rules of
`internal/sync/hawala.go`, and `hawala-screen-selftest.ts` with the page and the
form together while the connection comes and goes.

`npm run selftest:real-database` starts the app's own code on the database that
`initDb()` makes, without internet: a day of work, the app closed and opened again,
and its backup on a new phone. The others make small tables themselves, so only this
one sees what the real triggers and migrations do. New work that is saved on the
phone belongs in it.

### Web

Built, behind the same switch as the rest. A hawala is one item of the outbox
(`action: "hawala"` in `web-operations.ts`, `pushHawala()` in `web-outbox.ts`).
The page joins them to the journal in `withUnsentHawalas()`; only rows that count
go into totals, cash and the CSV.

- **Journal copy** (the feed `hawalas`): read first when the page opens, and
  refreshed every five minutes while the kaata is open, so it is there even if
  nobody opened the hawala page today. A device that never downloaded it says so
  and records nothing, because it does not know the next number.
- **Edit hawala** on an unsent one saves a new item in place of the first. The
  first is held back while its form is open (`holdOutboxItem`), so the old version
  is not sent meanwhile. One that may already be on the server cannot be edited.
- **A refused one** offers "Record again", under a new id. A customer that is
  archived or shared by now has to be chosen again.
- **Settled meanwhile:** the entries are signed again under the same hawala id.
- Corrections, cancellations, the history and the note of a confirmed hawala need
  internet, and the page says so.

## Sales, stock and cash book on the web

Built, behind the same switch. These are records and not signed events, so the rules
are simpler. The forms save through `web-record-saves.ts`; with the switch off it
asks the server as always.

- **One item** (`action: "records"` in `web-records.ts`) holds the finished record,
  its `mutation_id`, and the `mutation_id` of the version that the person changed.
  A checkout in several currencies is one item with several records.
- **A repeat is safe.** The server recognises the `mutation_id`, also if somebody
  changed the record since (`saved_revision` in the 409). So the same request goes
  again unchanged, and nothing has to be downloaded and compared before. A 409 with
  `not_saved: true` says that the server looked and has nothing of it, so the person can
  change it and save anew. Without either field nobody knows, and it stays.
- **A stock form** keeps what it sends in the tab (`stock-sending.ts`) until its fate is
  known, also where this browser has no outbox. `StockUnsure` brings it back.
- **Revisions** are only known when an earlier save arrives. A later change to the
  same record learns its `base_revision` then, or from the saved list.
- **After a new sign-in** the server takes no signature of the old one. A sale on
  credit that waits for its answer is signed again with the same `mutation_id`, and the
  server says in the 409 whether it has it already (`saved_revision`).
- **Tallies move the cash book and the stock**, which have copies of their own. The
  outbox forgets a sent tally only after those copies were renewed (`refreshLists`).
- **On the screen** the saved list and the outbox are laid over each other
  (`withUnsentRecords`). A change counts only while the saved record is still the
  version that the person changed. A new record has revision 0 until it is saved.
- **A real conflict** (somebody changed it on another device first) is refused, with
  that reason. It cannot be recorded again, because it was made for a version that is
  gone.
- **A sale on credit** also puts a tally on the customer's account. It is signed when
  it is sent, the amount shows on both pages at once, and a refusal takes both back.
- **Products of a tally:** correcting the tally from gave to received turns its
  products around on the server, in a revision that no device knows. The server
  accepts new products on top of that (`saveInventory`). New products always wait for
  the correction that was saved with them, and are refused with it.
- **The cash book** gets its list of tallies from the server. `withUnsentTallies()`
  adds the unsent ones with the same rules as `readCashSources`.
- **Gold:** `pro_required` in an open form is an answer. For work from before, it
  waits until Gold is active again, and the list says so. The server looks for a repeat
  before it asks for Gold, so this answer also means that nothing was saved.
- **Work that waits after a request without an answer** says why, that it may have been
  saved, and can be removed.
- **Without internet** a sale is not even tried. Otherwise every sale of a day offline
  would say that it may have been saved.
- A page that was never opened with internet on this device says so, and records
  nothing. Once a kaata is open, its lists are refreshed every five minutes, so this is
  rare.
- Photos of products need internet, and only a product that was sent can have one.
- **Not solved:** a sale entered while the clock was ahead keeps its wrong day. The
  form allows days in the future, so nobody can tell the two apart.

## Shared accounts on the web

Built, behind the same switch, for new tallies, accepting, rejecting and cancelling.
Openings, settling, reminders, currencies, inviting, joining and closing need
internet, and the page says so. The forms save through `saveShared` in
`web-shared-work.ts`.

- **Nothing is signed.** The server belongs to both sides and decides. It knows a
  tally by its id, so an uncertain request goes again unchanged, and nothing is
  downloaded and compared before.
- **`already_voided`** for a cancellation means that an earlier try arrived, or that
  somebody was first. Either way the tally is cancelled. The page fetches the rows and
  counts the item as sent.
- **`review_final`:** the first answer counts, also if it came from the other side
  while this shop was offline. The list says so, and it cannot be done again.
- **Refused after an uncertain try** may be saved, for example when access ended in
  between. It says so and cannot be recorded again.
- **"Record again"** always takes a new id. The server never accepts a refused one.
- **The balance** moves at once by the rules of the server (`applySharedWork`): under
  review a new tally counts as pending only. It stops when a downloaded ledger has the
  `rev` of the answer. While the answer is missing, a ledger that is newer than the
  first try (`before_rev`) most likely has the change, so it doesn't count a second time.
- **The history can be newer than the ledger.** Cancelling or rejecting a tally that the
  ledger doesn't have yet moves nothing, and accepting it adds only what it adds.
- **A closed account** takes no new tallies. What waits in it can still be accepted,
  rejected or cancelled.
- **An answer never moves `rev`**, only a download does (`docs/mutual-tab-design.md`).
  The rows of an answer are laid over the saved history, and a download that began
  earlier never replaces them (`mergeWebTab`).
- **Saved copies:** every period of every shared customer, refreshed after each ledger
  download, only where `rev` changed, at most 40 each time. A copy belongs to one role
  with its rights. The ledger's `server_seq` doesn't move with shared accounts, so a late
  download is recognised by their `rev` as well. They go with the customer's
  access: on 401, 403, 404 and 410 for the account, and when it is no longer shared.
- **Products of a shared tally** are an item of their own and need the tally.
- **A strict credit limit** keeps the tally out of the balance until the server has
  accepted it, as for private tallies.
- The server allows 600 changes to shared accounts an hour from one internet address.
  More than that waits and is sent later.

## Letting it go live safely

- A push to `main` is live for real shops. A switch in the browser decides
  whether **new** work goes into the outbox, and it is off until Matee has tried
  it. The sender and the "Not sent" list always run, with the switch on or off.
  The way back is to turn the switch off, never to remove that code: otherwise
  unsent work is stranded and people enter it twice.
- A worker that deletes the saved page and removes itself is kept ready
  (`src/app-sw-off.js`). Set `KEEP_APP` to `false` in `src/prerender.tsx` and push.
- Tests:
  - random work done offline and then sent gives the same ledger as the same work
    done online, against the real server code;
  - a server that loses answers, answers twice, refuses, and stops halfway;
  - a new sign-in, a settled customer, a removed member and a changed row between
    saving and sending;
  - two tabs, a tab closed while sending, full storage, signing out offline.

### The test against a real server

`web-outbox.server.test.ts` does random work offline, sends it over a network that
loses requests and answers, and compares the page with the server field by field.
Four tests do it with customers, tallies and hawalas, four with sales, products,
tallies with products (some counted in pieces, trays and cartons) and the cash book, and four with a shared account that the
other side writes too. One more signs in again before the answer to a credit sale.
It is skipped without a server. To run it, all with throwaway data:

1. Start an empty Postgres cluster and create a `kaata` role and database, as
   `CLAUDE.md` describes under "Tests". Never use the dev database.
2. Build the backend (`go build ./cmd/server`) and start it **outside**
   `apps/backend`, so that it does not read `.env` there. It needs `POSTGRES_URL`,
   `BACKEND_PORT`, any `JWT_SECRET` and the keys that `go run ./cmd/genkeypair`
   prints.
3. Sixteen times, add one row to `accounts` with `name` `T`, one to `installs` with that
   `account_id`, and one to `auth_credentials` with `provider` `google` and
   `provider_sub` `sub-<account id>`. Without the last one the server answers
   "revoked". From the fifth on they also need Gold: a row in
   `web_pro_subscriptions` with a `valid_until` in the future.
4. Run the test with `KAATA_TEST_SERVER`, `VITE_BACKEND_URL` (the same address),
   `KAATA_TEST_JWT` (the secret) and `KAATA_TEST_ACCOUNTS`
   (`account:install,account:install,…`, nineteen pairs, and the last three are one
   account that signs in three times). Restart the server before
   a second run within an hour, because of its limit for shared accounts.

Run it after every change to `web-outbox.ts`, `web-operations.ts`, `web-records.ts`,
`web-shared-work.ts`, `web-projection.ts` or the code of the server that saves these.

## Order

1. Server changes 1 to 6, and 404 for missing files. Built.
2. Web: saved copies, outbox and `projectOutbox()` for customers and tallies,
   transfers, settling and archiving. Built, waiting for Matee to try it.
3. Hawala. On the phone built, not tried on one yet. On the web built, waiting for
   Matee to try it.
4. Service worker, manifest, "new version". Built, waiting for Matee to try it.
5. Sales, stock, cash book and shared accounts on the web. Built, waiting for Matee to
   try them.
6. Remaining phone parts from the audit. Built, not tried on a phone yet: staff keep the
   stock after a restart for 14 days after the server last allowed it
   (`lastStockGrant`), and the cash book of the open kaata comes along in the background.
   Settling, sharing and closing a shared account, reminders, bill links, members,
   invitations and restricted seats need internet, as at the top of this page.
