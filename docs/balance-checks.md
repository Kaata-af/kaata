# Metal weights and balance checks

## Record a fine-metal balance

In the book's currency settings, enable **Gold in milligrams** or **Silver in milligrams**. Choose it on a customer tally. Enter the agreed amount in milligrams, or choose **Calculate from grams**. Enter the metal weight excluding stones and the agreed fineness in parts per thousand. Review the result and choose **Use this weight**. Review the direction and save the tally as usual.

| Ledger unit | Name | After an amount | Meaning |
| --- | --- | --- | --- |
| AUM | Gold in milligrams | mg gold | Milligrams of fine gold |
| AGM | Silver in milligrams | mg silver | Milligrams of fine silver |
| XAU | Gold in ounces | oz gold | Troy ounces of gold |
| XAG | Silver in ounces | oz silver | Troy ounces of silver |

People never see the four codes, except in a CSV file, where they keep the columns stable. Gold has a yellow stamp with cut corners and silver a light oval one, on the phone, on the web and on the bill.

The calculator accepts three decimal places in grams and a whole fineness from 1 to 1000. Use 1000 for a weight already expressed as pure metal. Enter the agreed fineness, for example 750 for 18K or 875 for 21K. The controls use decimal points or the Arabic decimal separator. Leave out grouping separators.

For example, 250.350 g at 875 yields 219,056.25 mg gold. A return of 100 g at 875 leaves 131,556.25 mg gold. Record any cash making charge separately in the agreed currency. The calculator only fills the amount. Use the note if the original weight and fineness should also appear on the statement.

Only use these units if the parties agreed to settle by fine weight. Inventory quantities describe physical goods. Neither the stock count nor the calculator sets an exchange rate, values the metal or settles a balance. The client shows any rounding to 0.01 mg before applying the result. Existing ounce accounts keep their own balances. There is no automatic conversion. Metal receipts are excluded from cash and bank collections.

## Compare a customer's statement

On the phone open **Check balances** in the customer's menu. On the web open the same control in the customer account. Enter the other party's reported amount for each unit and choose who owes whom. Use zero when nothing is owed. Two people each claiming to be owed 50 AFN disagree by 100 AFN.

The comparison uses the complete customer balance including any private portion. Confirm both sides are comparing the same records. Resolve pending changes and sync both books first. A match means the entered numbers agree. The comparison stays on the device and creates no payment, acceptance, statement or settlement. For explicit approval of individual shared tallies use the existing review mode.

## Rollout and checks

Deploy the API before the web and mobile updates. The web client waits for a per-currency count of outstanding proposals on shared accounts. Opposite pending entries can total zero. Older API responses missing the count cannot establish a match. No data migration is required. Update all participants before using the new metal units. Old clients may display only the application code and classify a receipt incorrectly.

Check a local and a joined account, a pending entry, a reversed direction and an account with restricted permissions. Try a fractional gram amount, an invalid fineness, an amount requiring rounding, and switching from fine gold back to ounces. Check that the statements and WhatsApp drafts label the unit and that existing attachments remain available with an expired membership.
