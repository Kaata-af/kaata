# Multi-currency shared customer accounts

New shared-account invitations cover the creating customer's configured and
recorded currencies together. The creator chooses a recording mode once and
sends one invitation. The recipient chooses one Kaata/contact and explicitly
joins once. There is no currency picker before creating this invitation.

Every denomination still has its own ordinary tab. Amounts, balances, credit
limits, reviews, source history, settlement boundaries and exports are never
combined or converted across currencies. Existing independent invitations and
their immutable recording modes are not merged or rewritten.

## Personal Home visibility in 3.2.0

A shared customer's visibility belongs to the signed-in account, vault and
relationship across every currency and period. Hiding applies only to the
Home list. Search, direct links, notifications, exports, totals and every
other person's view keep using the original data. New activity leaves the
choice in place. Keep ordinary private customers on the archive flow.

`GET /v1/vaults/{vault_id}/shared-customer-list-preferences` returns
`{"preferences":[]}` or an array of rows like the following one.

```json
{
  "relationship_id": "149991f6-fe43-4327-b2d5-7185c7698a52",
  "hidden": true,
  "changed_at_ms": 1798304400000,
  "mutation_id": "4a342934-30b5-463c-9438-5cb38257cb62",
  "has_new_activity": true,
  "pending_for_you": true
}
```

`PUT /v1/vaults/{vault_id}/shared-customer-list-preferences/{relationship_id}`
takes only `hidden`, `changed_at_ms` and `mutation_id` and returns the winning
row with HTTP 200. Send the original UTC millisecond time of the edit and
its UUID on every retry. Later edits win, with UUID order breaking ties.
Keep a shown row (`hidden: false`) so replaying a lost hide response cannot
hide the customer again. Each client advances the time past its last known
choice. Cross-device ordering assumes reasonably synchronized clocks.
The server rejects timestamps more than five minutes ahead with 400
`invalid_preference`.

All active members who can view shared customers, including viewers,
can use this preference. Removed or restricted seats receive 403.
An unrelated or private relationship gives 404 `not_shared_customer`.
Both open and closed periods qualify. A cancelled, unused invitation alone
does not make a private customer shared.

For hidden rows, `has_new_activity` reports entries created by the other
side after the choice, using server creation time even for backdated entries.
`pending_for_you` reports any unvoided incoming pending tally on an open
period, including older ones. Clients expose a local `queued` flag while a
choice awaits delivery. The server stores these preferences independently
of ledger events. Older clients continue to show the original list.

## Storage and protocol

Backend migration `072_multi_currency_tab_groups.sql` adds `tab_groups` and the
nullable `tabs.group_id`. Mobile migration 047 adds nullable `tab_links.group_id`.
Existing rows remain ordinary single-currency tabs.

Group routes use `/v1/tab-groups`: Create, `by-token`, Get, Join, `currencies`,
Close and `regenerate-link`. Full responses contain group metadata and ordinary
per-currency tab responses. Each party's `linked_at_ms` is the authoritative
cutover for that currency; clients must not substitute invitation creation time
or the party's Join timestamp.

The group invitation has a separate `g_` token namespace under `/t/`. Its public
landing remains an app invitation, with generic social artwork. Before Join,
the authenticated invitation preview exposes labels, mode and currency names;
it does not return balances, entries, phone numbers or contact/book bindings.
Full records require the bound participant's ordinary account/book authority.

Creation persists an exact request UUID, cryptographic invitation token and
payload before sending. Join also persists its exact destination and request.
Retries reuse them, including after a lost committed response. The server stores
token and request hashes. Discovery of that exact group must retire its matching
local pending draft; an unrelated group or an ambiguous network result is not
proof that a draft can be discarded. Older group metadata and URL-free responses
cannot replace a newer invitation URL.

Create and Join are all-or-nothing transactions. Close and invitation rotation
also operate on the group together. Account deletion closes group sharing and
retires invitations while retaining the surviving party's authorized history.

## Preserving existing records

Creation validates every currency's opening against the current source under
the same book/contact locks used by private sync. Its currency set must include
the authoritative configured/recorded set. A stale amount, missing denomination
or cutover earlier than its source's recording time refuses the entire request.
Business dates are not recording cutovers.

Before Create or Join, the app requires the contact's applied financial source
to be acknowledged by the server. After preparing history receipts, a short
local writer transaction checks the source and persists the pending request
together. No network request holds the writer lock. Private changes cannot race
between the opening snapshot and the pending invitation's write fence.

Joining cannot silently replace an existing nonzero recipient balance with a
different opening. Notification-only modes require the carried source to match.
For the initial grouped implementation, review-mode Join conservatively refuses
a nonzero recipient source rather than changing it into a pending balance.
Existing records remain untouched on these refusals. This restriction is local
to the new grouped flow; legacy invitations retain their existing behavior.

An untouched invitation can be cancelled without turning its creator's private
records into proposals or erasing their balances. The pending opening withdrawal
is coordinated for every leg.

A genuinely new currency can be activated through the existing joined account
when neither side has private, settled, corrected, deleted or shared source
history to absorb. Existing history needs a source-checked invitation instead;
the automatic activation refuses it. Unsupported or offline activation never
falls through to a private tally. Contact currency choices include active group
currencies without silently changing the Kaata owner's signed settings. Extending
currencies also refuses if an original participant identity is no longer present;
existing authorized history remains available to surviving members.

The three modes remain `review`, `notify`, and `notify_one_way`. The one-way
recipient can view and receive notifications; adding another currency cannot
bypass that restriction. Financial operations continue to target the exact leg.

## Compatibility and rollout

Apply backend migrations through `127_abandoned_shared_invites.sql` and update
the API before releasing the clients with unfinished-invitation recovery.
**Keep private** cancels an unaccepted invitation for the same customer across
its currencies. If the creation reply was lost, the server either reserves that
exact request so a retry cannot create it, or the client cancels the existing
unaccepted invitation. An accepted join requires the shared-account controls.

Private customer details and tallies remain available after cancellation. A
cancelled invitation’s copied opening does not make an empty customer appear on
Home. The same customer is still available in **Find or add**.

New clients probe `multi_currency_tabs` and send `X-Kaata-Tab-Group: 1` on tab
and book-sync requests. Existing ungrouped books and invitations remain usable
by their existing clients. A book with grouped history requires an aware client
to restore or sync it, including after sharing closes. Authorization precedes
compatibility disclosure.

Private financial event intake refuses active grouped contacts even when a
caller supplies the compatibility header. Duplicate stored history remains
idempotent. Local private creation/edit/delete/settlement also refuse an active
group or an unresolved group-creation or Join outcome. Refusal retains the
original records and does not create a new signed financial intent. A restored
contact stays marked incomplete until every currency's required historical
period has synced; exports also refuse incomplete history.

This feature does not change onboarding into a multi-currency form. A group
invitation can seed its existing single default-currency field; the eventual
join attaches every group currency without replacing the chosen Kaata default.

## Validation

Backend group and sync tests use an isolated PostgreSQL instance with the full
migration chain. Mobile tests exercise group creation/join, exact cutovers,
ambiguous retries, cache restoration, currency admission and native-screen
callbacks with synthetic accounts. Existing history, export, role, credit,
notification and unused-invitation suites remain regression checks. Production
records, messages and store distribution are not part of these tests.

October 28 verification completed 1,112 server checks with no assertion failures,
39 mobile selftest suites plus TypeScript, and 219 web tests plus TypeScript.
The initial server run reached its time limit; all 169 unfinished top-level
tests were inventoried and resumed successfully. Only the optional bill-preview
writer and manual scratch reimport rehearsals skipped. The disposable PostgreSQL
instance used faster commit settings for the remaining checks; these tests
verify transactions and source preservation, not machine-crash durability.
No physical-device test, mobile build or store submission was performed.
