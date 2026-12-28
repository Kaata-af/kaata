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

3.0.1, 3.1.1 and 3.2.0 support individual corrections but lack the switch capability (`M/currency-sync.ts` at `f64e7537`, `bd641457`, `9c37abbf`). Before switching they show original units as usual. Afterwards return HTTP 426 before any incompatible member, including owner or viewer, reads, writes, syncs or restores this book, even after undo. Cover limited views, metadata, tabs and separate financial APIs. Other books work. Old apps may show a generic error. (`S/currency_compatibility.go`, `W/web-sync-headers.ts`)

Online or offline, old caches retain original labels and amounts, possibly stale. Old phones can still edit locally and sync with each other. Warn and sync first. Preserve stale queues outside confirmed balances. On upgrade reconcile receipts, then review and re-sign outstanding work in current units. Preserve backups. Restore the saved version and replay later changes once before showing current totals. (`M/mesh/anti-entropy.ts`, `M/db-backup.ts`, `M/restore.ts`, `W/web-outbox.ts`)

- **Server** — implement locking, proof, replay, version checks, compatibility gates and recovery.
- **Web** — ship preview, blockers, confirmation, retry and undo. Both clients replace IRR with IRT in enabled choices, book and customer defaults, filters and exports. Keep converted rows visible. History and `legacy_currency` must never re-enable IRR. Keep the latter for untagged records. (`M/currency.ts`, `M/person-currency.ts`, `W/web-ledger.ts`)
- **Phone** — rebuild all views together, recover queues and gate foreground and Android background peer sync at each batch. Test all three released versions and offline restore.

**First release.** Hide the feature on books that never used IRR. Offer a preview within existing permissions. Until compatible phones ship, restrict confirmation to verified web-only books. Reported versions cannot prove offline queues are empty. (`S/rial_switch.go`)
