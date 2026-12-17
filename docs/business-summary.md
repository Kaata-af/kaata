# Dashboards

Tap **Dashboard** on the mobile Home balance card. The dashboard opens for the current Kaata and currency. Select the book name to see another Kaata or choose **All my Kaatas** with Gold. Changing this selection leaves the active ledger unchanged. Select a currency and choose today, yesterday, the last seven days or this month. Tap a bar to see the amount collected in that four-hour period or day. Expand a book to see its payments. Pull down to refresh.

On the web, open **Dashboard** from the sidebar. The seven-day chart shows private tallies given and received, excluding transfers and shared accounts. Select a day for the figures. The combined dashboard also compares balances across books.

## What the totals mean

- **Collected on tallies** adds cash and bank receipts for the selected local business dates. The seven days include today. Month-to-date respects the selected calendar. An entry's business date determines when it counts, even if the phone syncs later.
- Choose **Cash** or **Bank** on an incoming tally. Select **Other** for non-cash value. Unclassified receipts and unconfirmed shared entries appear separately. Older entries and payments entered by the opposite party may have no method. Editing an eligible private receipt can supply it.
- Transfers between customer accounts, carried balances from sharing, returned stock, metals, disputed or voided entries and deleted tallies do not count. A receipt entered before sharing still counts once. Settling the balance preserves receipt history.
- **Balances now** shows the current amounts to collect and pay. Changing the reporting period leaves these figures unchanged.
- **Sales & costs** lists sales, other income, purchases and expenses for the same period. A sale and its repayment can describe the same money, so these figures stay separate from tally collections.
- Every total has a single currency. There is no implicit exchange rate. Gold and silver have their own balances.

## Access and rollout

Individual dashboards are free. Combining books requires Gold and includes only eligible active books. A user restricted to their own entries or denied access to totals cannot use the report to recover hidden amounts. Sales and costs include only books with explicit income and expense access. That section stays hidden when no selected book allows it. Offline figures come from the available local data. The screen flags stale or incomplete coverage.

Apply backend migrations through 118 before publishing the updated apps. Mobile migration 060 leaves existing receipts unclassified and refreshes shared history. See [Kaata Gold](web-pro.md) for checkout and permissions.

Run `npm run selftest:business-summary` and `npm run selftest:pro` from `apps/mobile`. When checking a test account, compare the payment rows with each book subtotal and switch to a second currency. Verify the combined view leaves the original Home book selected.
