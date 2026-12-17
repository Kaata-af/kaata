# Inventory

Open **Inventory** on the phone or in the web workspace with [Kaata Gold](web-pro.md). Each Kaata has its own catalog. Add an item with a name, a unit and the quantity already on hand. Optionally enter an SKU, a category, sale and purchase prices, and a low-stock threshold. An SKU identifies a single product in the book, including archived products.

## When the count changes

Pick products on an entry only when goods actually change hands. The same entry can contain several products. A quantity can include three decimal places, such as 1.250 kg. The picker suggests the sale price for outgoing goods and the cost for incoming goods when the currency matches. Check the amount before saving, especially after a discount or currency change. A manual amount never changes the number of units.

| Event | Effect on stock |
| --- | --- |
| Sale or a customer tally marked **I gave**, with products | Subtract the selected quantities |
| Purchase or a customer tally marked **I received**, with products | Add the selected quantities |
| Cash loan, payment, or any entry without products | None |
| Correction of quantities | Replace the previous quantities |
| Delete a sale or purchase, delete a private tally, or void a shared tally | Reverse that record's contribution |
| Settle a balance, accept a shared tally, or change just the amount | None |
| Adjustment | Add or subtract the specified quantity, with a reason |

For example, start with 10 bags, sell 3 for cash and give 2 on credit. The count is 5. Record the customer's later cash repayment without selecting bags. The count stays at 5. If the customer returns a bag instead, record **I received** with one bag and the count becomes 6. Record goods once. Entering the same goods on a sale and a separate credit tally would count two deliveries.

Use adjustments for damage, returns without a financial entry and physical counts. Enter the difference from the count on screen. Opening quantity and unit stay fixed so earlier movements retain their meaning. Archive discontinued items to remove them from new selections. History stays available.

On the web, to change the direction or currency of an existing private tally with products, remove the products and save first. Then reopen the tally, make the change and select the products again. Check the prices in the new currency before saving.

## Sharing and offline work

- Viewers with full ledger visibility can inspect inventory. Clerks can select products when recording permitted sales, purchases and their own new tallies. Product management and adjustments require the permission to amend entries. Restricted workspaces have no inventory access.
- Without income and expense access, inventory uses a net quantity for each product. Individual sales and purchases, their notes and amounts stay hidden.
- A shared tally moves goods only in the originating book. No catalog, cost price or stock level goes to the other party through sharing.
- Mobile keeps offline changes on the phone and sends them during sync. Counts can go negative so a sale is never lost because another phone sold the last unit offline. Check low and negative counts after all devices sync. Pending credit approval holds the movement until the request is admitted. A refused request does not deduct stock.
- Review unsynced changes in Inventory and Transactions before switching phones. The personal backup contains the owned catalog, its movement sources and an Inventory CSV. Restored unsent changes require review before upload.

## Rollout

Apply backend migrations through `118_transaction_permissions.sql` and update the API on every instance before rolling out the clients. Mobile migrates to `058_book_inventory`. The server preserves existing lines on compatible edits and reverses them on deletion. Changing or deleting a stock movement requires Gold.

Inventory uses the latest record per source. Transaction lines are stored in the same revision as the amount. Tally links stay private to their book and sync separately after the parent is accepted. A new tally may appear on another phone before its inventory link arrives. When retrying, keep the original tally ID and retry the link only.

Before release, check a duplicate upload, a sale edited offline, a credit refusal, a void from the other phone, conflicting SKUs, a role downgrade and a backup restore. Compare counts on two devices with the web export after sync.
