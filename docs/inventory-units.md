# Inventory sizes (after 3.2.0)

## Product

Keep the original `unit`, `opening_milli`, `low_milli`, `price_minor` and `cost_minor` in their original unit forever. An optional `sizes` array on the product revision enables whole goods. Example for an existing carton product with six trays of 30 eggs each:

```json
{"unit":"carton","sizes":[{"name":"piece","factor":1,"price_minor":1000},{"name":"tray","factor":30},{"name":"carton","factor":180}]}
```

Supply 2–12 sizes in increasing order. The first factor is 1. Each next factor is an integer multiple of the previous one, up to 1,000,000. Include the original unit once, with its price still on the product. Names are unique free text up to 20 characters. Existing names and factors stay fixed. Add more sizes and edit prices through Manage stock. Decide the smallest unit when enabling sizes. A product without sizes keeps all existing decimal behaviour.

## Movements and money

`qty_milli` and `unit_minor` describe the chosen size. Add `size:"tray", size_factor:30` to a stock line and its matching printed bill item. Adjustments use the same pair with signed `delta_milli`. Keep the existing one line per product per source. An absent pair always means the original unit, including earlier and still-offline entries. No history rewrite. Count movements as integer thousandths of the smallest size. Whole goods require an exact whole smallest-unit result. New size selections take whole quantities. Inventory view returns `on_hand_milli` and movement deltas in smallest units. Use the smallest label for these and split largest first. A negative balance remains possible.

A missing price suggests the original price scaled by the ratio, rounded half up. Override the actual quoted price freely. Cost always comes from the original unit. For a sized sale, `unit_cost_minor` snapshots that original cost in the sale currency and `cost_factor` snapshots how many smallest units it covers. Multiply by quantity and size factor before division. Accumulate fractions across sales before rounding profit. Ordinary lines retain their existing rounding and unknown-cost rules. Tally links have no costs.

## Rollout

Apply server migrations 169–171 first. Updated clients send `X-Kaata-Inventory-Units: 1`. After the first sized product in a book, incompatible clients receive the existing access denials for Inventory and Transactions. These clients cannot safely interpret a partial catalog, per-size costs or a mixed history. Customer ledger sync remains separate. Pending work stays on the phone for upgrade. A disconnected old phone can still show its last cached data. Sync and update stock and transaction devices before enabling sizes. No server change can erase a disconnected cache.

Phone and web share `apps/mobile/lib/inventory-units.ts` through web `mobile-domain.ts`. Use `validateSizes`, `originalFactor`, `baseUnit`, `convertMilli`, `splitQuantity`, `suggestPriceMinor`, `sizeFields`, `stockLineForSize` and `unitSuggestions`. Use `inventoryView` for counts and `profitOf` for profit. Pass the optional size name to `addBillProduct` after quantity and to `prepareTrade` in the draft.
