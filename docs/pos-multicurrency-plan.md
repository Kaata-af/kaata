# POS and multicurrency implementation plan

## Behavior before these changes

Bill Book can include an AFN product on a USD bill for a customer. The AFN catalog number is never copied into USD. Its USD unit price starts blank and the bill cannot save until a price is entered. USD products on the same bill use their catalog price. Picking a customer leaves the bill currency in place. Adding the first stock line hides the currency selector. Starting a bill from a product forces its catalog currency.

A bill has one settlement currency and up to 50 item lines. The sale total, payment and customer debt all use that currency. The stock movement uses quantities by product ID and the unit price agreed on the bill. Cashbook reads the cash paid and Kaata Book reads the linked unpaid balance. An outstanding balance requires a private customer. Posted bill debt already locks the bill's customer and currency.

Editing a standalone Cashbook transaction or a standalone tally can correct an original amount and currency subject to the book's existing rules. Changing an earlier receipt would rewrite the drawer balance for the receipt date. An exchange on a later day needs its own dated record. The existing customer transfer tool accepts different amounts and currencies between two different accounts.

## Implementation order

1. Make new Bill Book drafts choose a settlement currency independently of the catalog and customer. Show the catalog currency and price for mismatched lines. Let the seller enter an agreed price or apply an explicit rate for each source currency, such as 32.5 AFN per 1 USD. Reuse that pricing in the mobile stock picker for sales, purchases and customer tallies. Use exact decimal arithmetic and the existing per-line rounding for totals. Keep the agreed unit price in the saved bill. Changing settlement currency must clear or recompute unsettled draft amounts, including manual prices, fixed discounts and partial payments. Existing receipts keep their saved figures when catalog prices change. Handle missing prices, multiple products and currencies, fractional quantities, same-currency lines, invalid or tiny conversions and the line limit.
2. Record a physical currency exchange in Cashbook on its actual date. Both positive amounts and different cash currencies are required. Use one revision for both sides so retries, corrections and voids apply together. For 200 USD exchanged for 6,500 AFN, the USD drawer loses 200 and the AFN drawer gains 6,500. Keep the original receipt, sale or customer payment intact. Cashbook exchanges affect drawer balances and cash reports. Preserve saved counts and per-currency carry. Require a compatible reader when active exchanges affect the drawer.
3. For an agreed change of denomination on a private customer account, record opposite directions in the original and replacement currencies using the paired transfer flow. The two entered amounts are authoritative. A receivable moves from the old currency through a payment entry to a debt in the new currency. A payable uses the reverse directions. Respect settled periods, role restrictions, hard credit limits, shared-account boundaries and paired retry behavior. Recheck the outstanding balance under the write lock. Exchanging cash already received uses Cashbook because the customer has already paid.
4. Add POS inside mobile Inventory and remember Products or POS across returns and app restarts. Reuse the Bill Editor's validated save and receipt paths so POS checkout effects match Bill Book. Apply the same access, archived product, stock limit, offline, credit hold, edit, and deletion behavior. Mobile is the starting point because the workspace currently has no sales Bill Editor or Cashbook entry point. Web ledger transfer and readers still need to stay compatible with shared data.

## Web implementation

1. Give Cash book its own page (`/app/cashbook`) beside Daybook in the sidebar, and beside Transactions on a phone. Read transaction receipts, customer cash, hawala cash, counts, and exchange revisions in the selected book. Use the same drawer calculation as mobile. Post both sides of an exchange to the existing Cashbook API and retain the original receipt.
2. Add Convert balance to private customers. Review the old and new balances, then submit one signed pair through the same balance-exchange endpoint as mobile. Retry the original pair if confirmation is lost.
3. Give POS its own page (`/app/inventory/pos`) beside Products in Inventory and reopen the page last used. Reuse Bill Book pricing and the sale API. The first product sets the bill currency. Ask for a rate as the price of the dearer currency, such as 65 AFN for 1 USD, and store its exact inverse when the bill needs it. Fully paid sales use the ordinary transaction endpoint. Any amount due uses the signed linked-bill endpoint so stock, the receipt, and customer debt save together.
4. Verify in an isolated web book. Sell 2 AFN catalog items and 1 USD catalog item on a USD bill, collect USD 200, and leave a balance due in USD. Check both product quantities, the USD receipt, and the unpaid tally. Exchange the USD 200 for AFN 6,500 on a later date and check both drawers and the original receipt. Convert the remaining customer balance separately and check that only the ledger changes.

## Verify before rollout

| Case                                                     | Expected result                                                                           |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Customer, AFN catalog product, USD bill                  | Agreed USD price, USD receipt and any remaining debt in USD                               |
| AFN and USD products on one bill                         | Price each line in settlement currency, reduce stock for both products once               |
| Change draft currency after adding products              | Earlier denomination's amounts cannot silently become new prices or payment               |
| Part cash, bank, unpaid and hard credit hold             | Only admitted cash payments affect the drawer, and only admitted deliveries affect stock  |
| Purchase, sale correction, void and replay               | Existing stock and cash projections replace or reverse the original contribution once     |
| Cash exchange on a later day                             | Both drawers change on the exchange date and original-day history stays intact            |
| Convert part of a private receivable or payable          | Original and replacement balances move in opposite directions, with no cash or stock flow |
| Disabled currencies, archived products and revoked roles | Recheck at write time and retain historical values and offline work for review            |
| Background sync, old clients and backup restore          | Either both sides of an exchange appear or the client reports that it needs an update     |
| Leave inventory from either tab and come back            | The most recent tab opens, including after app restart                                    |

## Cashbook and save controls follow-up

1. Show daily sales separately from the drawer. Drawer totals use only recorded cash, including partial bill payments and both legs of exchanges in their respective currencies. Bank, account credit and unclassified payments do not move the drawer. A rejected correction uses the last accepted transaction while it awaits review.
2. Save the product unit cost in the transaction currency when recording a stock sale. Use the same explicit quote and unit rounding as pricing, then extend the cost with the sale quantity. A later product edit or cash exchange cannot reprice that sale. An older item with a current cost in the same currency can contribute to a labelled estimate. If a cost cannot be determined, show that gross profit is unavailable. Use net sales after discounts for gross profit and keep purchases, other expenses and cash transfers outside that calculation.
3. Reuse the Tally save bar in entry sheets. Keep the primary action visible above the system keyboard and reuse the same control in calculator entry without losing uncommitted input.
4. Recheck a mixed-currency part-cash sale, bank and unpaid sales, a cash purchase, the later exchange, historic and missing costs, and a rejected transaction correction. Verify the save bar with both keyboards and keep store submission on hold.
