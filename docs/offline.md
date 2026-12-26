# Working without internet

Status: design, 2026-12-26, second version. Not built yet. The first version was
checked against the code by three reviewers (money, browser and access, phone).
Their findings are worked in below. This covers the web workspace and the parts
of the phone app that still need internet, hawala first.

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
   refused id refused for good.

### Which answers mean what

| Answer                                                                                                                    | Meaning                                                                            |
| ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Network error, 401, 408, 426, 429, 5xx, no error code of ours                                                             | keep, try again with growing pauses                                                |
| `future_hlc`, `transfer_customer_pending`, `membership_unverified`, `vault_archived`                                      | keep, try again                                                                    |
| `tally_missing` for stock while its tally is unsent                                                                       | keep, wait for the tally                                                           |
| `person_changed`, `settlement_changed`                                                                                    | download, compare what the person reviewed, build again; refuse only if it differs |
| 409, or 403 for an item that was sent before                                                                              | uncertain: look for the id first                                                   |
| `credit_limit_exceeded`, `insufficient_role`, `transfer_requires_private_accounts`, validation errors for a first attempt | refused                                                                            |
| Anything unknown                                                                                                          | keep, and report it                                                                |

After 426 the page asks for a reload. A list of 30 unsent items must never turn
into 30 refusals because the server was updated.

## Web

### Saved copy

One IndexedDB database per account: vault list, profile, Gold state with its end
date, module choice, the last ledger answer per kaata with its ETag, the hawala,
stock, sales and cash rows with their cursors, and the settings the pages need
(hawala numbering and slip, credit limits, rates with their time).

- Reads show the saved copy first and then ask the server.
- The ledger answer gets an ETag, a hash of its body. An unchanged ledger costs a
  `304` instead of a full download every 30 seconds.
- A copy is used only for the same account and the same seat (`webBookScope`).
- The copies of a kaata go when a successful list no longer contains it, when the
  seat becomes restricted, and on `not_member`, `vault_unknown`, `vault_archived`,
  `visibility_restricted` and `device_removed`. Any other 403, for example because
  Gold ended, clears only the rows it was about.
- Somebody who is not the owner can open a saved copy for 14 days after the last
  successful check. This limits what a removed member can still read.
- Without IndexedDB the page works as it does today, online only.

### Outbox

An item holds what the person did and the ids it will use. It holds no signature
and no event clock until it is sent.

```ts
type OutboxItem = {
  n: number; // order
  id: string;
  account: string;
  vault: string;
  vault_name: string; // still readable after the kaata left the list
  made_at_ms: number;
  op: Operation; // tally, person, transfer, settle, hawala, sale, stock, ...
  ids: string[]; // event and entry ids, fixed when the person saves
  reviewed?: { event_id?: string; balance?: Record<string, string> };
  needs: string[]; // earlier items that must be saved first
  request?: { install_id: string; route: string; body: string };
  state: "waiting" | "uncertain" | "sent" | "refused";
  answered_at_ms?: number;
  reason?: string;
};
```

1. **Save.** Prepare the signing key first and refuse in the form if this browser
   cannot sign, as today. Under a short lock, check the operation against the
   ledger the person sees, give it its ids and write the item with
   `durability: "strict"`. Only then close the form.
2. **Show.** `project(ledger, items)` is a pure function. It runs the same build
   step as sending and lays the result over the saved ledger. An item whose entry
   is already in the ledger adds nothing. An edit or delete applies only while
   `reviewed.event_id` is still the current one.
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
5. **Confirmed.** The item is `sent` and leaves by rule 5 above. Stock, sales and
   cash compare the record id and `mutation_id` instead.
6. **Refused.** It stops counting, and items that need it stop as well. The
   others continue. It stays in the "Not sent" list until the person records it
   again (new ids, dependants pointed to them, old item removed, all in one
   transaction) or deletes it.

An unsent item that was never tried can be edited or removed in place. Once it was
tried, an edit waits for its answer.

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
- **Sales, stock, cash book:** new records have `base_revision` 0. A conflict
  shows both versions.
- **Tally with products:** the stock change needs the tally.
- **Credit limit:** checked against the shown balance, with a warning. As on
  phones, a clerk's tally for a customer with a known hard limit waits and does
  not count until the server accepts it (`docs/customer-credit-limits.md`).
- **Shared account:** a new shared tally, and accepting or rejecting one, wait in
  the outbox like the phone's `tab_outbox`. An answer never moves `rev`; only a
  download does (`docs/mutual-tab-design.md`).

### Signing out and sessions that end

- Signing out always works, also offline. It asks first if work is unsent and
  names the number, with "Send now" as the main button. Then it erases the
  database, key and session here, and tells the server when it can.
- A session that only ran out by this computer's clock stops sending but keeps
  the copies. Nobody can sign in without internet, so the books must stay open.
- A 401 from the server deletes the copies and keeps the outbox. It continues
  after the same person signs in again. Another account never sees or sends it.

### Several tabs

- Every tab closes its database connection on `versionchange` and says "reload to
  continue", so an old tab cannot block an upgrade or a sign-out.
- Every write checks in the same transaction that the session is still the same.
- When the page opens, copies that belong to no current session are deleted.

### Opening without internet

`/app-sw.js` with scope `/app` keeps the opening page and the files it needs.

- The page and its files are one version. It is installed only if every file
  answers 200 with the right content type. The saved page opens first, and the
  worker's own update check brings the next version.
- `/assets/*` must answer 404 for a missing file. Today it answers 200 with HTML
  that may be kept for a year, which would leave a blank page for good.
- It handles only page openings under `/app` and `/assets/*` on the same origin.
  Google's script, API requests, the admin site and links under `/v`, `/t`, `/u`
  and `/go` pass by untouched.
- A new version waits and the page offers "New version, reload". The files of the
  version before stay until no tab uses them. The automatic reload on a missing
  file (`vite:preloadError`) must not run while a form is open.
- A manifest makes the workspace installable, which covers the desktop icon.
- The page asks the browser to keep its storage when the first item is waiting.
  Safari deletes a website's storage after seven days without a visit, so Safari
  shows a stronger warning while work is unsent.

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
5. ETag and `If-None-Match` for `GET /v1/sync/ledger`. The restricted view has the
   current time in its body and is left out.

### Phone

The unpaid bill already does what hawala needs: `preview`, `finishPosting` and
`rollbackBillPreview`. Copy that, and leave the ordinary push alone.

- **Tables:** `hawala_outbox` (account, kaata, record, signed body, state, reason)
  and `hawala_journal` with its cursor. Unsent rows never go into
  `book_hawala_cash`, whose cursor is the highest revision.
- **Linked entries** are not written to `event_log`. `applyEntryCreated` runs
  directly and marks the entry in `field_hlcs` (`$.hawala_pending`). A pull
  replaces the row without the marker, so the server always wins. A refusal
  removes only entries that still carry the marker.
- **Order:** a hawala goes only after the push has acknowledged older events of
  its customers. Settling, archiving and sharing a customer wait while an unsent
  hawala for them exists.
- **Closing an item:** the pull that brings the record deletes the outbox item in
  the same transaction, so cash is never counted twice.
- **Sending** uses the current session, needs the same account, and does not need
  the kaata to be open. `membership_unverified` is the only answer after which a
  stored request is signed again.
- **Hard credit limit:** both entries stay out of the balance until accepted, as
  with bills.
- **Opening offline:** save the last grant per account and kaata, the hawala
  settings and the numbering. Delete them with the journal when access ends, on
  an account change, and in every personal backup.
- **Everything that asks "is anything unsent?"** learns about hawala: deleting an
  account, backup status, `flushTransactions`, `pendingUpload`,
  `isUnregisteredSetupVaultEmpty`, balance check and health report. The deletion
  check misses unsent sales, stock and cash book rows today. Fix that as well.
- **Personal backup** compares the exact list of tables and migrations. Add the
  new ones to all its lists, or every automatic backup stops. A restored copy
  marks unsent hawalas for review instead of sending them.

## Letting it go live safely

- A push to `main` is live for real shops. A switch in the browser decides
  whether **new** work goes into the outbox, and it is off until Matee has tried
  it. The sender and the "Not sent" list always run, with the switch on or off.
  The way back is to turn the switch off, never to remove that code: otherwise
  unsent work is stranded and people enter it twice.
- On first use, an unconfirmed save in `kaata_web_pending_v1` is confirmed or
  moved into the outbox before anything else.
- A worker that only unregisters itself is kept ready.
- Tests:
  - random work done offline and then sent gives the same ledger as the same work
    done online, against the real server code;
  - a server that loses answers, answers twice, refuses, and stops halfway;
  - a new sign-in, a settled customer, a removed member and a changed row between
    saving and sending;
  - two tabs, a tab closed while sending, full storage, signing out offline.

## Order

1. Server changes 1 to 5, and 404 for missing files.
2. Web: saved copies, outbox and `project()` for customers and tallies, then
   transfers, settling and archiving.
3. Phone hawala. Web hawala uses the same rules.
4. Service worker, manifest, "new version".
5. Sales, stock and cash book on the web, then shared tallies.
6. Remaining phone parts from the audit.
