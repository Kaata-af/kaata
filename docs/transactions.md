# Cash book, bill book and income & expenses

Open the wallet tab on mobile for **Cash book**, **Bill book** and **Income & expenses**. The web workspace has the Cash book, the Daybook for income and expenses, and a [point of sale](web-workspace.md#point-of-sale) in Inventory. These are free for the owner. Members need the owner's **Income & expenses** permission in that Kaata.

## Count the cash in the shop

1. Choose a day and currency in **Cash book**. Tap **Set opening cash** and enter how much was in the drawer at the start of the day. Use zero for an empty drawer.
2. Use **Cash in** and **Cash out** for standalone cash receipts and expenses. Use POS in **Inventory** or create a bill to record a product sale. Its cash payment appears in the drawer automatically. Enter each sale once.
3. Record loans and repayments in the customer's account. Open **Show more** and turn on **Cash** when cash changes hands. If you leave the entry unclassified, you can still confirm it in **Cash book**. Until reviewed, these entries stay out of the cash total. Bank payments, account transfers, metals and pending shared entries stay out too.
4. Tap **Count cash** and enter the amount you physically counted. Kaata shows how much is short or over. **Cash history** lets you check earlier days.

For example, start with 5,000 AFN, sell 2,400 in cash, collect 1,600, spend 440 and lend 2,000. Expected cash is 6,560 AFN. Counting 6,510 leaves a shortage of 50. The next day starts at the actual 6,510. Without a count, Kaata carries the expected balance forward. An explicit opening replaces the carried balance.

If you missed the first opening count, leave it blank and enter the end-of-day count. Kaata subtracts the day's net cash change to estimate the opening amount. **Use as opening cash** is optional. An estimate based on the closing count cannot independently verify a shortage that day.

**Sales** shows the full value after discounts, including sales paid by bank and sales with a remaining balance. **Gross profit** deducts the cost of the goods sold. It is estimated for older sales that use today's cost in the same currency. A sale with an unknown cost leaves gross profit unavailable for the day. Cash exchanges update each currency's drawer on the exchange date.

## Issue a sales bill

Tap **New bill** at the bottom right of Cash book or Bill book. Use **Select account** to choose a customer in this Kaata. A typed name only labels the receipt. For a walk-in or shared account, take payment in full. To leave a balance, select a private customer account.

Use **Add item** for a manual line or **Add from inventory** with Gold to deduct stock. Enter quantities, prices and any discount. Choose **In full**, **Unpaid** or enter the amount received, then select the payment method if applicable. Save to preview the numbered bill, print it or share a PDF. Find it again in **Bill book**.

For example, sell two items at 300 AFN each from a stock of ten. Take 100 AFN in cash.

| Where to look     | Result                                           |
| ----------------- | ------------------------------------------------ |
| Income & expenses | One sale for 600 AFN                             |
| Cash book         | 100 AFN cash in and 600 AFN in sales             |
| Customer account  | One debt of 500 AFN with the bill reference      |
| Inventory         | Eight units left if the item came from inventory |

Open the bill from the linked account entry or stock movement if you have access. Manual lines never change stock. A bank payment stays out of the drawer. A hard credit limit can hold the bill for approval before it affects totals or becomes available to print.

Correct the original sale in **Bill book**. Changes replace the original quantities and balance. Deleting the sale returns selected goods to stock and removes the linked debt. The account and currency are fixed while a posted debt exists. A settled or disputed debt cannot be rewritten. Old unlinked bills keep their original figures. Check for any debt already recorded by hand before saving an older bill with an outstanding amount.

Record later repayments in the customer's account on the date received. They reduce the current customer balance. The bill still shows what was paid and owed at the time of sale. Changing the bill's paid amount would change the original sale day's figures.

## Read the dashboard

Choose one Kaata for free, or combine accessible Kaatas with Gold. Choose a currency and period to compare sales and costs, inspect bills and cash movements, and see which customers make up each balance. The six-month view uses the selected calendar. Current balances and available stock stay current when the activity period changes. Inventory figures appear on the mobile dashboard for accounts allowed to read both inventory and the financial books. Stock values use current catalog costs and do not create an expense or a cash movement.

## Income & expenses (Dakhl o Kharch)

Open **Income & expenses** in the mobile wallet or the web workspace sidebar. Select **Add transaction**, choose a type, enter the amount and currency, and check the date. A category and note are optional. For example, record rent as an expense and use “Shop rent” as the category.

| Type               | Effect            |
| ------------------ | ----------------- |
| Sale, other income | Adds to money in  |
| Purchase, expense  | Adds to money out |

The page shows the [profit](#profit) for the chosen currency and dates. On the phone, bills and hawala commission are counted there too, although they are listed on their own pages. A search or a type filter on the phone shows **Net for matches** instead, which is income minus expenses of the listed records. Profit does not include stock value, taxes or the amount customers owe. Recording a tally never creates a transaction automatically. Neither customers nor partners on shared tallies receive transaction records through sharing, bills or reminders.

Choose a currency, date range or type to narrow the list. Search for an amount, type, category or note. Select a record to review, correct or delete it. On the web, the CSV download uses the current filters.

### Profit

The web Daybook, the phone's Income & expenses page and the phone's Dashboard use the same calculation (`profitOf` in `apps/mobile/lib/profit.ts`). On the web, it covers the current currency and filters. Select **How it’s worked out** to see every part.

| Part                             | Effect on profit                                           |
| -------------------------------- | ---------------------------------------------------------- |
| Sales                            | Added in full, including an amount the customer still owes |
| Cost of the goods sold           | Taken off, at the cost saved with each sale                |
| Other income, hawala commission  | Added                                                      |
| Expenses                         | Taken off                                                  |
| Purchases with products selected | Left out. Their cost counts when the goods sell            |
| Purchases without products       | Taken off in full                                          |

For example, buy 10 chargers for 5,280 AFN, sell two for 1,584 and pay 200 for transport. The two chargers cost 1,056, so the profit is 328 AFN.

An older sale without a saved cost uses today's cost price in the same currency. The breakdown marks that figure. A sale whose cost can't be found stays out of the profit, and the card says how many sales that affects. Add the cost price in **Products**. If the product has another currency, edit the sale and enter the exchange rate. Point of sale bills can't be edited this way. Delete such a bill and sell again. Sales without products count in full, less the purchase cost of a typed item where somebody wrote it.

Members who can't see product costs get **Net**, which is income minus expenses. The Dashboard does the same if one of the combined Kaatas hides its costs.

### Recurring entries on mobile

Turn on **Repeat** when adding a tally, income entry or expense to save a schedule. One-time entries keep their usual save behavior. **Recurring** in the customer menu or in Income & expenses lists the schedules for that Kaata. Open a due item to review its date, amount and direction before recording it. You can skip an occurrence or pause its schedule. Shared tallies still follow the agreement’s existing review and credit rules.

Schedules use Gregorian dates and the phone’s time zone at creation. Choose an interval or a list of specific dates. A schedule anchored to day 31 uses the last available day in a shorter month and returns to day 31 when possible. Daily rent shows the amount accrued for completed days in the current rental period. The full period amount becomes reviewable on the due date. Accrued amounts stay outside posted totals until you review and record the entry.

Choose whether to get a private notice on the due date or the day before. The phone schedules a small batch of upcoming notices and refreshes it when Kaata opens. Schedules stay on the phone that created them. Recorded entries follow the usual sync rules. Each schedule and date uses the same posting identity on retries, including after restoring an earlier copy of the local schedule.

## Access and recovery

- Income and expenses are free. By default only the owner can see them. On mobile the owner opens **Members**, chooses an accepted member, then selects **Income & expenses access → Allow access**. Choose **Hidden** to revoke it. On the web the owner uses the switch beside that member under **Kaata settings → Members**. Changes require a connection.
- Access is specific to that membership in that Kaata. Managers also need a grant. Leaving and rejoining resets it. Gold never overrides it. Once granted, viewers can read, clerks can add records, and editors and managers can also correct and delete. Custom roles can further restrict writes. Limited visibility blocks this section even with a grant.
- On mobile a member needs a fresh access check after launching the app or changing accounts. A denial hides previously synced rows, dashboard totals and linked stock movements while preserving unsent work. Disconnected devices learn of changes when they reconnect. Previously exported copies cannot be recalled.
- Mobile saves on the phone first. Signed-in phones sync with the server. A new device needs a connection to retrieve the book. Reopen Transactions or pull down to refresh. The web workspace requires a connection to save.
- If two devices change the same transaction, the phone keeps its unsynced change for review alongside the server version. A blocked or conflicting bill uses the accepted sale for totals and reverses any provisional account change. Discarding a local change keeps the synced version. A deleted server record cannot be brought back by a late edit.
- Cloud Backup counts transactions awaiting upload or review. Personal backup ZIPs include owned books and a separate `Transactions.csv`. Unsent changes in a restored backup require review before upload. Finish syncing on the original phone before switching devices.

## Rollout and checks

Deploy the API with migrations through `119_cashbook.sql` for bill and cash sync. The phone uses local migration `061_book_cashbook`. The client checks `supports_cashbook` for bills and payment methods, and `supports_bill_links` for linked sales. A bill that changes a debt sends the sale, stock lines and a signed ledger event together to `PUT /v1/vaults/{vault_id}/transactions/{id}/bill`. The server accepts all changes together or none. Retries reuse the same mutation and event ID. The ordinary ledger carries only the balance and reference. Item details, tender, counts and cash classifications stay in the separate books. Portable SQLite backups preserve these records. The separate transaction CSV remains a summary.

Run `npm run selftest:cash-book`, `npm run selftest:bill-book`, `npm run selftest:inventory`, `npm run selftest:business-summary` and `npm run selftest:personal-backup` from `apps/mobile`. On a phone, check an offline bill, partial cash payment, bank payment, loan and repayment. Compare the count after syncing a second phone. Test PDF sharing and printing with a sample bill.

Before release, check a sale and an expense in different currencies, a backdated purchase, a limited clerk and a read-only viewer. Check a lost upload response, two simultaneous edits, and a deletion while a phone is offline. Compare the filtered web CSV with its totals. Restore a portable copy on a fresh install and confirm that the phone offers unsynced work for review.
