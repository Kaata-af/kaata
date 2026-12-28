# Inventory sizes (from 3.3.0)

## Product

Keep the original `unit`, `opening_milli`, `low_milli`, `price_minor` and `cost_minor` in their original unit forever. An optional `sizes` array on the product revision enables whole goods. Example for an existing carton product with six trays of 30 eggs each:

```json
{"unit":"carton","sizes":[{"id":"00000000-0000-4000-8000-000000000001","name":"piece","factor":1,"price_minor":1000},{"id":"00000000-0000-4000-8000-000000000002","name":"tray","factor":30},{"id":"00000000-0000-4000-8000-000000000003","name":"carton","factor":180}]}
```

Start with 2–12 sizes in increasing order. The first factor is 1. Each next factor is an integer multiple of the previous one, up to 1,000,000. Include the original unit once, with its price still on the product. Names are unique free text up to 20 characters. Each size has a stable UUID `id`. Manage stock can rename sizes, correct or remove unused sizes, or mark a used size `retired:true` and replace it with a new ID, even under the same name. Only active names and factors must be unique. Keep retired rows after active rows. The original unit remains active under its fixed name. Its factor locks when the product has opening stock or a movement. Decide the smallest unit when enabling sizes. Removing the last unused extra size may leave one active size. A product without sizes keeps all existing decimal behaviour.

## Movements and money

`qty_milli` and `unit_minor` describe the chosen size. Add `size_id:"00000000-0000-4000-8000-000000000002", size:"tray", size_factor:30` to a stock line and its matching printed bill item. Adjustments use the same snapshot with signed `delta_milli`. One line per product and size is allowed, e.g. two cartons and five pieces on the same bill. An absent snapshot always means the original unit, including earlier and still-offline entries. No history rewrite. Count movements as integer thousandths of the smallest size. Whole goods require an exact whole smallest-unit result. New size selections take whole quantities. Inventory view returns `on_hand_milli` and movement deltas in smallest units. Use the smallest label for these and split largest first. A negative balance remains possible.

A missing price suggests the original price scaled by the ratio, rounded half up. Override the actual quoted price freely. Cost always comes from the original unit. For a sized sale, `unit_cost_minor` snapshots that original cost in the sale currency and `cost_factor` snapshots how many smallest units it covers. Multiply by quantity and size factor before division. Accumulate fractions across sales before rounding profit. Ordinary lines retain their existing rounding and unknown-cost rules. Tally links have no costs.

## Rollout

Apply server migrations 169–171 first. Phones from 3.3.0 send `X-Kaata-Inventory-Units: 1`, the website sends `2`. After the first sized product in a book, incompatible clients receive the existing access denials for Inventory and Transactions. These clients cannot safely interpret a partial catalog, per-size costs or a mixed history. Customer ledger sync remains separate. Pending work stays on the phone for upgrade. A disconnected old phone can still show its last cached data. Sync and update stock and transaction devices before enabling sizes. No server change can erase a disconnected cache.

The website sent `1` for a while although its forms still dropped the size of a saved line, so 2 trays (60 pieces) became 2 cartons (360 pieces). Browsers keep such a page open for days. The server therefore reads `1` with an `Origin` header as a page that doesn't know sizes, see `KnowsInventorySizes` in `internal/httpx`. In a book with sizes that page can't read Inventory and Transactions, and its writes get 426 `inventory_upgrade_required`: it shows Reload and keeps its unsent work. Old phones still get 503 and try again later. Books without sizes notice nothing. Deploy this website before the first phone with sizes is released.

## A size is never lost

Changing a saved purchase, sale, bill, correction or tally must repeat each line's `size_id`, `size` and `size_factor`. When a stored line of a product has a size, and the new version has a line of that product without one while the sized line is gone, the server refuses the write: `transaction_conflict` or `inventory_conflict` with `"reason":"size_conflict"`. The same goes for a product that comes back without its `sizes`. The website keeps the refused work under Not sent and says why. The server doesn't put the old size back by itself: the old page showed the 2 trays as 2 cartons, so a changed number could mean either, and a page that gets back something else than it sent would send it again forever. `TestSavingAgainNeverLosesASize` and `TestBillNeverLosesASize` pin this on the server, `stock-sizes.test.tsx` and `web-outbox.test.ts` on the website.

Phone and web share `apps/mobile/lib/inventory-units.ts` through web `mobile-domain.ts`. Use `validateSizes`, `validateSizeChange`, `originalFactor`, `baseUnit`, `convertMilli`, `splitQuantity`, `suggestPriceMinor`, `sizeFields`, `stockLineForSize` and `unitSuggestions`. Use `inventoryView` for counts and `profitOf` for profit. Use `checkInventoryDevices` before the first activation for an owner-only list of members and their last reported mobile versions, including unknowns. Pass the optional size ID to `addBillProduct` and web `addPOSProduct` after quantity, and to `prepareTrade` as `draft.sizeId`. Key draft lines and prices by `stockKey(line)`. For a tally use `stockLineForSize(product, id, qtyMilli, "in" | "out")`. Price a movement using `source_milli ?? delta_milli` in `size ?? product.unit`. Label stock and thresholds with `baseUnit(product)`. Multiply `low_milli` by `originalFactor(product)` before comparing it with stock. Stock-only views use `stockInCurrentUnits` on cached totals with the factors from that same response.

## Before the first size

On mobile check `hasInventorySizes(session, vault)`. On web check all confirmed products, including archived ones. Only the owner may add the first size in a kaata, because it can’t be taken back and closes Inventory on every member’s older phone. The server answers anyone else with a conflict. After that, everyone who manages the goods may add sizes. For the first activation ask the owner to run `checkInventoryDevices(vault)` on mobile or `checkInventoryDevices(ctx)` on web. Match each `account_id` with the member list. Show the platform and last reported version. Flag `older === true` for update and `older === null` for manual checking. The list cannot verify that a phone synced or that every offline device reported its version. A failed check gives no assurance. Suggested copy follows.

> **Turn on sizes for this kaata?**
>
> Sync every phone first. Update [names and phones older than 3.3.0] and check [phones with unknown versions]. Until each phone updates, Inventory and Transactions will stay closed on it for this kaata. Your records are safe.
>
> Check phones · Turn on sizes

Old apps may show a generic access or load error. The denial also affects views that depend on the transaction book. A write racing activation receives a retryable response. On upgrade, sync again to regain access and send queued work. Test the released SQLite upgrade with `npm run selftest:inventory-units` from `apps/mobile` in a checkout containing commit `9c37abbf`.
