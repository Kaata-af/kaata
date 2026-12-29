# Inventory

Open **Inventory** on the phone or in the web workspace. Both have a point of sale beside the products. The owner and members with Inventory access can read the saved catalog. Adding a product requires Manage stock access and the person's [Kaata Gold](web-pro.md) membership. Add an item with a name, a unit and the quantity already on hand. An SKU identifies a single product in the book, including archived products.

## When the count changes

Pick products on an entry only when goods actually change hands. The same entry can contain several products. A quantity can include three decimal places, such as 1.250 kg. The picker suggests the sale price for outgoing goods and the cost for incoming goods. For a product priced in another currency, enter the exchange rate once. It converts the price, and for a sale also the cost, so [profit](transactions.md#profit) stays right. Check the amount before saving, especially after a discount. A manual amount never changes the number of units.

If the supplier delivers straight to the buyer, you can bill for the goods without adding them to stock. In the web point of sale, enter the name and choose **Sell “…”**. This option appears even if part of the name matches a product. For an exact match, the search shows the existing product. On a phone, type the item on the bill. A typed item leaves the stock count unchanged.

People who can see purchase costs can enter what one unit cost. A cost in another currency is converted and rounded per unit before the quantity is applied. Only the selling price and any rate used to convert that price appear on the receipt. The cost affects [profit](transactions.md#profit). Leave it blank to keep counting the full selling price of that item. Phone versions through 3.3.6 do not include the buying cost of typed items in profit. Use the website to check it until the phone is updated.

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

- The owner can grant [View, Record stock or Manage stock](role-visibility.md). Inventory access is separate from the ability to add or correct customer tallies. Product use on a bill or tally also requires permission to create or edit that bill or tally.
- Without income and expense access, inventory uses a net quantity for each product. Individual sales and purchases, their notes and amounts stay hidden.
- A shared tally moves goods only in the originating book. No catalog, cost price or stock level goes to the other party through sharing.
- Mobile keeps offline changes on the phone and sends them during sync. Counts can go negative so a sale is never lost because another phone sold the last unit offline. Check low and negative counts after all devices sync. Pending credit approval holds the movement until the request is admitted. A refused request does not deduct stock.
- Review unsynced changes in Inventory and Transactions before switching phones. The personal backup contains the owned catalog, its movement sources and an Inventory CSV. Restored unsent changes require review before upload.

## Rollout

Apply backend migrations through `126_inventory_permissions.sql` and update the API on every instance before rolling out the clients. The server preserves existing stock lines on compatible edits. Authorized deletion or voiding of a tally reverses its contribution. Editing a stock movement directly requires the acting user's Gold and stock permissions.

Inventory uses the latest record per source. Transaction lines are stored in the same revision as the amount. Tally links stay private to their book and sync separately after the parent is accepted. A new tally may appear on another phone before its inventory link arrives. When retrying, keep the original tally ID and retry the link only.

Exchange rates on a bill (`price_quote`) and the buying price of a typed item (`unit_cost_minor`) need the new server on every instance before the website and the apps. A server from before them refuses such a sale. Its refusal lacks `supports_bill_costs` and `supports_bill_quotes`, so the apps keep the sale and send it again. Once one is saved, never go back to such a server. It can't read the saved sale, and then the list of sales stops loading for the whole kaata.

Before release, check a duplicate upload, a sale edited offline, a credit refusal, a void from the other phone, conflicting SKUs, a role downgrade and a backup restore. Compare counts on two devices with the web export after sync.
