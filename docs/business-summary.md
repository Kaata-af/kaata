# Business Summary

Tap **Collected today** under the Home balance card. The report opens for the current Kaata and displayed currency. Select the book name for **All my Kaatas**. Opening another book's report leaves the active ledger unchanged. Select a currency and choose today, yesterday, the last seven days or this month. Expand a book to see its payments. Pull down to refresh.

## What the totals mean

- **Collected on tallies** adds cash and bank receipts for the selected local business dates. The seven days include today. Month-to-date respects the selected calendar. An entry's business date determines when it counts, even if the phone syncs later.
- Choose **Cash** or **Bank** on an incoming tally. Select **Other** for non-cash value. Unclassified receipts and unconfirmed shared entries appear separately. Older entries and payments entered by the opposite party may have no method. Editing an eligible private receipt can supply it.
- Transfers between customer accounts, carried balances from sharing, returned stock, metals, disputed or voided entries and deleted tallies do not count. A receipt entered before sharing still counts once. Settling the balance preserves receipt history.
- **Balances now** shows the current amounts to collect and pay. Changing the reporting period leaves these figures unchanged.
- **Sales & costs** lists sales, other income, purchases and expenses for the same period. A sale and its repayment can describe the same money, so these figures stay separate from tally collections.
- Every total has a single currency. There is no implicit exchange rate. Gold and silver have their own balances.

## Access and rollout

Summary is free. Combined results include only eligible active books. A user restricted to their own entries or denied access to totals cannot use the report to recover hidden amounts. Offline figures come from the available local data. The screen flags stale or incomplete coverage.

Apply backend migrations 115 and 116 before publishing the updated apps. Mobile migration 060 leaves existing receipts unclassified and refreshes shared history. See [Kaata Gold](web-pro.md) for checkout and file permissions.

Run `npm run selftest:business-summary` and `npm run selftest:pro` from `apps/mobile`. When checking a test account, compare the payment rows with each book subtotal and switch to a second currency. Verify the combined view leaves the original Home book selected.
