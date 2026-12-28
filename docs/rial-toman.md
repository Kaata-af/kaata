# Change a kaata between Rial and Toman

**Website first.** 10 Iranian Rial (IRR) = 1 Toman (IRT), always. No exchange rate or fee. The owner previews the whole change and confirms once.

Current code references use `B` = `apps/backend/internal`, `S` = `B/sync`, `M` = `apps/mobile/lib`, `W` = `apps/web/src/lib`.

## One change, one history

Append **one event signed by the owner's device** with direction, request ID, book version and reviewed server sequence and revisions. Never rewrite signed events. Readers convert the winning amounts at that boundary once, including snapshot-only rows. Preserve original units and field clocks for replay. Later writes carry the new version, even when backdated. (`M/projection/index.ts`, `S/project.go`, `S/snapshot.go`)

A batch of ordinary `entry_amended` corrections can partly succeed, cannot edit locked history and misses separate records such as bills. Opening another kaata carries net balances but separates customers from their history, permissions and cash book. (`S/service.go`, `W/web-projection.ts`, `S/book_transactions.go`)

## What changes

Convert only IRR. Add existing IRT unchanged. Leave other currencies alone. Reverse the roles going back. Block the whole switch if merging would net opposing balances for one customer, change which rows are settled, conflict with credit rules or make cash counts ambiguous.

| Record | Rule and evidence |
| --- | --- |
| Private tallies and settled periods | Convert amounts and period units together. Keep IDs, dates, closed chapters and exclusions. Deleted and rejected rows stay excluded. Keep deleted tallies, voids and cancellations in their original units through conversion and undo. Show originals in audit history. `M/projection/entries.ts`, `S/snapshot.go` |
| Transactions and bills | Convert sales, purchases, income, expenses, line prices, totals, monetary discounts, paid and outstanding amounts. Preserve quantities and percentages. Recheck line arithmetic and the linked debt. `M/transaction-model.ts`, `S/bill_link.go` |
| Links | Already sent bill snapshots stay exactly as issued. Live statements and new bills read converted amounts. `B/shared/service.go`, `S/live_link.go` |
| Cash book and hawala | Convert day keys, openings, counts, matching marks, exchange legs, principal, commission and both settlement amounts. Rebuild from linked cash and ledger sources once. Preserve missing counts versus zero. `M/cash-book-model.ts`, `S/hawala.go` |
| Goods and sizes | Convert active and archived prices, costs, size overrides and sale price/cost snapshots. Keep quantities, factors and missing costs. Recalculate stock value and profit. `M/inventory-units.ts`, `M/inventory-report.ts`, `M/profit.ts` |
| Credit and alerts | Convert default and customer collect/pay caps and alert thresholds. Preserve inheritance, direction and enforcement. Recompute watches without sending fresh crossing alerts. `B/credit/credit.go`, `B/credit/alerts.go` |
| Own rates and balance conversions | Keep quotes already stored in IRT. Change the display unit. Scale only the affected transfer legs, never reprice the pair. Block cash or balance exchanges that would collapse to one unit. `B/rates/between.go`, `M/rates-model.ts`, `M/transfer-model.ts` |
| Reminders | Keep personal schedules and due dates. Refresh amounts from current balances. Pause local recurring postings until upgrade and exact conversion of their templates. `M/customer-reminders.ts`, `M/recurring-store.ts` |

**Shared accounts.** Refuse the switch for a pending, open or closed IRR or IRT period, or when a customer whose records will change belongs to an active sharing group. Name each affected customer. An unrelated AFN invitation alone is safe. Leave both parties' shared records untouched. (`B/tabs/groups.go`, `S/rial_switch.go`)

## Proof and recovery

Parse major-unit `amount_afn` into integer hundredths. Fields ending in `_minor` already count hundredths. Divide by ten only with zero remainder. 1 IRR becomes 0.10 IRT, 1.20 becomes 0.12, and 1.23 blocks the switch. Multiply by ten going back. List every inexact value, overflow or broken link. Never round or distribute a difference. (`M/money.ts`, `W/web-balances.ts`)

Before saving, independently recompute current and proposed totals in Rial hundredths (`IRR + 10 × IRT`). Compare each customer's given, received and net, total collect and pay separately, and each day's opening, in, out, expected, counted, difference and carry. Include derived bill and stock amounts. Any mismatch or incomplete source stops everything. (`M/db.ts`, `W/web-balances.ts`, `W/web-cashbook.ts`)

**Owner only, online.** Lock the book across all writers, recheck ownership, versions and totals, then commit event, dependent revisions, settings and undo receipt together or roll back everything. A competing change requires a fresh preview. On retry return the stored result for the same ID and payload. Reject changed content. (`S/service.go`, `S/permissions.go`, `B/tabs/groups.go`)

**Undo** has no time limit until the next financial or settings change. Append a compensating event restoring the exact prior split and settings. Afterwards **Back to Rial** runs a new checked conversion of all current IRT, including intervening entries and pre-existing Toman. Never discard later work. (`S/project.go`, `S/snapshot.go`)

## Phones and rollout

**Closed by default.** Leave `KAATA_RIAL_PHONES` unset. The original web-only check still applies, including old phone history. Only after the repaired release is public and device checks pass may an operator set it to `1` at server startup. Keep conversion in the website's owner settings. The phone handles review and recovery. Books that have never used IRR have no switch.

3.3.0 and 3.3.1 could consume a clean snapshot, but a transaction read could get ahead of the ledger, a stale form could still save, a recurring plan stayed active and unconfirmed peer money could survive in the old unit. 3.3.2 is a separate startup repair. The minimum is currently 3.3.3, defined once by `minimumRialPhone` in `S/rial_phones.go` and returned in the owner's preview. No client version number is changed here.

- Before confirmation, open every phone online and let it finish syncing. The owner sees each current member's phone, model, version and last observed sync for this book. The server checks installs, vault devices and event authors. Removed devices, revoked credentials without a live replacement, deleted accounts and former members are excluded once rollout is enabled.
- A phone must have a recognized version at or above the minimum and a pull within 15 minutes with its durable cursor at the reviewed sequence and no reported waiting work. The server records the requested cursor, since a phone can die before saving a response. Missing observations, unknown versions and lag block. An old client may have no known last sync. A recent observation cannot prove that no edits happened afterwards.
- After 90 days without activity across the known sources, a phone can be set aside only by an explicit owner confirmation that it is no longer used. This covers lost and replaced phones without silently ignoring them. Recheck the set and status of devices on submit. A changed set needs another preview. An inactive returning phone still faces the same compatibility and version checks.
- On a switched book, even after undo, a phone needs both `X-Kaata-Rial-Toman: 1` and `X-Kaata-Rial-Phone: 2`. HTTP 426 still protects old clients, including 3.0.1, 3.1.1, 3.2.0 and 3.2.1. The web exception checks the authenticated install. Stale financial writes and phone feeds must refresh. Recheck at the database boundary, including delayed replies on the phone. Unswitched books retain the old compatibility paths. Device claims alone cannot authenticate a build.

### On the phone

A switch is a snapshot barrier. The seed transaction checks the prior version, replaces the ledger settings, restores periods and person defaults, clears old independent feed caches and pauses disabled recurring plans with their original amounts. A restart can finish the tail before updating the cursor. Home announces the change until acknowledged. Nearby sync stops on converted or held books since a peer vector cannot establish an identical conversion boundary.

An exact signed event seen on authenticated pull before the barrier answers a lost receipt. Never insert a late event into reviewed history based on a request version. That header is outside the signed event.

For a single forward change in either direction, the phone may offer its own signed, unmodified standalone private tallies on existing customers. Each original is retained in the local log and taken out of the retry queue in the same transaction as its review record and the new snapshot. The review is private to the account, install and kaata. The phone shows the old and exact new amount outside the confirmed balance. One explicit tap creates new signed entries. Each has deterministic IDs and commits its answer with the posting, so a retry skips completed rows. An answer means recorded locally. Normal server admission and sync still apply. A newly enforced credit limit leaves the draft unanswered.

If any row is unsafe, the seed rolls back. Home shows the held work and keeps the old book readable, including after restart. This covers an active push, a missing or damaged proof, a peer row, a fractional result, undo or several missed switches, unsynced customers or separate notes, linked bills, goods, cash, hawala and pending policy edits. An embedded plain tally note can travel with the tally. A later pull may recover an exact receipt or finish a stopped push. Other conflicts require checking both books with the owner. Do not clear storage, guess a conversion or enter a duplicate. A pending phone may itself block an undo. There is no automatic merge or discard for those cases. Keep rollout off until the manual recovery procedure is verified.

### Reproduce without customer data

Use an isolated Postgres test cluster and an empty temporary directory shared through `KAATA_RIAL_FIXTURES`. Never point the test database at a live system. From each app directory, run the following checks in order, using the workspace's heavy-check wrapper where applicable.

1. Backend with `POSTGRES_TEST_URL` set to the disposable database — `go test ./internal/sync -count=1 -run TestRial`. This includes a 302-entry book with an Android install, website use and one stale phone.
2. Mobile — `node node_modules/tsx/dist/cli.mjs lib/__dev__/rial-phone-selftest.ts`. This uses the Go handler responses, file-backed SQLite, separate processes for restart and peer storage, and the historical 2.3.6 migration and restore sources from `d6153bdb`. Keep local Git history available. Run `node node_modules/tsx/dist/cli.mjs lib/__dev__/rial-review-ui-selftest.ts` for the three-language review screen.
3. Web — `bun test src/lib/rial-phone.test.ts src/lib/rial-toman.test.ts src/pages/workspace/RialSettings.test.tsx`. Remove the synthetic captures and test cluster afterwards.

The phone harness supplies native adapters and the fixture owner's applied registers. It replays HTTP responses and exercises the peer storage boundary. It does not demonstrate a live Bluetooth handshake, native background execution, a complete signed membership chain, or rendered navigation. Before rollout, test Android and iOS release builds on two devices. Check all open forms and screens, lock and restart during recovery, offline work and reconnection in both orders, the background peer service, backups, interrupted review, and continued access to unrelated books.
