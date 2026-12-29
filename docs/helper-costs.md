# Hiding purchase costs from a helper (parked)

An owner can hide costs for each helper. Leave existing grants unchanged by default.
While hidden, pause Manage, buying, product edits and stock corrections. Restore the
original grants when switched back. With Record stock and Daybook, keep counter,
bill, credit and offline sales, products, selling prices, quantities and sales history.
Keep supplier ledgers and Cash Book access as granted. Explain that payments to
suppliers remain visible as cash amounts, without goods, prices or purchase links.

Enforce this on the server. Exclude costs, profit, stock value and purchase bills
from sync, history, Daybook, search, exports, helper backups, shared files and
supplier bill links. Warn the owner which devices need updating as for sizes.
Give older clients the existing no-inventory and no-Daybook responses. An offline
device can keep previously downloaded data until it reconnects. Purge it then,
including caches, without losing queued sales. Already shared copies cannot be recalled.

## Why a missing cost changes profit

Paths below are under `apps/`. The phone (`mobile/lib/bill-draft.ts:328`) and web
(`web/src/pages/workspace/stock-draft.ts:166`) freeze `unit_cost_minor` and the
size divisor `cost_factor` on sale stock lines. Cost can come from the first eligible
purchase by date and ID (`mobile/lib/inventory-model.ts:319`) and the bill's exchange
quote (`mobile/lib/exchange-rate.ts:31`). The server preserves costs on edits
(`backend/internal/sync/book_transactions.go:503`). A missing snapshot makes
`mobile/lib/sale-cost.ts:50` estimate from today's same-currency catalog or return
unknown. Sell for 100 at cost 60 offline, then sync after cost rises to 80.
Estimated profit becomes 20 instead of 40. A displayed bill rate alone cannot
identify the historical cost.

## Build and test in order

1. Issue an opaque reference bound to the shop, product and immutable cost basis.
   Queue it with the sale-time quote and size details. Hidden clients send no cost,
   including zero. Resolve once on the server, preserving unknowns, edits and retries
   (`backend/internal/sync/book_transactions.go:539`, `book_checkout.go:99`, `bill_link.go:83`).
   Compare owner and helper profit after offline price, size, purchase and rate changes.
   Test wrong-shop references, lost replies and pre-switch queued sales accepted once.
2. Send purchase quantities separately alongside visible sales, plus cash-only
   payments. Cash and stock both read transactions (`mobile/lib/cash-book-store.ts:196`,
   `mobile/lib/inventory-model.ts:447`). Existing net totals replace all movements
   (`backend/internal/sync/inventory.go:250`). Test drawer and stock parity through
   edits, deletes, partial sync and reconnects on both clients.
3. Test every grant, old devices, cache removal, restore, all disclosure paths and
   switching back. Enable the switch only when every permitted sale still works.
