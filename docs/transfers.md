# Customer transfers

On mobile there are two ways. Press and hold a customer on Home and choose **Transfer balance** to move what stands open to another customer. Or open a customer's **I gave** or **I received** form, then choose **Show more** and **Party transfer**. On the web, open **Customer details** and choose **Transfer**. Pick a different private customer in the same Kaata.

Transfers are free in every currency, gold and silver included. They require full ledger visibility and permission to add tallies. Active shared books and pending invitations are excluded because one customer can independently decline an entry. A closed shared period can be followed by new private entries.

Enter one amount for the same currency. For different currencies, choose **Transfer in different currencies** in the mobile customer picker, then enter the actual amounts on both sides. The rate shown on review is the amount received divided by the amount sent. The stored amounts use the normal two-decimal tally precision and never depend on rounding that rate. No exchange-rate feed, cash payout, inventory change, sale, expense or fee is created.

## From the menu on Home

`/transfer?move=<customer>&currency=<code>` moves the balance of that customer. The page works out the direction from the balance: a customer who owes the shop gets "I received" and the other customer gets "I gave", and the other way round when the shop owes. So the first customer always ends up with less open than before, never more. The amount can't be larger than the balance. Both sides keep one currency, also when the other customer usually works in another one. For two currencies, use **Party transfer**.

The action shows for an open balance in an enabled currency, for a role that may record tallies in the whole book, and only on a private account without an open invitation (`movableCurrency` in `lib/transfer-fill.ts`). The version of this menu before 18 December 2026 always put the pressed customer on the "I gave" side, which made somebody who owed 1,000 owe 2,000.

## Reading a transfer

A positive balance means the customer owes the shop. When the shop holds USD 100 for Ahmad and transfers USD 40 of it to Maryam, who starts at zero, the balances change as follows.

| Customer |   Before | Entry                           |   After |
| -------- | -------: | ------------------------------- | ------: |
| Ahmad    | −100 USD | I gave 40 USD on Ahmad's behalf | −60 USD |
| Maryam   |    0 USD | I received 40 USD for Maryam    | −40 USD |

For a currency exchange, Maryam's entry might instead be 2,800 AFN at 70 AFN per USD. The two customers' totals remain denominated separately. An account can cross zero, subject to credit policy.

Both entries have the same short reference, business date and optional note. The reference is for display. The full transfer UUID links the entries. A full-access user can expand a row to see the other account. The app keeps the other customer's name out of the stored note. Anything typed into the note may appear on statements.

To correct a transfer, record the opposite transfer with the original amounts and currencies. Include the original reference in the note for reconciliation. A single entry cannot be edited or deleted separately.

## Sync and rollout

1. Apply backend migration `114_account_transfers.sql` and deploy the backend with `POST /v1/sync/transfer` before publishing either client.
2. Publish the web app and mobile update. Mobile migration 059 adds the transfer link to the local projection. Older readers see ordinary tallies with a reference in the note. Older apps may still offer single-entry edits, which the updated server refuses.
3. Verify a same-currency transfer and a currency exchange on two signed-in devices. Check both balances and references after a refresh, after reconnecting from offline mode and after restoring a new phone.

The dedicated route takes two signed `entry_created` events in the existing push envelope. Both events share a vault, actor, device, recording time, business date and `transfer_id`. The `from` side is a debt and the `to` side is a payment. The server commits both or refuses both, and accepts retries of the exact original pair as duplicates. New transfer entries cannot be submitted individually through ordinary push.

On mobile both events are signed and queued in a single local transaction. If either entry needs credit approval, both wait for confirmation. When a server lacks the route, the pair stays queued while ordinary entries continue syncing. Remote devices wait for both server-confirmed entries before applying either. A definitive refusal removes both optimistic entries and preserves a record of the refused attempt.

Run `npm run selftest:transfers` from `apps/mobile`. The web transfer tests are included in the web suite. The backend integration tests in `internal/sync/transfer_test.go` use an isolated PostgreSQL database.
