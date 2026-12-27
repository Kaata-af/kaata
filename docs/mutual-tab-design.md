## December 27: correcting an agreed tally

POST `/v1/tabs/{tab_id}/entries/{id}/correction` accepts the following JSON.
Use the authenticated session and the current tab party, as for `/removal`.

```json
{
  "action": "request",
  "request_id": "20000000-0000-4000-8000-000000000001",
  "expected_rev": 24,
  "replacement": {
    "amount": "120.35",
    "direction": "b_to_a",
    "occurred_at_ms": 1790000000000,
    "note": null
  }
}
```

Use a stable lowercase nonzero UUID and the original **entry** revision.
Send complete terms, with a positive decimal string, absolute `a_to_b` or
`b_to_a` direction, business date in milliseconds and a nullable note.
Decisions send `action` (`approve`, `decline` or `withdraw`) and the same
`request_id`, omitting `replacement`. Include the displayed proposal row's
current `expected_rev` on decisions. It is mandatory on the initial request.
A retry uses the same ID and terms. One open proposal per original covers
both corrections and removals. Closing explicitly ends both without a vote.
Settlement refuses either with `settlement_pending`.

Any authorized member of the requesting side with `entry.delete` can
`withdraw` on either endpoint. Preserve the original requester and the
actual withdrawer separately. The opposite side must use a different
account to approve (`entry.delete`) or decline (`entry.amend`). Approval
rechecks both parties' rights and final credit exposure. If the requester
lost authority or their account was deleted, return HTTP 409
`proposal_requester_unavailable`. The requesting shop can still withdraw,
and the peer can decline.

Only live accepted ordinary review tallies outside settled or carried
history qualify. Return `correction_ineligible` for unsupported entries,
`correction_stock` for active stock lines and `correction_cash` for a receipt
method or an actual cash mark in either book. A private `cash:false` never
blocks. Refusals do not identify a book. Other errors include
`invalid_correction`, `correction_conflict`, `correction_wrong_party` and
the existing field validation, stale revision and credit errors.

Entry reads add optional `proposal`, `replaces_entry_id` and
`replaced_by_entry_id`. A proposal carries `kind` (`correction` or `removal`),
`request_id`, `requested_by` (party), `requester_account_id`, `waiting_for`
(opposite party) and `replacement` (null for removal). Continue to serve
the legacy removal fields. The accepted amount counts until approval.

Approval appends an accepted void and an accepted replacement at one
revision, retaining the original terms and first review. Live attachments
keep their IDs, bytes, object keys and original uploader, and move to the
new entry ID before voiding. Query shared media with that new ID. A due
reminder pauses while the correction waits. It follows a same-direction
replacement, subject to the normal outstanding balance checks. A direction
reversal cancels the old reminder and the approval notice says so.

Correction and withdrawal acknowledgements include `entry`, `tab`,
`duplicate_hint: null` and `entries` from that entry revision onward.
Cache the set together without moving the pull cursor. A queued phone
request adds only `proposal.local_pending` to the reader. Withdrawal of a
dispatched request reconciles its stable ID first. A kept book under another
account moves that local intent to failed proposals with `account_changed`.
Refusals can be dismissed and do not represent unsaved money.

Older clients see the existing money rows and a localized inbox notice.
Deploy the server before enabling either client. Migration 159 takes the
ledger locks first and bounds lock waits. On timeout, the migration runner
rolls back the file and retries it at the next server start.

## October 28: one invitation for multiple currencies

New shared customer accounts group the existing currency-specific tabs behind
one invitation and one explicit Join. Currency balances, history, credit and
review rules remain separate. Existing independent links are not silently
converted. See [multi-currency shared accounts](multi-currency-shared-accounts.md)
for the protocol, source-preservation rules, compatibility and rollout.

## October 28: three immutable tally recording modes

Each shared link fixes its recording mode when it is created. Existing links and
historical records are never converted by a client update or a notification
preference change.

| Mode             | Who records ordinary tallies                   | Per-tally approval                                        |
| ---------------- | ---------------------------------------------- | --------------------------------------------------------- |
| `review`         | Either party, within their Kaata permissions   | Required from the other party                             |
| `notify`         | Either party, within their Kaata permissions   | None; rows become `recorded`                              |
| `notify_one_way` | Creator side `a`, within its Kaata permissions | None; recipient side `b` views and receives notifications |

The recipient must actually Join once. Both notification modes retain the same
source-checked opening, recorded balances, credit admission, author cancellation
audit and settled-history protection. `recorded` never fabricates acceptance or
review evidence. The one-way recipient cannot append, cancel, accept/reject or
settle monetary history, even through a delegated member or a direct request;
the recipient can still manage its own label, alert settings and leave sharing.

Migration `071_one_way_tallies.sql` only extends the mode constraint. New apps
probe `one_way_tallies` and send `X-Kaata-Tab-One-Way: 1` alongside recording
support. After authorization, one-way reads and mutations reject unaware
clients with `426 recording_upgrade_required`; unauthorized callers retain
`404`. Older two-way notification clients continue to work on `notify` links.
Deploy this compatible server before distributing an app that offers one-way
links, and retain compatible server support once such links exist.

## October 28: unused invitations preserve the private book

An invitation that the other party has never joined, bound or reviewed does not
absorb its creator's recorded private tallies. The server supplies authoritative
`unjoined_invitation` metadata; missing metadata remains unknown. The creator
keeps the original private rows, dates, notes and settled chapters. Its copied
pending opening is excluded from the displayed rows and pending totals when the
original source is present. Real shared periods still retain their existing
review and history rules. Currency scopes and earlier shared checkpoints remain
independent.

`POST /close` accepts optional `withdraw_unjoined_opening: true`. Under the same
lock as Join, it closes sharing and audit-withdraws only the untouched pending
opening. Ordinary proposed tallies and reviewed records remain unchanged. Old
callers retain the existing close behavior. New clients also use this operation
to repair older closed unused invitations before collecting relink receipts;
normal sync repairs them after an authoritative pull. The original signed
private entries are never rewritten or synthetically accepted.

Original private rows remain read-only while the invite is open, while a close
is queued, or while its copied opening still awaits withdrawal. This prevents an
offline cancellation from racing Join and losing a later private edit. Once the
server confirms the unused cancellation and retires its opening, ordinary private
editing resumes, subject to any earlier real shared or settled boundary.

Mobile migration 045 adds nullable participation metadata and resets only the
shared cache cursor so closed legacy invitations refresh too. Cached balances
remain available offline. Deploy the compatible backend before the updated app;
no backend database migration is required. Legacy server responses remain
conservative and older apps retain their existing semantics.

## October 22: confirmed balances and safe unlinking

This section supersedes the earlier pending-inclusive balance, open-only review,
latest-period-only history and close-notification descriptions below.

- The contact headline counts server-confirmed accepted shared tallies, plus
  separately identified private entries after the latest shared boundary.
  Pending changes have their own net amount and unresolved count. Locally queued
  acceptance is pending until acknowledged by the server. Rejection/cancellation
  does not remove an already accepted record; those decisions remain final.
- Unlink stops new shared entries, invitations and OS alerts. It does not forgive
  debt, delete history or prevent the final acceptance/rejection/author cancellation
  of an existing pending tally. The same applies to a surviving authorized party
  after an account-deletion closure. Deleted actors have no write authority.
  Durable inbox/history records remain; closed-tab OS alerts of every kind are
  suppressed and removed locally.
- The local close is durable and visibly waiting until synced. Its own retry
  deadline applies, but an older append's backoff cannot delay it. While close is
  waiting, no other uploads overtake it. Refused older appends retain Not sent
  receipts; review operations can finish after closure. Credit limits never block
  stopping sharing; their existing pending-inclusive exposure rules remain.
  Credit exposure uses the latest live pending/accepted opening as its own
  checkpoint; rejected/cancelled openings cannot hide earlier debt. Review and
  cancellation admission compares actual exposure before/after the transaction,
  including an older checkpoint revealed by removing an opening.
- Relinking syncs all previous periods and requires no pending reviews or queued
  changes. Create/Join/Bind send `expected_previous_tab_id` and
  `expected_previous_rev`; the server checks this under the contact lock alongside
  reviews and appends. Multi-period histories additionally require an exact
  `expected_history_revisions` map of all prior tab IDs/revisions; checking only
  the latest period would miss a final review in older legacy history. Stale or
  absent receipts for a new binding with history
  fail with `shared_history_changed`; unresolved history fails with
  `shared_history_pending`. First links and same-binding recovery stay compatible.
- `tab_parties.history_order` is a server sequence assigned at first complete
  vault/contact binding, stable across retries. The API sends decimal strings;
  SQLite stores TEXT and compares with integer casts. Business dates cannot order
  new shared periods. Migration 067 backfills legacy ordering conservatively from
  the prior selector, with the active period last; historical first-binding times
  were not recorded and cannot be reconstructed exactly.
- An accepted opening checkpoints the previous acknowledged balance. Until then,
  a pending or rejected opening cannot hide older accepted loans. Older accepted
  records stay in the current history and exports until absorbed by a later
  accepted opening. Pending net changes subtract the acknowledged amount already
  carried into a proposed opening; exports retain original amounts and identify
  these derived balance contributions without rewriting review evidence.
  Missing/duplicate order or mixed-currency history requires refresh rather than
  guessing or adding unlike currencies.
- A new binding without an opening is refused while earlier confirmed shared
  debt remains (`shared_history_opening_required`). A private repayment that
  offsets an older loan to zero cannot silently become a zero-value shared
  agreement. Explicit zero-balance consent requires a future supported record;
  this change retains the positive-only opening contract.
- A settlement sequence belongs to its own period. It cannot hide retained
  records from an earlier period. The server checks retained accepted balances
  and unresolved proposals for both bound contacts before certifying a clear
  current period. The app conservatively refuses current-period
  clearing while earlier nonzero accepted contributions remain outside its opening
  checkpoint. New account/session bindings cannot receive a late cache write or
  queued review from an old action.

Deploy the backend migration/API before the mobile app. Mobile migration 041 adds
the history-order cache and lookup indexes. Discovery refreshes backfilled order
even when the financial revision is unchanged. Older
apps retain their pending-inclusive presentation until updated and may need the
new app to relink safely; their first links and reads continue working.
The explicit revision map grows with the number of shared periods. The existing
8 KiB request limit remains in place, so exceptionally long histories can exceed
the relink request budget and fail closed. A compact server-verified history
receipt is future work before supporting hundreds of re-link periods per contact.

These records remain server-stored bookkeeping acknowledgements. This change does
not add verified identity, consent-text receipts, independent tamper evidence or
legal recognition. KYC, signature/consent design, retention and a jurisdictional
legal review remain separate future work. Existing missing evidence stays unknown.

Validation uses an isolated PostgreSQL database and synthetic mobile SQLite/UI
fixtures, covering close/review races, immutable decisions, stale relink receipts,
history checkpoints, exports, notification silence, queued-close priority and
session changes. Two-party phone QA is still required before release. No production
data is used by these tests.

Before releasing, use disposable accounts against an updated test backend on two
phones:

1. Accept a 300 loan, propose a 300 repayment, then unlink before reviewing it.
   Both phones must retain 300 confirmed and show the repayment separately.
   Review/cancel that pending record after unlink; new shared writes must fail.
2. Leave a pending loan, cancel it as its author, and verify the peer refreshes.
   Repeat with an accepted/rejected record and verify cancellation is refused.
3. Relink a closed contact with a nonzero opening. Until acceptance, older debt
   remains confirmed; rejection cannot hide it. A private offset to zero must not
   permit an unreviewable zero opening to replace that debt.
4. Set a 350 hard cap with 300 accepted debt, reject the replacement opening,
   then try adding 100 as a restricted member. The attempt must remain outside
   balances and retain a refusal receipt. Verify a lawful repayment still works.
5. Try clearing a current zero period with older accepted debt or a pending
   proposal on either party's contact. Verify refusal, retained history and a
   normal reviewed zero ledger that can still be cleared.
6. Upgrade an older cache with several finished periods. Restore on another
   phone, compare current balances and PDF/CSV history, and verify every review
   still targets its original period. After unlink, neither phone should receive
   new OS alerts from that relationship, including review outcomes.

## October 2 refinement (tally rows revised October 11, design "A · Quiet")

Tally rows carry no review-state colour: every row is white whatever its state, and
an opened row turns `bgMuted`, its actions included. Only a closed pending shared tally has
a 6 px amber dot right before the time. Accepted tallies need no dot; a rejected
amount's strike already conveys its exclusion. A queued unsent tally is pending too,
but its accessible state and opened label say “Sending”. Private rows have no dot.
An opened row drops the time-side dot and spells every state out as its first line:
a neutral centred pill (white, hairline border), with an amber pending, green accepted,
red rejected or gray sending dot beside its label.
Screen readers still receive every state through the row's `accessibilityValue`.
The latest October 11 feedback restores colored dots beside opened status labels;
collapsed rows keep the pending-only cue. Meta lines under the note (added
by, reviewed by, the rejection reason and hint) align to the script's start edge,
with semibold names. Accept, Reject and Cancel are compact pill buttons
(`components/Button.tsx`, size `pill`) on the row's trailing edge: Accept is the black
primary and the outermost pill, never the collect green; Reject and Cancel are white
secondary. Their touch targets reach 44 pt vertically only, so the 8 px gap between
Reject and Accept belongs to neither: both decisions are final, and a tap near Reject
must never become an Accept. At large text sizes the pills wrap onto a second line
rather than spill past the card's clipped edge. The other party's pending tallies
still offer Accept/Reject while collapsed; Cancel still appears only on your own
expanded pending tally.
`selftest:tally-ui` pins this in English and Dari. Cancelled tallies stay out of the
list, including expanded history; the server journal and statement exports preserve
their evidence. These rules replace the earlier pill and visible-void designs below.
Shared zero-balance chapters are specified at the end of this document.

## September 25 follow-up

WhatsApp invitations remain the only invitation delivery flow. In-app invitations
and phone-number verification are deferred. A shared-account badge is NOT proof
of phone ownership.

New tallies record the authenticated author's account ID and person-name snapshot;
review/void notifications record their actual actor, not the party/store label.
Historical authors that were not recorded remain unknown; do not invent authors.
Party metadata retains the bound account's name, but contact headings show only
the saved contact name (no parenthesized account name). An invitation shows neutral
“Waiting to join” text until the counterparty explicitly joins; previewing the
invitation, binding an account, or accepting a tally is not that transition. The
blue badge appears only for an open shared account whose counterparty has joined.
For multiple currencies, any currently joined currency establishes the contact
badge; other pending currencies retain their own waiting cues. Closed shared
history does not establish the badge. Expanded
attribution uses the actual author name with localized “(you)” only when the
author account ID matches the signed-in account, never just the same party.
Push delivery excludes the acting account/install, including dual-vault members.
While the app is active, notifications update its UI/inbox without OS banners,
list entries or sounds. Notification body taps target and briefly highlight the
specific tally. The cue is gray and fades within 1.5 seconds; already-visible
rows do not scroll, offscreen rows center in the viewport above the floating footer.
Status pills show accepted (green), pending/new (yellow), and rejected/voided (soft red).
Redirected sign-in uses a dedicated route, not the optional offline onboarding flow.

## September 25 refinement

Notifications now have durable, per-party history and per-account read state (migration
041). The bottom bell opens the full inbox. Push previews include the actor’s
personal account name (042) and the tally’s signed amount/currency, from the recipient’s balance perspective.
No notes, balance, tokens or authority in the payload. This overrides older generic-only
copy below. Rejected tallies are gray and crossed out; balances still exclude them.
Customer actions use a bottom sheet and bottom-mounted received/gave buttons.

Further September 25 refinement: accept/reject decisions are FINAL. Only pending
tallies may be reviewed; identical retries do not change the revision or emit another
notification. Opposite decisions (including old notification actions), and changes to
a rejection reason, return 409 `review_final`, even without `expected_rev`.
To try again, send a NEW tally; the rejected original remains visible and excluded.
Cancellation is also pending-only. An accepted OR rejected tally cannot be voided,
including via old clients or offline intents. The server returns 409 `review_final`
before changing rows, revision, balance or notifications. The author can cancel a
pending tally using the inline button shown only when that row is expanded, not
a long-press sheet. Historical void rows are preserved; this rule rewrites no data.
The server's locked transaction arbitrates concurrent/offline devices. Mobile refuses
second decisions atomically with its outbox, but still accepts authoritative server
state when another phone won. Review buttons never reappear when a row is expanded.

UI: one soft-red Voided pill only; Rejected uses a soft red pill with gray struck
amount/note. Attribution is date-side with bold names. Received/gave buttons sit at
full touch size in the opaque bottom dock with the search, which takes its own taps
and lifts over toasts. WhatsApp is a header button beside ⋯ (and a one-tap nudge
after a save), no longer a bottom-sheet row. The Notifications tab shares the homepage Kaata picker.
The standalone inbox has a back button and a centered title. WebSocket pokes remain the fast sync path; periodic
pulls are only the existing safety net.

Linking flow: ellipsis-menu action → ONE `LinkAccountDialog`. It keeps the
shared-account/opening-balance explanation and requires an explicit confirmation.
With a saved contact number, confirmation creates the tab and opens an addressed
WhatsApp message using the freshly returned invitation (no share-choice sheet).
Without a number, WhatsApp/copy choices appear inside that same modal. The "ask"
message-language preference becomes an inline selector, not another sheet.
Errors/retries stay inline; delivery retries reuse the created tab, never a second
opening tally. Failed WhatsApp opening exposes a copy fallback even with a number.
Re-sharing uses this surface too; rotation/unlink retain their destructive confirmations.

# Mutual tab (Kaata 2.0) — design contract

## Device-test decisions — 2026-09-24 (override the original sections below)

- Shared accounts are **app-only, signed-in**. `/t/{token}` is a private,
  generic app-install/open landing page, with no balances, customer names,
  ledger JSON, polling or browser mutations. Bills at `/v/` are unchanged.
  Session authentication is required by the tab API. Tokens are invitation /
  legacy-unbound-party recovery proofs, never ongoing read/write authority.
  Once bound, a forwarded invitation cannot claim or read another account's side.
- **Reject excludes a tally from both balances immediately**, but preserves the
  row and its rejection status in history. Pending and accepted tallies count.
  A rejected tally cannot be accepted or cancelled later. The wire/database value `disputed`
  is retained for compatibility; user-facing text is “Rejected”. A reason is
  optional so notification actions can reject in one tap. This replaces D6.
  Existing immutable bills remain unchanged; newly generated bills exclude
  rejected tallies along with voided tallies. PDF/CSV statement exports keep both
  as evidence that contributes zero: the CSV's Gave/Received hold only what
  counts, and the original amount is in its Recorded amount column.
- A single header overflow menu contains edit, link/manage and export.
  Counterparty tallies expose inline check / cross review controls; no review
  action sheet is required. Pending own tallies show an inline Cancel tally button
  only after expansion. Accepted/rejected tallies expose no cancellation.
- Push jobs identify the event kind and entry (no financial text or credentials).
  New-entry alerts provide Accept / Reject actions; review results notify the
  author explicitly. Actions recheck authenticated party authority on the server,
  reject stale entry revisions, and never interpret the push itself as authority.
  FCM/APNs configuration and a native rebuild remain required for real delivery.
- Notification permission is requested once at link/join, or on a signed-in
  foreground sweep for already-linked upgrades/restores. Never prompt from a
  background task or before a shared contact exists (supersedes D14's boot rule).

Status: **implementation contract** (2026-09-21) · Owner: Matee · Supersedes the
routing/naming parts of `docs/shared-ledger-spec.md` (which stays as prior art)
and implements `docs/phase-2-roadmap.md` "Phase 2: Mutual ledger" with the
decisions recorded in the 2026-07 design study.

A **tab** is one running account shared by two independent parties — a shopkeeper
and a counterparty who may be another Kaata user or a person with only a browser.
Both sides always see the same figures. Either side can add a tally; the other
side can **accept** or **dispute** it; the author can **void** it. Nothing is ever
edited or silently deleted.

This document is the contract between the backend, the mobile app and the web
page. Every JSON shape, table and function signature below is normative.

---

## 1. Decisions (and why)

| #   | Decision                                                                                                                                                                                                                                                                                                                                                                                   | Why                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | **Server is the source of truth.** New Go module `internal/tabs`, tables `tabs` / `tab_parties` / `tab_entries`. Never `shared_*`.                                                                                                                                                                                                                                                         | Two independent parties + a server needs no CRDT. The name `shared_ledgers` is poisoned (migrations 021/024/025/029).                                                                                                                                                                                                                                                                                                                                           |
| D2  | **The tab is NOT mirrored into the vault event log.** Mobile keeps a separate local cache (`tab_links`, `tab_entries`, `tab_outbox`).                                                                                                                                                                                                                                                      | Verified in code: a mirror event would be signed by _this_ device and attributed to _this_ account (attribution paints the counterparty's tally as "you"); viewer/clerk devices cannot mint it (role gate); `entry_deleted` is a sticky _hidden_ tombstone so a **visible void** is impossible; mirrors enter the vault push outbox and replicate as shop-authored events. The 2026-07 study rejected the mirror for the same reasons. Read sites JOIN instead. |
| D3  | **The tab is a property of a contact.** `tab_links.relationship_id` binds a tab to one contact in one kaata. Never a second kaata.                                                                                                                                                                                                                                                         | Users think "Ahmad's account", not "a tab". No vault-switcher exposure.                                                                                                                                                                                                                                                                                                                                                                                         |
| D4  | **Absolute direction on the wire**: `a_to_b` / `b_to_a` = _value moved from X to Y_. Each side derives its own "I gave / I received".                                                                                                                                                                                                                                                      | No "relative to me" ambiguity; both parties compute identical balances.                                                                                                                                                                                                                                                                                                                                                                                         |
| D5  | **Append-only + visible voids.** A void is a new row (`kind='void'`) that references the original; the original is shown struck.                                                                                                                                                                                                                                                           | Dispute-proof. The list is the audit trail.                                                                                                                                                                                                                                                                                                                                                                                                                     |
| D6  | **Optional, final review; pending-only cancellation.** Pending tallies count immediately. Only the other party can accept/reject; rejection excludes the tally. Only the authoring party can cancel a pending tally.                                                                                                                                                                       | Accepted/rejected decisions are permanent. Corrections require a new tally; cancellation cannot erase a reviewed record.                                                                                                                                                                                                                                                                                                                                        |
| D7  | **Opening balance = one visible `kind='opening'` entry** authored by the creator at link time, disputable like any other.                                                                                                                                                                                                                                                                  | Never a silent history merge. The counterparty sees exactly what was carried over.                                                                                                                                                                                                                                                                                                                                                                              |
| D8  | **After linking, the contact's balance IS the tab balance.** Pre-link local entries stay visible under a collapsed "Before linking" fold and are excluded from the balance — **permanently, including after the tab is closed**. Closing FREEZES the shared period (rows stay, still counted, no longer writable); tallies added after a close are ordinary local entries that add on top. | The opening entry already carries the pre-link sum, and that stays true forever. Reverting to the bare local sum on close would do both halves of the damage at once: months of shared tallies would vanish from the contact, and a months-old number would appear on the home screen as if it were today's.                                                                                                                                                    |
| D9  | **Currency is fixed at creation** = the creator's kaata currency. A tab can only be linked into a kaata with the same currency.                                                                                                                                                                                                                                                            | A mixed-currency balance is meaningless without a rate; the app never computes rates. Changing a kaata's currency is refused while it has an open tab.                                                                                                                                                                                                                                                                                                          |
| D10 | **Access = capability token per party** (SHA-256 at rest) **or** a session JWT whose account is bound to the party / is a member of the party's kaata.                                                                                                                                                                                                                                     | Web-only party needs no account. Signed-in phones need no stored secret and recover tabs after reinstall via `GET /v1/tabs/mine`. A signed-out phone keeps its token in SQLite (lost on reinstall — documented, same as the old spec).                                                                                                                                                                                                                          |
| D11 | **The invite link IS party B's link** (`kaata.af/t/<b_token>`), not spent on join.                                                                                                                                                                                                                                                                                                         | The WhatsApp thread stays the durable place to find it (paper culture). Forwarding risk is accepted for v1; A can **regenerate** B's link, either side can **close** the tab.                                                                                                                                                                                                                                                                                   |
| D12 | **Web page = Go-templated shell + inline JS at `/t/{token}`**, exactly like the bill page, polling every 10 s. React SPA gets no `/t/` route in v1.                                                                                                                                                                                                                                        | Per-tab WhatsApp preview needs SSR; one renderer instead of the bill's two; no CSP fight. Web live updates via polling — the web party has no JWT for the WebSocket.                                                                                                                                                                                                                                                                                            |
| D13 | **Realtime on mobile**: signed-in phones get `{"t":"tab_poke","tab_id"}` frames on the existing `/v1/sync/live` socket (subscribed under an `acct:<id>` pseudo-key); every phone also pulls on foreground, on person-screen focus and every 5 s in the foreground, with account-wide binding discovery every 60 s.                                                                         | Reuses the broker; the poll is the backstop (pokes are lossy by design).                                                                                                                                                                                                                                                                                                                                                                                        |
| D14 | **Notifications = in-app review badges plus Expo remote push**, with a local pull fallback when remote delivery is disabled.                                                                                                                                                                                                                                                               | Push registration is party-authorized and renewed on foreground; transactional delivery jobs retry and check receipts. Generic remote payloads carry only a tab ID/revision. Native FCM/APNs credentials and `TAB_PUSH_ENABLED=true` are required; Expo Go skips the module. Permission is requested at link/join, never at boot.                                                                                                                               |
| D15 | **Deep link v1 = `kaata://t/<token>`** via the web page's "Open in Kaata" button (Android `intent://…S.browser_fallback_url`). App Links / Universal Links are a follow-up (§12).                                                                                                                                                                                                          | Needs Play App Signing SHA-256 + AASA hosting + native rebuild; not blocking.                                                                                                                                                                                                                                                                                                                                                                                   |
| D16 | **Money**: server stores `amount_minor BIGINT` (hundredths); the wire carries `amount` as a **decimal string in major units** (`"12.34"`, `"100"`). Never floats.                                                                                                                                                                                                                          | Matches mobile's major-unit convention (`lib/money.ts`); Go does integer arithmetic only.                                                                                                                                                                                                                                                                                                                                                                       |
| D17 | **Settlement double-log** (both parties record the same cash handover): v1 shows a warning when a tally with the same amount and opposite author lands within 24 h ("Ahmad already recorded 500 received today"). No handshake.                                                                                                                                                            | Cheapest honest mitigation; a handshake is a v2 question.                                                                                                                                                                                                                                                                                                                                                                                                       |
| D18 | **Party phone rides the wire.** `parties[role].phone` = the bound account's `accounts.phone_e164` (`""` when unbound or unset), visible to the other party on every Tab payload (by-token preview, get, mine, join/append responses), so the join screen can match the invitation to a contact (kaata contact → phone book → the invitation itself).                                       | The label is already exposed the same way and the invitation arrives over WhatsApp from that number anyway. Matching only — never an identity proof or an ACL key; the shared-account badge is not phone verification.                                                                                                                                                                                                                                          |

---

## 2. Vocabulary

### Integration corrections (2026-09-22)

- `GET /v1/tabs/by-token` resolves `Authorization: Tab <token>` to a full tab response; the mobile invitation starts here, without knowing a tab UUID.
- Signed-in join and bind send `Authorization: Bearer <jwt>` and `token` in the JSON body. Both proofs are required to attach an invitation to a new account. Signed-out join still uses the Tab header. An invalid body token never falls back to JWT access.
- Capability paths are redacted from backend access logs.
- JWT tab requests carry `X-Kaata-Party` from the local link, so overlapping
  kaata memberships cannot silently change which side authors a tally. The
  server still requires account/membership authority for that selected party.
- `linked_at_ms` is persisted per party and returned by `/mine`; a reinstall uses
  the original device cutoff, not the tab's creation date or the restoration time.
- Linking the same contact is serialized server-side across phones. Currency
  and editor-or-higher membership are verified before issuing a write capability.
- An optimistic mutation and its outbox operation commit atomically. Earlier
  deferred operations block later ones; a refused operation resets the persisted
  cursor for a full correction. Refused intent is retained in `tab_failed_ops`;
  refused tallies remain visible under “Not sent” without affecting the balance.

- **Tab** — the shared account. `tab_id` (uuid).
- **Party** — one of two sides, `role` `'a'` (creator) or `'b'` (invitee). Each party has a **label** (how they name _themselves_, shown to the other side) and a **capability token**.
- **Entry** — one tally on the tab. Immutable except `status` fields and the `voided_by_entry_id` pointer.
- **Direction** — `a_to_b` means value (goods or cash) moved from A to B: B now owes A more. `b_to_a` the reverse.
- **"I gave" / "I received"** — party P's view of an entry: P is the source of the direction → _I gave_ (`type:'debt'` in mobile terms, balance from P's view increases); P is the target → _I received_ (`'payment'`, decreases).
- **Balance from P's view** = Σ(entries where P is source) − Σ(entries where P is target), over rows with `kind IN ('entry','opening')` and `voided_by_entry_id IS NULL`. Positive = the other party owes P.
- **rev** — per-tab monotonic counter bumped on _every_ change (entry insert, status change, void, party join/label, close). The client cursor. `seq` is the immutable creation order.

---

## 3. Backend

### 3.1 Migration `037_tabs.sql`

```sql
-- 037: mutual tab (Kaata 2.0, 2026-09-21). See docs/mutual-tab-design.md.
CREATE TABLE tabs (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  currency    TEXT NOT NULL,
  rev         BIGINT NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at   TIMESTAMPTZ,
  closed_by   TEXT CHECK (closed_by IN ('a','b'))
);

CREATE TABLE tab_parties (
  tab_id          UUID NOT NULL REFERENCES tabs(id) ON DELETE CASCADE,
  role            TEXT NOT NULL CHECK (role IN ('a','b')),
  label           TEXT NOT NULL DEFAULT '',
  token_hash      TEXT NOT NULL UNIQUE,            -- hex(sha256(token)), vaults.hashInviteToken shape
  account_id      UUID REFERENCES accounts(id) ON DELETE SET NULL,
  vault_id        UUID REFERENCES vaults(vault_id) ON DELETE SET NULL,
  relationship_id UUID,                            -- mobile relationships.id (opaque here)
  install_id      UUID,                            -- last device that acted as this party (push, later)
  joined_at       TIMESTAMPTZ,
  last_seen_at    TIMESTAMPTZ,
  PRIMARY KEY (tab_id, role)
);
CREATE INDEX idx_tab_parties_account ON tab_parties(account_id) WHERE account_id IS NOT NULL;
CREATE INDEX idx_tab_parties_vault   ON tab_parties(vault_id)   WHERE vault_id IS NOT NULL;

CREATE TABLE tab_entries (
  id                 UUID PRIMARY KEY,             -- client-supplied (idempotency); server mints for 'opening'
  tab_id             UUID NOT NULL REFERENCES tabs(id) ON DELETE CASCADE,
  seq                BIGINT NOT NULL,
  rev                BIGINT NOT NULL,
  created_by         TEXT NOT NULL CHECK (created_by IN ('a','b')),
  direction          TEXT NOT NULL CHECK (direction IN ('a_to_b','b_to_a')),
  amount_minor       BIGINT NOT NULL CHECK (amount_minor > 0),
  kind               TEXT NOT NULL DEFAULT 'entry' CHECK (kind IN ('entry','opening','void')),
  note               TEXT,
  occurred_at_ms     BIGINT NOT NULL,              -- author's date, epoch ms (render-time calendar only)
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  status             TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','disputed')),
  status_at_ms       BIGINT,
  dispute_reason     TEXT,
  voids_entry_id     UUID REFERENCES tab_entries(id),   -- set on kind='void' rows
  voided_by_entry_id UUID REFERENCES tab_entries(id),   -- set on the voided original
  UNIQUE (tab_id, seq)
);
CREATE INDEX idx_tab_entries_tab_rev ON tab_entries(tab_id, rev);
```

Rules:

- `seq` and `rev` are assigned inside a `ReadCommitted` tx after `SELECT rev FROM tabs WHERE id=$1 FOR UPDATE` (the sync `PushEvents` pattern). `UPDATE tabs SET rev = rev + 1 … RETURNING rev` gives the new rev; `seq` = `COALESCE(MAX(seq),0)+1`.
- `dispute_reason` ≤ 300 chars, `note` ≤ 500, `label` ≤ 80. Amount parsed from the wire string: `^\d{1,10}(\.\d{1,2})?$`, `> 0`, ≤ `9999999999.99` (mirrors `MAX_ENTRY_AMOUNT`).
- Void rows: `amount_minor` = original's amount, `direction` = the **opposite** of the original, `kind='void'`, `voids_entry_id`=original, `status='accepted'` (a void needs no review). Same tx sets `original.voided_by_entry_id`, bumps both rows' `rev`. Balance excludes both (`kind <> 'void' AND voided_by_entry_id IS NULL`).
- Only a `status='pending'` entry can be cancelled. Accepted/disputed entries → 409 `review_final`; an already-voided entry → 409 `already_voided`. Only `created_by == caller role` may void → else 403 `not_author`. Review/cancel share locks, so simultaneous requests cannot both succeed.
- Accept/dispute only by the _other_ party (`created_by <> caller role`) → else 403 `own_entry`. Only pending entries can change review state; decisions and rejection reasons are final → 409 `review_final`. Identical retries return the existing state without another revision/notification. Voided entries cannot be accepted/disputed → 409 `already_voided`. Opening entries follow the same rules (B can dispute A's opening).
- Idempotent append: `INSERT … ON CONFLICT (id) DO NOTHING`; on conflict return the existing row with 200 (not 201) **only if** it belongs to the same tab and author; otherwise 409 `id_taken`.
- Closed tab (`closed_at`): every write → 409 `tab_closed`; reads still work.
- Uniform 404 `tab_not_found` for: unknown token, unknown tab id, token/JWT not a party, token for a different tab than the URL. Token length guard `len ≤ 512` before hashing.

### 3.2 Party resolution (auth)

Every `/v1/tabs/*` route sits in a group with `authenticator.OptionalMiddleware()` + `httpx.RateLimitPerIP`. The handler resolves the caller's party in this order:

1. `Authorization: Tab <token>` header (OptionalMiddleware ignores non-`Bearer` prefixes → anonymous; the tabs handler reads the header itself). Party = row with `token_hash = hex(sha256(token))`. Must match the URL's `tab_id` when present.
2. Else JWT claims present: party = row for that tab where `account_id = claims.AccountID`, or, failing that, where `vault_id IN (active memberships of claims.AccountID)` (`vault_members.accepted_at IS NOT NULL AND revoked_at IS NULL`). Membership **role** gates writes: append needs `clerk`+, accept/dispute/void/close/label/regenerate need `editor`+ (`sync.RequiredRoleFor`-style rank: viewer 1 < clerk 2 < editor 3 < manager 4 < owner 5). Token callers have full party rights.
3. Else 404.

`tab_parties.last_seen_at` and `install_id` (from JWT claims) are stamped best-effort on every successful resolution (separate statement, errors logged).

`RateLimitPerAccount` must never be used here (fail-closed 500 for anonymous callers).

### 3.3 Routes (`cmd/server/main.go`)

| Method | Route                                    | Limit (per IP)        | Body → Response                                                                          |
| ------ | ---------------------------------------- | --------------------- | ---------------------------------------------------------------------------------------- |
| POST   | `/v1/tabs`                               | `TabCreateLimit` 60/h | `CreateRequest` → 201 `CreateResponse`                                                   |
| GET    | `/v1/tabs/mine`                          | 600/h                 | JWT only (401 otherwise) → `MineResponse`                                                |
| GET    | `/v1/tabs/{tab_id}?after_rev=N`          | `TabReadLimit` 3000/h | → `TabResponse` (entries with `rev > N`)                                                 |
| POST   | `/v1/tabs/{tab_id}/join`                 | 120/h                 | `JoinRequest` → 200 `TabResponse` (full)                                                 |
| POST   | `/v1/tabs/{tab_id}/bind`                 | 120/h                 | token + JWT → binds `account_id`/`vault_id`/`relationship_id` → 200 `TabResponse`        |
| POST   | `/v1/tabs/{tab_id}/label`                | 120/h                 | `{label}` → 200 `TabResponse`                                                            |
| POST   | `/v1/tabs/{tab_id}/entries`              | `TabWriteLimit` 600/h | `AppendRequest` → 201/200 `EntryResponse`                                                |
| POST   | `/v1/tabs/{tab_id}/entries/{id}/accept`  | 600/h                 | `{}` → 200 `EntryResponse`                                                               |
| POST   | `/v1/tabs/{tab_id}/entries/{id}/dispute` | 600/h                 | `{reason}` → 200 `EntryResponse`                                                         |
| POST   | `/v1/tabs/{tab_id}/entries/{id}/void`    | 600/h                 | `{}` → 201 `VoidResponse` (`{voided: Entry, void: Entry}`)                               |
| POST   | `/v1/tabs/{tab_id}/close`                | 120/h                 | `{}` → 200 `TabResponse`                                                                 |
| POST   | `/v1/tabs/{tab_id}/regenerate-link`      | 60/h                  | party A only → 200 `{invite_url}` (rotates B's token; B's existing sessions lose access) |
| GET    | `/t/{token}`                             | none                  | SSR HTML (§3.6). Uniform 404 page for unknown tokens.                                    |

CORS already allows `GET, POST, OPTIONS` + `Authorization` — every web-party call is GET/POST with `Authorization: Tab <token>`. Add `/v1/tabs` (+ prefix) to `admin.adminMutation`. Add the new limit constants to `httpx/ratelimit.go` in the existing const/var style.

### 3.4 Wire shapes

All timestamps are epoch **ms** integers. All amounts are decimal **strings** in major units.

```jsonc
// Entry
{
  "id": "uuid", "seq": 12, "rev": 40,
  "created_by": "a", "direction": "a_to_b",
  "amount": "1250", "kind": "entry", "note": "cement",
  "occurred_at_ms": 1780000000000, "created_at_ms": 1780000000123,
  "status": "pending", "status_at_ms": null, "dispute_reason": null,
  "voids_entry_id": null, "voided_by_entry_id": null
}

// Tab (meta)
{
  "id": "uuid", "currency": "AFN", "rev": 40,
  "created_at_ms": 1780000000000, "closed_at_ms": null, "closed_by": null,
  "you": "a",
  "parties": {
    "a": { "label": "Matee (Saafi Store)", "account_name": "Matee", "joined_at_ms": 1780000000000, "bound": true, "phone": "+93700123456" },
    "b": { "label": "", "account_name": "", "joined_at_ms": null, "bound": false, "phone": "" }
  },                                              // phone (D18): bound account's accounts.phone_e164, "" when unbound/unset — matching only, never identity
  "balance": { "a": "1250", "b": "-1250" },     // from each party's view; signed strings, "0" when settled
  "pending_for_you": 0                            // entries by the other party with status='pending' and not voided
}

// CreateRequest (POST /v1/tabs) — creator becomes party 'a'
{
  "currency": "AFN",
  "label": "Matee (Saafi Store)",
  "vault_id": "uuid|null", "relationship_id": "uuid|null",     // stored on party a (mobile passes both)
  "opening": { "direction": "a_to_b", "amount": "3400", "note": "Balance before linking", "occurred_at_ms": 1780000000000 } | null
}
// CreateResponse
{ "tab": Tab, "entries": [Entry...], "my_token": "…", "invite_token": "…", "invite_url": "https://kaata.af/t/<invite_token>" }

// JoinRequest (POST /v1/tabs/{id}/join) — token = B's; JWT optional → binds
{ "label": "Ahmad", "vault_id": "uuid|null", "relationship_id": "uuid|null" }
// A join by a party that already joined is idempotent (label updated).
// 409 same_kaata when vault_id equals party a's vault_id.
// 409 same_account (join AND bind) when one account would see both sides: the joiner, or an accepted
//   member of the joining kaata, is also party a's account or an accepted member of party a's kaata
//   (e.g. two of your own kaatas). A phone holds one side and /mine returns one side per tab, so such an
//   account restored only one side (Matee, 2026-10-12: refuse it). Later membership is not re-checked.
// 409 currency_mismatch: checked on BOTH sides (D9). Mobile compares the local vault currency first; the server compares
//   the tab currency to ITS vaults.currency (checkContactBinding), which only learns a local change once the
//   vault_setting_set{key:"currency"} event is PUSHED — so mobile pushes before joining and, on a 409, pushes + retries once.

// AppendRequest (POST /v1/tabs/{id}/entries)
{ "id": "uuid", "direction": "a_to_b", "amount": "500", "note": null, "occurred_at_ms": 1780000000000 }
// EntryResponse
{ "entry": Entry, "tab": Tab, "duplicate_hint": { "entry_id": "uuid", "by": "b", "at_ms": 1780000000000 } | null }
//   duplicate_hint (D17): another non-voided entry by the OTHER party with the same amount_minor and the SAME absolute
//   direction, within ±24h of occurred_at_ms. Same direction, not opposite: B pays A 500 → A records "received" (b_to_a)
//   and B records "gave" (b_to_a); that identical pair is what doubles the balance. Opposite directions are the ordinary
//   goods-then-cash pair and net correctly. Nearest by date wins, newest breaks ties.

// TabResponse (GET /v1/tabs/{id}?after_rev=N, join, bind, label, close)
{ "tab": Tab, "entries": [Entry with rev > N, ordered by rev ASC], "full": true|false }
//   full=true when after_rev was 0/absent (client may replace its cache).

// MineResponse (GET /v1/tabs/mine)
{ "tabs": [ { "tab": Tab, "role": "a", "vault_id": "uuid|null", "relationship_id": "uuid|null" } ] }
//   Every open or closed tab where a party has account_id = me, or vault_id in my active memberships.

// Errors: httpx.ErrorCode → { "error": "...", "error_code": "tab_not_found" | "tab_closed" | "not_author" | "own_entry"
//   | "already_voided" | "id_taken" | "invalid_amount" | "invalid_direction" | "label_required" | "reason_required"
//   | "same_kaata" | "same_account" | "role_insufficient" | "not_party_a" | "rate_limited" }
```

### 3.5 Live pokes

- `sync.Handler.Live` subscribes each socket additionally under the pseudo-key `"acct:" + accountID`.
- `liveMsg` gains `TabID string \`json:"tab_id,omitempty"\``; the per-sub channel carries a `liveMsg`value (not a bare vault string) so the writer loop forwards`{"t":"tab_poke","tab_id":…}`unchanged. Vault pokes keep`{"t":"poke","vault_id":…}`.
- `sync.Service.NotifyTab(tabID string, accountIDs []string)` fans `tab_poke` to `acct:<id>` for each id. Exposed to `tabs` through a small interface declared in `tabs` (`type Poker interface { NotifyTab(tabID string, accountIDs []string) }`, `SetPoker`) wired in `main.go` — the `vaults.MembershipInvalidator` pattern. Call **after commit**.
- Recipients for a tab change: the `account_id` of both parties **plus** every active member account of both parties' `vault_id`s (one query).
- Mobile `lib/sync/live.ts`: `LiveChannelOpts.onTabPoke?: (tabId: string) => void`; `handleMessage` dispatches `t === "tab_poke" && tab_id`. Scheduler wires it to `lib/tabs/sync.ts` `requestTabSync(tabId)`.

### 3.6 Web page `/t/{token}`

Go-templated (`internal/tabs/templates.go`, `html/template`, `TestWriteTabPreview -preview-out` like the bill). Served on `kaata.af` via Caddy `@sharessr path /v/* /v1/shared/* /t/* /v1/tabs/*` (add both; the inline script may fetch relative or `PUBLIC_API_BASE_URL`). `Cache-Control: no-store`. `robots.txt` gets `Disallow: /t/`; `apps/web/src/lib/analytics.ts` `safeVisitPath` regex becomes `(i|v|t)`.

- Language: `acceptsPersian(Accept-Language)` picks fa/en for the shell; a small **EN / دری** toggle in the page persists to `localStorage.kaata_lang` and re-renders client-side. Calendar follows language (Jalali for fa), day-first, Afghan month names — copy the bill's inline `fmtDate`/tables. `.num` bidi isolation for amounts; `dir="auto"` on dates.
- OG: `og:title` = `"<other party label> ⇄ <your label>"` (or "Kaata tab" before join); `og:description` = balance sentence from the **link holder's** view ("You owe 1,250 AFN" / "Ahmad owes you …" / "Settled") + "Live tab on Kaata — updates as tallies are added". No og:image (matches bills).
- Body: header (labels, currency chip, "live" dot), balance hero (signed, coloured garnet/emerald by direction, mono), **Add tally** row with two buttons _I received_ (left) / _I gave_ (right) — same invariant as mobile — opening an inline form (amount, note, date defaulting to today), the entry list (newest first; each row: arrow tile, amount, note, date, status pill, and for the other party's pending rows **Accept** / **Dispute** buttons; for own non-voided rows a **Void** link; voided rows struck with "Voided"), "Before joining? Open in Kaata" CTA block: **Open in Kaata** (`kaata://t/<token>`; Android `intent://t/<token>#Intent;scheme=kaata;S.browser_fallback_url=<encoded https://kaata.af/download>;end`) + **Get the app** (store links from `apps/web/src/env.ts` values, hard-coded in the template).
- First visit as an unjoined B: a **join card** asking for their name (label) before anything else; POST `/join`. Stored token: the page keeps nothing — the URL is the credential (D11).
- Polling: `GET /v1/tabs/{id}?after_rev=<rev>` every 10 s while `document.visibilityState === 'visible'`, immediately on visibility change, exponential backoff to 60 s on errors. Writes are followed by an immediate pull. Optimistic UI not required.
- Print: reuse the bill's `@media print` rules (`print-color-adjust: exact`), a "Save as PDF" button.

### 3.7 Module layout

```
internal/tabs/
  service.go        // Service{pool}, Create/Mine/Get/Join/Bind/SetLabel/Append/Accept/Dispute/Void/Close/RegenerateLink, money parsing, balance
  auth.go           // resolveParty(ctx, r, tabID) — token header / JWT membership; role rank
  handler.go        // Handler{svc, webBaseURL, shareBaseURL, apiBaseURL, poker}, JSON routes, mapServiceError
  view.go           // GET /t/{token}: SSR data + OG
  templates.go      // page + 404 HTML (html/template), inline CSS/JS
  service_test.go   // real-Postgres: create/join/append/accept/dispute/void/close, seq+rev monotonic under 2 goroutines, uniform 404, idempotent append, balance vectors, duplicate_hint, role gate for JWT members
  handler_test.go   // httptest: auth resolution order, token-vs-URL mismatch 404, CORS-safe methods, rate-limit wiring smoke
  view_test.go      // TestWriteTabPreview (-preview-out), OG strings en/fa
```

Tests never point at the dev DB (`testutil.ConnectTestDB`).

---

## 4. Mobile

### 4.1 Migration `028_tabs` (`lib/db.ts`)

```sql
CREATE TABLE IF NOT EXISTS tab_links (
  tab_id          TEXT PRIMARY KEY,
  vault_id        TEXT NOT NULL,
  relationship_id TEXT NOT NULL,
  role            TEXT NOT NULL CHECK (role IN ('a','b')),
  currency        TEXT NOT NULL,
  party_token     TEXT,                 -- NULL when only JWT-bound (recovered via /mine)
  my_label        TEXT NOT NULL DEFAULT '',
  other_label     TEXT NOT NULL DEFAULT '',
  other_joined_at INTEGER,
  invite_url      TEXT,                 -- party a keeps B's link for re-sharing
  rev             INTEGER NOT NULL DEFAULT 0,      -- pull cursor = highest rev applied
  closed_at       INTEGER,
  linked_at       INTEGER NOT NULL,
  last_synced_at  INTEGER,
  last_error      TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_tab_links_open_rel ON tab_links(relationship_id) WHERE closed_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_tab_links_vault ON tab_links(vault_id);

CREATE TABLE IF NOT EXISTS tab_entries (
  id                 TEXT PRIMARY KEY,
  tab_id             TEXT NOT NULL REFERENCES tab_links(tab_id) ON DELETE CASCADE,
  seq                INTEGER NOT NULL,
  rev                INTEGER NOT NULL,
  created_by         TEXT NOT NULL,
  direction          TEXT NOT NULL,
  amount_minor       INTEGER NOT NULL,   -- hundredths (integer), unlike entries.amount_afn
  kind               TEXT NOT NULL,
  note               TEXT,
  occurred_at        INTEGER NOT NULL,   -- ms
  created_at         INTEGER NOT NULL,   -- ms
  status             TEXT NOT NULL,
  status_at          INTEGER,
  dispute_reason     TEXT,
  voids_entry_id     TEXT,
  voided_by_entry_id TEXT,
  local_pending      INTEGER NOT NULL DEFAULT 0   -- 1 = optimistic row not yet acked by the server
);
CREATE INDEX IF NOT EXISTS idx_tab_entries_tab ON tab_entries(tab_id, occurred_at DESC);

CREATE TABLE IF NOT EXISTS tab_outbox (
  id         TEXT PRIMARY KEY,            -- op id (uuid); for 'append' == the entry id
  tab_id     TEXT NOT NULL,
  op         TEXT NOT NULL CHECK (op IN ('append','accept','dispute','void','label','close')),
  payload    TEXT NOT NULL CHECK (json_valid(payload)),
  created_at INTEGER NOT NULL,
  attempts   INTEGER NOT NULL DEFAULT 0,
  next_at    INTEGER,
  last_error TEXT
);
```

Also in this migration: nothing else. Separately, `resetAllLocalData` gains `tab_links`, `tab_entries`, `tab_outbox` **and the already-missing `settlements`** in its DROP list.

### 4.2 `lib/tabs/` API surface

```ts
// lib/tabs/types.ts
export type TabRole = "a" | "b";
export type TabDirection = "a_to_b" | "b_to_a";
export type TabEntryStatus = "pending" | "accepted" | "disputed";
export type TabEntryKind = "entry" | "opening" | "void";
export type WireEntry = { id; seq; rev; created_by: TabRole; direction: TabDirection; amount: string; kind: TabEntryKind; note: string|null; occurred_at_ms; created_at_ms; status: TabEntryStatus; status_at_ms: number|null; dispute_reason: string|null; voids_entry_id: string|null; voided_by_entry_id: string|null };
export type WireTab = { id; currency; rev; created_at_ms; closed_at_ms: number|null; closed_by: TabRole|null; you: TabRole; parties: Record<TabRole, { label: string; account_name?: string; joined_at_ms: number|null; bound: boolean; phone?: string }>; balance: Record<TabRole,string>; pending_for_you: number };
// parties[role].phone (D18): the bound account's accounts.phone_e164, "" when unbound/unset, ABSENT from pre-D18 servers — matching only, never identity.
export type TabLink = { tab_id; vault_id; relationship_id; role: TabRole; currency; party_token: string|null; my_label; other_label; other_joined_at: number|null; invite_url: string|null; rev; closed_at: number|null; linked_at; last_synced_at: number|null; last_error: string|null };
export type TabEntryRow = { …columns of tab_entries… };
/** What EntryRow/exports need, attached to Entry as `entry.tab` */
export type TabEntryMeta = { by: "me" | "them"; status: TabEntryStatus; dispute_reason: string|null; kind: TabEntryKind; voided: boolean; local_pending: boolean; other_label: string };

// lib/tabs/direction.ts  (pure; selftest)
export function entryTypeFor(role: TabRole, direction: TabDirection): EntryType;      // 'debt' when role is the source
export function directionFor(role: TabRole, type: EntryType): TabDirection;
export function signedMinorFor(role: TabRole, e: { direction; amount_minor; kind; voided_by_entry_id }): number; // 0 for void/voided
export function tabBalanceMinor(role: TabRole, rows: Iterable<…>): number;
export function tabBalanceSql(roleExpr: string, alias?: string): string;              // SQL fragment mirroring signedMinorFor, for db.ts joins

// lib/tabs/api.ts  (network; uses getBackendUrl; auth = JWT if signed in, else `Authorization: Tab <token>`; 15 s timeout; throws TabApiError{status, code})
export class TabApiError extends Error { status: number; code: string }
export type TabAuth = { jwt: string } | { token: string };
export async function createTab(req: CreateRequest): Promise<CreateResponse>;
export async function fetchMine(): Promise<MineResponse>;                 // JWT required
export async function fetchTab(auth: TabAuth, tabId: string, afterRev: number): Promise<TabResponse>;
export async function joinTab(auth: TabAuth, tabId: string, req: JoinRequest): Promise<TabResponse>;
export async function bindTab(token: string, tabId: string, body: { vault_id; relationship_id }): Promise<TabResponse>; // token + JWT
export async function setTabLabel(auth, tabId, label): Promise<TabResponse>;
export async function appendTabEntry(auth, tabId, req: AppendRequest): Promise<EntryResponse>;
export async function acceptTabEntry(auth, tabId, entryId): Promise<EntryResponse>;
export async function disputeTabEntry(auth, tabId, entryId, reason): Promise<EntryResponse>;
export async function voidTabEntry(auth, tabId, entryId): Promise<VoidResponse>;
export async function closeTab(auth, tabId): Promise<TabResponse>;
export async function regenerateTabLink(auth, tabId): Promise<{ invite_url: string }>;
export async function resolveTabAuth(link: TabLink): Promise<TabAuth>;    // JWT wins; falls back to link.party_token; throws TabAuthUnavailableError when neither

// lib/tabs/db.ts  (SQLite; all functions take no tx and use getDb(); never inside applyEvent)
export async function getTabLinkForRelationship(relationshipId: string): Promise<TabLink | null>;   // open only
export async function getTabLinkForPerson(personId: string): Promise<TabLink | null>;                // active vault, active relationship
export async function getTabLink(tabId: string): Promise<TabLink | null>;
export async function listTabLinks(opts?: { vaultId?: string; includeClosed?: boolean }): Promise<TabLink[]>;
export async function upsertTabLink(link: TabLink): Promise<void>;
export async function upsertTabFromWire(link: Pick<TabLink,'tab_id'|'vault_id'|'relationship_id'|'party_token'|'linked_at'>, resp: TabResponse): Promise<{ newFromThem: number; statusChangedOnMine: number }>;  // applies tab meta + entries, replaces cache when full, clears local_pending rows that now exist, sets rev; emits tab + ledger refresh
export async function listTabEntriesAsEntries(link: TabLink): Promise<Entry[]>;   // mapped to Entry shape with `tab` meta, newest first; includes voided (flagged)
export async function countPendingForMe(link: TabLink): Promise<number>;
export async function insertOptimisticEntry(link: TabLink, e: { id; type: EntryType; amount: number; note; occurred_at }): Promise<void>;  // local_pending=1, seq=-1, rev=0
export async function applyOptimisticStatus(link, entryId, status, reason): Promise<void>;
export async function enqueueTabOp(op: TabOutboxRow): Promise<void>;
export async function listDueTabOps(tabId?: string): Promise<TabOutboxRow[]>;
export async function completeTabOp(id: string): Promise<void>;
export async function failTabOp(id: string, err: string, backoffMs: number): Promise<void>;
export async function listPreLinkEntries(link: TabLink): Promise<Entry[]>;       // local `entries` for the relationship with created_at <= linked_at, deleted_at IS NULL
export async function markTabClosedLocally(tabId: string, closedAt: number): Promise<void>;
export async function vaultHasOpenTab(vaultId: string): Promise<boolean>;         // for the currency-change guard

// lib/tabs/sync.ts
export async function syncTab(tabId: string): Promise<SyncTabResult>;             // flush due outbox ops for the tab (in order), then pull after_rev; coalesced per tab (in-flight + dirty), never throws (records last_error)
export function syncAllTabs(opts?: { discover?: boolean }): Promise<void>;           // cached links, 3 concurrent pulls; explicit calls discover first
export async function reconcileTabsFromServer(): Promise<void>;                    // JWT: GET /mine → upsert missing tab_links (party_token NULL), immediately pull new/newer rows; cursor/close updated by pull only
export function requestTabSync(tabId: string): void;                               // debounced (300 ms) → discover unknown binding, then syncTab
export function onTabApplied(fn: (ev: { tabId; relationshipId; vaultId; newFromThem: number; statusChangedOnMine: number; origin: "pull"|"local" }) => void): () => void;
export function startTabSyncLoop(): () => void;                                    // foreground: start/resume/network recovery, cached tabs every 5 s, discovery every 60 s; background: nothing

// lib/tabs/link.ts  (the product flows; all validation here, screens stay thin)
export async function linkContact(personId: string, opts: { myLabel: string }): Promise<{ link: TabLink; inviteUrl: string }>;
//   preconditions: active vault, canAmend, no open link, vault currency known; computes pre-link balance via signedEntryMinorSumSql;
//   opening = { direction: directionFor('a', balance>0 ? 'debt' : 'payment'), amount: |balance| } or null when 0;
//   POST /v1/tabs (with vault_id+relationship_id when signed in), upsertTabLink, upsertTabFromWire, notify permission prompt (best effort)
export async function joinTabAsContact(token: string, tab: WireTab, target: { vaultId: string } & ({ personId: string } | { newPerson: { firstName; lastName: string|null; phone: string|null } }), myLabel: string): Promise<TabLink>;
//   validates vault currency === tab.currency (TabCurrencyMismatchError), rejects self-referential vault (server 409 same_kaata → TabSameKaataError) and a link one account would see from both sides (409 same_account → TabSameAccountError), creates the person when needed via createPerson (surfacing phone_* results), POST /join (+bind when signed in), upsertTabLink+FromWire
export async function addTabEntry(personId: string, type: EntryType, amount: number, note: string|null): Promise<{ duplicateHint: EntryResponse["duplicate_hint"] }>;
//   optimistic insert + outbox + syncTab; used by entry/new when the person is linked
export async function acceptEntry(link, entryId), disputeEntry(link, entryId, reason), voidEntry(link, entryId), unlinkContact(link) /* = close */, shareTabLinkOnWhatsApp(link, person, lang): Promise<boolean>;
export async function fetchTabPreview(token: string): Promise<{ tab: WireTab; entries: WireEntry[] }>;   // for the join screen (GET with token, after_rev=0)
export function composeTabInviteMessage(lang: LocaleCode, args: { selfName; shopName: string|null; inviteUrl }): string;   // tIn(lang, 'tab.invite.message', …)
```

Errors: `TabCurrencyMismatchError`, `TabSameKaataError`, `TabAlreadyLinkedError`, `TabClosedError`, `TabAuthUnavailableError`, `TabApiError`. `entry/new`, `entry/[id]/edit`, `updateEntry`, `softDeleteEntry` refuse linked contacts with `TabLinkedEntryError` (data-layer guard in `db.ts`, like `SettledChapterError`).

### 4.3 Read-site integration (`lib/db.ts`)

- `selectAllPeopleRaw`: join the contact's tab **open or closed** — `LEFT JOIN tab_links tl ON tl.tab_id = (SELECT t2.tab_id FROM tab_links t2 WHERE t2.relationship_id = r.id ORDER BY (t2.closed_at IS NULL) DESC, t2.linked_at DESC LIMIT 1)` (the open one wins; else the newest closed one). `balance` = `CASE WHEN tl.tab_id IS NOT NULL THEN (SELECT tabBalanceSql('tl.role','te') FROM tab_entries te WHERE te.tab_id = tl.tab_id) + signedEntryMinorSumSql('e', 'e.created_at > tl.linked_at') ELSE <existing local sum> END / 100.0` — the tab's rows plus only the local tallies written AFTER the link (D8); `last_entry_at` = `MAX(local, tab)`; `last_entry_type` = type of the newest by `occurred_at` across both (derive with `entryTypeFor` in JS after the query if simpler); `is_settled` uses the shared sequence marker for linked contacts, and only stays true at zero with no later or unsynced activity (see Shared zero-balance chapters below). New columns on `PersonWithBalance`: `tab_id: string | null` (set once the contact has EVER been linked), `tab_closed_at: number | null` (the only thing distinguishing a live shared account from frozen shared history — the link glyph and the chip key off it), `tab_pending: number` (entries by the other party, status pending, not voided; always 0 once closed), `tab_other_joined: 0|1`.
- `getPerson`: same shape.
- `listEntries(personId)`: if linked → `listTabEntriesAsEntries(link)` (only tab rows; the person screen shows pre-link rows via `listPreLinkEntries`). Bills (`lib/share.ts`) consume `Entry[]` and must **skip** `e.tab?.voided` and rejected rows; exports (`lib/export/*`) keep them as zero-contribution evidence (see the 2026-09-24 decisions above); `listEntriesForExport` (whole-kaata) UNIONs tab rows for linked contacts (voided/rejected originals included, never the void rows themselves) and skips pre-link local rows of linked contacts.
- `createEntry(personId, …)` → if linked, delegate to `lib/tabs/link.addTabEntry` (so `entry/new.tsx` needs no branching beyond the duplicate-hint toast).
- `getSettlementSummary` / `appendEntrySettled` remain private-ledger operations. Open shared tabs clear through `settleSharedTab`; closed shared history remains read-only. Shared chapter boundaries come from server sequence, not business dates.
- `Entry` type gains `tab?: TabEntryMeta`.
- `changeVaultCurrency` (`lib/vault-router.ts`) refuses when `vaultHasOpenTab(vaultId)` → `VaultHasOpenTabError`; settings shows `t('tab.currencyLocked')`.
- `archivePerson` on a linked contact: allowed; the tab stays open server-side and the link row stays (relationship archived). Person screen for archived people is unreachable anyway. Unlink is explicit.

### 4.4 UI

- **person/[id].tsx**
  - Header: third icon button `link-outline` (gated `canAmend`, hidden while the contact is linked). Tapping opens a BottomSheet: `Link with their kaata` → runs `linkContact` with `myLabel = self.shop_name ?? self.name`; on success opens the **share sheet**: WhatsApp (via `shareTabLinkOnWhatsApp`, respecting `getShareLangPref`/OptionSheet ask), Copy link (`expo-clipboard` if present — otherwise skip copy), and shows the link.
  - Linked state: a monochrome chip beside the direction chip: `Linked · Ahmad` (other joined) or `Link sent · waiting` (not joined). Tapping it opens a BottomSheet: `Share link again`, `Regenerate link` (party a only), `Unlink` (destructive, ConfirmDialog with description).
  - Entries card: tab rows via `EntryRow` with `tab` meta; **pre-link rows** under a collapsed fold titled `Before linking · {count}` (reuse the settled-chapter fold visual). Offer clear-page on open shared tabs at zero once every tally is reviewed and synced.
  - Shared rows have no long-press sheet. Own pending rows expose `Cancel tally` only when expanded; incoming pending rows expose inline Accept/Reject. All actions require `canAmend` and an open tab. Accepted/rejected/voided rows have no cancellation or review controls.
  - Ping bar unchanged (bills still work — they snapshot the tab rows).
  - `useLedgerRefresh` + `onTabApplied` both trigger `load`; a `useFocusEffect` also calls `requestTabSync(link.tab_id)`.
- **EntryRow**: no review-state background — rows are white and an opened row is `bgMuted`. A closed pending shared row shows one amber 6px dot before the time; accepted/rejected closed rows and private rows have none. The full status appears after expanding, as the row's first line: a neutral centred pill whose dot carries the state colour (`colors.reviewPending` / `reviewAccepted` / `reviewRejected`; `textMuted` while sending). Accept (black `primary`), Reject and Cancel (white `secondary`) are `Button size="pill"` on the trailing edge, Accept outermost, with a vertical-only `hitSlop` so no tap in the gap between Reject and Accept reaches either, and a wrapping actions row at large text sizes. Cancelled originals and void events are hidden from the list, while their server evidence remains in history exports.
- **PersonRow / home**: subtitle prefix `{n} to review · ` when `tab_pending > 0`; a small `link-outline` glyph (12 px, textMuted) after the name when `tab_id` is set.
- **entry/new.tsx**: unchanged flow; on success with a `duplicateHint`, `queuePendingToast(t('tab.duplicateHint', {name}), 'info')`. Errors: `TabAuthUnavailableError` → inline `t('tab.needsConnection')`.
- **entry/[id]/edit.tsx**: catches `TabLinkedEntryError` → inline `t('tab.editLocked')`.
- **app/t/[token].tsx** (deep link `kaata://t/<token>`, registered as modal): stages `loading` → `preview` (shows the other party's label, currency, balance from B's view, entry count) → `pick` → `joining` → done (`router.replace('/person/[id]')`). Requires a session JWT and a local self; otherwise stash `pending_tab_token` in app_meta and send to sign-in / onboarding; `onboarding/success` and `vault/new` check the stash and `router.replace('/t/[token]')`. Never a dead end:
  - **Suggestion card** (D18): from `parties[other].phone`, the screen suggests who this invitation is — an existing contact of the chosen kaata with the same number → else a device phone-book contact with that number (name from the phone book) → else the invitation itself (name = the other label via `splitName`, phone = that number). "Same number" is EXACT when both sides are E.164 (`+61412345678` and `+93712345678` share their last 8 digits and are two people; a preview match is one tap from binding) and falls back to `phoneKey` only against a national-format number. A phone-book match keeps the book's name but takes the invitation's E.164 number + country when the book holds it nationally, so the created person never normalizes "0412 000 004" against the install default. It sits at the top of `pick`, and inline on `preview` when the kaata is unambiguous (exactly one matching kaata, or the active one matches) so Join is ONE tap: "Will be linked to {name} · {phone}" + "Link with {name}" + "Choose someone else" (opens `pick` WITHOUT the declined card; the new-contact form then prefills only its number). Joining the suggestion creates the person when needed; the sub-line promises the phone-book write only for an invitation-sourced person with contacts access granted. Never auto-joins without a tap. Before creating/joining, mobile best-effort re-sends the local self phone with `updateAccountPhone` so the server has it. The phone disclosure is stated on the Privacy page and in `docs/play-data-safety.md`.
  - **`pick` list** mirrors person/new: the picked kaata's contacts + the device phone book, deduped by `phoneKey`, the same section titles, 80-row cap + hint, permission card and search; the merge is one shared helper (`lib/contacts-merge.ts mergeContactSections`) so the two screens cannot drift (parity pinned in `selftest:tab-join`). The screen's ONE search box is routed by content (`splitSearchQuery`): a number goes to person/new's phone axis, anything else to its first-name axis — never both, because the merge ANDs the two filters and a number fed to both matches nobody. Tapping a device contact joins as a NEW person with that name/phone and the inferred country code.
  - **No kaata in the tab's currency** (D9 holds): `vault/new` and `onboarding/kaata` are opened with the tab's currency PRESET (row stays changeable, one-line hint that the shared account uses it), and the screen also offers to **switch an existing kaata's currency** to the tab's right there — refused (shown locked with the reason) when that kaata has an OPEN tab or the role cannot change settings; when the kaata is EMPTY (zero live entries and no `tab_links` rows) the switch is the primary one-tap action ("no tallies yet, nothing changes"); when it has tallies "Create a {currency} kaata" stays primary and the switch is a secondary row under the heading "Or switch a kaata to {currency}" (trailing "AFN → USD", never the bare current symbol, so it cannot read as a picker) that CONFIRMS first with the explicit relabel warning ("existing amounts will be shown in USD, not converted"); an empty kaata's row stays one tap. A server-anchored kaata whose PATCH fails after the local event was appended counts as switched locally (the applier already mirrored `vaults.currency`), not as a failed switch. After a switch the vault's events are pushed best-effort before joining, with the wait capped at 5 s (the drain continues in the background; a stalled connection must not grey the screen for the 30 s push timeout); on a server 409 `currency_mismatch` the app pushes (capped at 10 s, up to 5 batches) and retries once, then shows "the currency change has not reached the server yet — check connection and retry" rather than the old self-contradicting "your kaata is in USD; this account is in USD". Cancelling the join, or joining by any path other than the create, disarms the `pending_tab_token` + `pending_tab_currency` pair so a later, unrelated `vault/new` is not preset to this tab's currency.
- **app/tab/dispute.tsx** (modal): reason input (required, ≤ 300), inline errors, `disputeEntry`, `queuePendingToast(t('tab.disputed'))`.
- **vault/settings.tsx**: currency row disabled with hint when `vaultHasOpenTab`.
- **i18n**: namespace `tab.*` in `en` and `fa` (Afghan Dari; `کاتا`, `دکان`, `تلفون`). Keys are listed in the implementation; every key in both tables.

### 4.5 Notifications (`lib/tabs/notify.ts`)

- At link/join, ask permission once; create Android channel `tab-updates` first.
  Lazy-load expo-notifications and skip it completely in Expo Go.
- Foreground sync renews `POST /v1/tabs/{id}/notifications` registrations hourly.
  Authentication is the same JWT/capability proof as reading that party. Empty
  token unregisters when permission is revoked. Registration is best effort and
  must never stop ledger sync.
- Server mutations enqueue alerts for the opposite party in their transaction.
  The worker rechecks authorization, retries transient errors, persists Expo
  receipt IDs, and removes DeviceNotRegistered tokens. Jobs expire after 24 hours;
  registrations expire after 30 days without renewal. Delivery is at-least-once.
- Remote payload: generic localized update text plus `{tab_id, rev}`. No labels,
  amounts, notes, invite tokens or action authority are sent to Expo/FCM/APNs.
- When remote delivery is disabled, a background pull can generate a coalesced
  local notification. This fallback cannot wake a suspended/killed app.
- Notification taps resolve the tab's local relationship, switch to its kaata,
  refresh it, then navigate to the contact. The OS notification itself never
  accepts, disputes or changes money.
- **Notification read model (2026-09-28) — "handled means read".** Reads are per
  ACCOUNT and per ROW (`tab_notification_reads`). `POST /v1/tabs/inbox/read` takes
  exactly ONE selector — `{id}`, `{through}` (mark all up to an inbox id),
  `{tab_id, entry_id}` (every notice about that tally, any kind), `{tab_id, rev}`
  (the notice at that revision) or `{tab_id, through_rev}` (every notice of the
  tab with `rev <= through_rev`, the contact-screen form) — and answers
  `{ok:true, marked:<rows newly marked>}`; anything else is 400 `invalid_body`.
  Every form is filtered by the inbox access predicate, so an outsider marks
  nothing, and a notice created after the mark is a new unread row. The app marks
  on a bell/inbox tap, on landing from an OS notification, on accept/reject
  by any path (a cancel marks nothing: the author never had a notice about its
  own tally), and whenever the contact's screen is shown (through the locally
  applied rev), from a durable queue (`lib/tabs/inbox-reads.ts`) that flushes
  right away, on every inbox refresh and after every tab pull. A client that
  knows the notice's rev sends the EXACT `{tab_id, rev}` (OS push payloads carry
  it; a review reads it off the cached row, whose rev only moves with its
  status) and keeps the entry id as a tray hint; `{tab_id, entry_id}` is the
  last resort, because it is unbounded in time and a deferred flush of it would
  read a notice created after the tap. The contact-screen mark requires the route
  focused AND `AppState` active — navigation focus survives the lock screen and
  pulls run there (an OS button's sync, a sweep in flight), so without the gate a
  tally nobody saw would be read, its push dropped and its tray item dismissed;
  returning to the foreground re-marks through the applied rev. A `through_rev`
  the server acknowledged is not re-sent (nor any single rev under it) for that
  account and tab. A 400 `invalid_body` for a tab-form body is version skew (a
  backend without these selectors) and keeps the entry for retry; for `{id}` /
  `{through}` it is a verdict. The cached first page is patched outside any
  focus scope, so a mark flushed while the bell was away still reads as handled
  when it comes back. The OS tray: a handled mark dismisses matching
  notifications; read rows in a fetched page (the other phone's review, the
  server's auto-read) are announced as server reads and dismiss by `(tab, rev)`
  without being sent back; and on return to the foreground and after every pull
  the tray is swept against the local cache, dropping any `entry_created` item
  whose tally is no longer pending / is voided or whose tab is closed.
  Server side, an accept, reject or void marks the ACTING account's own notices
  about that tally read inside the decision's transaction, so a second phone and
  the OS action buttons need no client work. Delivery suppression: at lease time
  the worker deletes a queued push when the subscription's account already has a
  read row for that `(tab_id, rev)`, or when the job is `entry_created` and the
  tally is no longer pending (reviewed/voided) or the tab is closed;
  `entry_accepted`, `entry_rejected`, `entry_voided` and `updated` still send
  unless read. A negative provider ticket or receipt other than
  `DeviceNotRegistered` is re-sent at most ONCE, then the job is dropped; a
  receipt that is not ready yet is looked up again in 15 minutes without counting
  as an attempt; HTTP/network failures keep the exponential backoff within the
  24-hour job life. Rollout order matters: pushing `main` deploys the backend
  (the selectors) before any store build carries the client that sends them.

### 4.6 Sync loop placement

- `TabSync` component mounted in `_layout.tsx` next to `<AutoSync/>`, unconditionally (signed-in or not); it calls `startTabSyncLoop()` and stops on unmount.
- `lib/sync/scheduler.ts`: wires `onTabPoke` → `requestTabSync`; after a successful `syncOnce` on the active vault it does **not** sync tabs (the loop does) — keep the scheduler untouched beyond the poke wiring.
- `recovery.ts` `recoverAllVaults` and `postSignInHousekeeping`: call `reconcileTabsFromServer()` best effort after vaults are restored (so a reinstalled signed-in phone gets its links back).

---

## 5. Test plan

- Go: `internal/tabs/service_test.go`, `handler_test.go`, `view_test.go` (real Postgres). Balance vectors shared with mobile: `apps/_shared/tab-vectors.json` — `[{ role, entries:[{direction, amount, kind, voided}], expected_balance }]`; Go test and `npm run selftest:tabs` both load it (like the Jalali vectors).
- Mobile: `lib/__dev__/tabs-selftest.ts` (`npm run selftest:tabs`): direction mapping both roles; `tabBalanceMinor` vs vectors; `tabBalanceSql` vs JS over an in-memory better-sqlite3? (no — keep SQL pinned by string equality + JS oracle on fixtures); outbox ordering + backoff; `upsertTabFromWire` merge logic (full vs incremental, optimistic clearing, counts) against a stub db layer.
- `npx tsc --noEmit` (mobile) and `go build ./... && go vet ./...` (backend) must pass; `bun run build` (web) unaffected.

---

## 6. Ops / follow-ups

### Account deletion and shared evidence (2 October 2026)

- Deletion removes login credentials, memberships, owned vaults and installation
  self-profile/crash records. It leaves other participants' shared entries, original
  statuses, recorded names, author/reviewer account references, roles and timestamps
  intact. Durable evidence IDs have no live-account foreign key. They are personal
  data, not anonymised records. Old missing attribution remains unknown; migration
  backfill does not invent a reviewer or acceptance text.
- If a party has no remaining directly bound account or authorized surviving
  vault representative, deletion closes the tab with `closed_reason=account_deleted`
  and revokes its invitation tokens. Remaining participants can read/export it.
  Deleting one staff member does not close a represented shop's tab. Pending stays
  pending; no balance is settled by deleting an account.
- Tab mutations lock the actor account before the tab and recheck current authority
  inside the transaction. Deleted installations cannot upload profiles or diagnostics.
  Sync pushes lock the caller and referenced accounts before the vault, preserving
  signed actor bytes while serializing concurrent deletion and upload.
  Account-wide local auth-cache eviction removes other-device cached sessions;
  deployments with multiple server processes still have their normal cache TTL on
  other processes. Database mutation guards remain authoritative.
- Migrations 047/049/050 add installation retirement/receipts, tally evidence and
  immutable signed event actors. Deploy the backend before the new mobile app.
  Mobile migration 031 forces a full tab refresh to populate its new evidence cache.
  Older deleted actor identities cannot be reconstructed from missing records.
- Person PDF/CSV exports distinguish accepted and pending balances, retain rejected
  and cancelled original entries without counting them, and include earlier closed
  periods as archives excluded from the current balance. Whole-kaata CSV remains
  the current journal. Offline decisions are marked as waiting to sync until the
  server records them. These actions are bookkeeping acknowledgements, not a claim
  of verified identity, payment, or a legally enforceable signature.
- The phone erases local records only after an explicit server deletion response.
  A matching signed-session retry can confirm an already committed deletion; a
  separate SecureStore attempt survives automatic sign-out, and a confirmed receipt
  makes interrupted local cleanup resumable at startup without a server request.
  New sign-in bindings supersede old attempts/receipts; local cleanup and binding
  cannot interleave. Arbitrary 401s never authorize erasure. Other offline devices and already exported files
  are not remotely wiped.
- Other phones whose last signed-in account (`installs.account_id`) was the deleted
  one are retired, including phones that signed out afterwards; a phone that later
  signed in to another account is not. Their check-in and every sign-in answer 410. They keep their local ledger and explain
  why, and they erase it only through an explicit, confirmed "Reset this phone",
  which mints a fresh install id without a server request (`resetRetiredInstall`).
  A 410 alone never wipes anything.
- Real-Postgres auth/tabs/sync/check-in/crash tests cover retained history, revoked
  access, concurrency and retired-device uploads. Mobile selftests cover evidence
  persistence, export balances and deletion acknowledgement failures. Device testing
  must include deletion from one of two signed-in phones and restore/export on the
  surviving participant's fresh installation.
- Retention periods and case-by-case erasure grounds remain a legal/product release
  decision. This implementation does not impose an arbitrary purge timer or make
  existing permanent public bill snapshots legally cleared.

### Other follow-ups

1. **Push activation** — delivery code ships in this implementation, but credentials
   are deployment configuration, not source code. Supply Firebase client config
   through `GOOGLE_SERVICES_JSON` (EAS file variable) or ignored
   `apps/mobile/google-services.json`; configure FCM V1/APNs through EAS credentials.
   Set `TAB_PUSH_ENABLED=true` on the backend, and `EXPO_ACCESS_TOKEN` if Expo enhanced
   push security is enabled. Migrations 039 and the worker use per-tab subscriptions,
   not the install check-in table. See `kaata-2-testing.md` before enabling in production.
2. **App Links / Universal Links** — `android.intentFilters` (autoVerify, `https://kaata.af/t/`) + `/.well-known/assetlinks.json` (needs the **Play App Signing** SHA-256 from Play Console → App integrity), `ios.associatedDomains: ["applinks:kaata.af"]` + `/.well-known/apple-app-site-association` (Team ID `2JPK69B8Z2`; Caddy needs `header @aasa Content-Type application/json` inside the SPA handle). Native rebuild.
3. **Privacy/Terms + `docs/play-data-safety.md`**: disclose that a mutual tab (both parties' labels, amounts, notes) is server-held plaintext for both parties and survives either party's account deletion (`ON DELETE SET NULL`). It is NOT deleted on close — closing freezes it and both sides keep it as a read-only record (D8) — so the pages must not promise deletion. If a purge is ever wanted it needs its own decision (both parties' copies die together) and a housekeeping sweep.
4. Admin dashboard: tab counts (later).
5. Two-party payment acknowledgement (D17 v2), separate from the clear-page marker below.

### Shared zero-balance chapters

`POST /v1/tabs/{tab_id}/settlements` accepts an idempotency `id` and
`expected_rev`. Under the tab lock, the server requires current editor authority,
an open tab, an unchanged revision, exactly zero cents and no pending originals.
There must be new original history since the previous marker. The response carries
`settlement` and `tab`; normal full/incremental pulls also carry `settlements`.

Migration 051 stores each marker's `through_seq`, actor snapshot and server time.
It increments tab revision without altering entries, acceptance, money or tab
closure. A marker records one participant clearing the page; it is not a payment,
signature or joint declaration. Marker attribution survives account deletion with
the existing shared evidence. Same-ID retries return the original marker, subject
to current authority and the original actor/party.

Mobile migration 032 caches markers and resets tab pull cursors for a full reload.
`settleSharedTab` syncs first, refuses an unseen revision or remaining outbox work,
and only caches a marker after the server acknowledgement. New, backdated and
unsynced entries remain outside the old chapter because shared boundaries compare
server sequence. A balance mismatch opens the full history instead of hiding it.
The home settled indicator requires zero with no new or unsynced activity.

Full history and PDF/CSV statements include clearing actor and time, including
archived tab periods. Cancelling hides the row in the tally screen but preserves
its evidence in statements and the server journal.

Validation: real PostgreSQL settlement tests cover cents, pending/stale guards,
authority changes, retries, concurrent writes and account deletion. Mobile tests
cover cache pulls, chapter filtering, home indicators, exports and online clearing.
Device QA still needs two phones clearing a shared ledger, recording a backdated
entry, and confirming the peer refresh and exported history.
