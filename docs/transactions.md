# Transactions

Open **Transactions** under the balance cards on the mobile home screen or in the web workspace sidebar. Select **Add transaction**, choose a type, enter the amount and currency, and check the date. A category and note are optional. For example, record rent as an expense and use “Shop rent” as the category.

| Type | Effect |
| --- | --- |
| Sale, other income | Adds to money in |
| Purchase, expense | Adds to money out |

Net equals money in minus money out for the current currency and filters. It measures the transactions you recorded. It does not calculate accounting profit, stock value, taxes or the amount customers owe. Recording a tally never creates a transaction automatically. Neither customers nor partners on shared tallies receive transaction records through sharing, bills or reminders.

Choose a currency, date range or type to narrow the list. Search for an amount, type, category or note. Select a record to review, correct or delete it. On the web, the CSV download uses the current filters.

## Access and recovery

- Transactions belong to the active Kaata. Regular members with full ledger visibility can read them. Clerks can add records, viewers can only read, and editors, managers and owners can also correct and delete. Custom roles can remove those write permissions. Roles with restricted visibility cannot open Transactions.
- Mobile saves on the phone first. Signed-in phones sync with the server. A new device needs a connection to retrieve the book. Reopen Transactions or pull down to refresh. The web workspace requires a connection to save.
- If two devices change the same transaction, the phone keeps its unsynced change for review alongside the server version. Its totals reflect the local version until the conflict is resolved. Discarding a local change keeps the synced version. A deleted server record cannot be brought back by a late edit.
- Cloud Backup counts transactions awaiting upload or review. Personal backup ZIPs include owned books and a separate `Transactions.csv`. Unsent changes in a restored backup require review before upload. Finish syncing on the original phone before switching devices.

## Rollout and checks

Deploy the API with `112_book_transactions.sql` before enabling the updated mobile and web clients. The phone uses local migration `057_book_transactions` and accepts earlier portable backup schemas 051–056. The server stores transaction revisions outside the signed tally stream, so older clients can continue using customer tallies.

Before release, check a sale and an expense in different currencies, a backdated purchase, a limited clerk and a read-only viewer. Check a lost upload response, two simultaneous edits, and a deletion while a phone is offline. Compare the filtered web CSV with its totals. Restore a portable copy on a fresh install and confirm that the phone offers unsynced work for review.
