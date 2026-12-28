# Kaata web workspace

The first browser workspace lives at `/app` in the existing Vite application. It uses the same accounts, vault membership, event history, and sync admission rules as mobile. It requires an internet connection and a current browser with Ed25519 WebCrypto support over HTTPS (localhost works for development).

## First release

- Google, Apple, and email sign-in using the same accounts as mobile. The quieter email button opens a separate screen for email/username plus password, account creation with a six-digit email code, and password reset. The reset screens also offer the available Google and Apple sign-in options.
- List and switch kaatas; create, [delete and restore](#delete-and-restore-a-kaata) a kaata. On phones and tablets, the switcher is at the end of the bar at the top of each page.
- Search people, add a person, and edit name/phone.
- All currency balances shown together, with separate totals for each currency and collect/pay/settled filters across currencies. An estimate of everything in one currency is [optional](#market-rates). The strip above the people list only chooses which currency's totals are shown in full. It never filters the list, and a person's history includes every currency.
- Select several people to add up their balances and remove them together, or several entries of one person to add them up and delete them. People with an open shared account stay in the list. Each request carries up to 50 changes and is saved or refused as a whole.
- Back closes a menu, a dialog, a selection or the open customer before it leaves the page. The browser's history keeps the customer's ID, so a reload returns to the same customer. The address never contains it.
- People ordered by recent activity as on mobile: latest remaining entry date, or creation date before the first entry; explicitly settled people follow open accounts.
- After settling the whole customer account, choose whether it stays in the settled list. Hidden customers are still searchable. Open a hidden customer and choose **Show in settled list** to restore it. New activity makes the customer visible again. The list preference is saved separately in each browser and mobile app.
- Record “I gave” and “I received,” with amount, currency, note and date; edit/delete eligible private entries.
- Export a person's full private history as a CSV, with currencies kept separate and spreadsheet-formula injection prevented.
- Internal customer notes with signed saves and paged edit history. Notes remain private to the kaata team, including for linked customers; unavailable author attribution is shown as unknown.
- Per-currency credit limits and remaining-credit status, with owner/admin configuration for customer overrides and kaata defaults. Shared or incomplete exposure remains unavailable.
- The mobile app's exact calculator inside the tally form, plus explicit tally time selection.
- Search tally notes and exact amounts, filter by currency or inclusive Gregorian date ranges, and expand settled history. Given/received totals and exports always retain whole-history scope.
- Search 155 ISO currencies, Iranian toman (IRT), and gold and silver in milligrams (AUM and AGM) or troy ounces (XAU and XAG). Enable up to 64 currencies and change future-entry defaults without relabeling saved money. See [metal weights and balance checks](balance-checks.md).
- English, Dari, Pashto, RTL, desktop and narrow layouts, in a light or a [dark look](#dark-look).

This release deliberately excludes reminders, contact import, shared-account financial actions/history, member administration beyond [inviting somebody](#a-persons-profile), combined credit-alert rule configuration, settlement actions and offline browser editing. People ever linked to a mutual tab are clearly labeled and their incomplete local balances are excluded from totals; their internal team notes and credit settings remain available. Use the phone app for the excluded features. Archived kaatas are view-only for their owner; archived people are hidden. Settled chapters remain visible and immutable.

## A person's profile

**Find people** opens the profile of anybody on Kaata at `/app/people/{account_id}`. It shows their photo, name and username, whether they have Kaata Gold, and their [activity](people-profiles.md#the-activity-calendar). The button beside the name adds a friend, answers a request, or removes a friend.

**In {kaata}** holds what you can do with this person in the open kaata. Your role decides which of the three you see:

- **Customer** adds them under the same ID as the phone would, so nobody is added twice. Later it opens their entries.
- **Shared tally** asks how you both record, and whether it belongs to a new customer or to one you already have. Until they answer, you can cancel the invitation. After a no, **Clear** lets you ask again. If the server refuses the invitation, the customer goes back to being private.
- **Member** invites them as editor, clerk, viewer, or in one of the owner's limited roles. **Change role** replaces an invitation that is still waiting.

Owners and managers can send both invitations. They need no change on the server: the web uses the same requests as the phone.

These parts still need the phone app:

- Accepting an invitation to a tally or a kaata. The web has no inbox for them yet.
- Inviting a manager, because only the owner's phone can sign for that.
- Taking back a member invitation. The server has no request for it, so change the role or let it expire.

## Delete and restore a kaata

The owner opens the Kaata switcher, selects the three dots beside a kaata and then **Delete**. The same button is under **Kaata settings → General**. Everyone loses access right away. The owner's switcher lists the kaata under **Deleted**, with the days left to restore it. Select its three dots and then **Restore** to bring it back for everyone. An owner can also open it to look at it first.

After 30 days, counted by the server's clock, the server erases everything recorded in the kaata: customers, entries, files, stock, hawalas, the cash book and credit limits. `purgedTables` in `archive_purge.go` lists the tables. A test fails when a new table with a `vault_id` is missing there. The empty kaata, its former members and the audit log stay.

In code, deleting is archiving. The web signs the setting `archived_at`, as the phone does, so every phone learns of it. An older kaata without its own signing key uses `POST /v1/vaults/{vault_id}/archive` and `/unarchive`.

Installed phones stop checking a kaata once it is deleted. They notice a restore on the web only while the app is open. Otherwise, select **Restore** on the phone too. The next app version keeps checking for the full 30 days, and calls this deleting instead of archiving.

## Sender and recipient accounts on web

When creating or editing a hawala, select **+ New account** next to **Sender** or **Recipient**. You can start with a walk-in or search under **Saved account** first. Check the name and optional phone number, then choose **Save and select**. The father’s name stays on the hawala. You need permission to add people to this kaata.

The account is saved immediately, even if you cancel the hawala. Each new account starts with **Cash** selected. Choose **Ledger** on either side to post that side to the account when you confirm the hawala. Creating the account alone leaves all balances unchanged.

## Hawala notes in accounts

When you choose **Ledger** for a side, the account entry gets a note that tells the whole story, such as “Hawala #1042 · From Karim’s account to Ahmad in cash · Herat, Injil”. **Note in …’s account** shows it while you fill in the form, and it follows the number, the names and the place. Add your own words at the end, for example who finally gets the money, or replace the text. An empty field saves the automatic note. The customer sees this note on their bill. Commission, phone numbers and fathers’ names never go into it.

The buttons above the field write the note in Dari, Pashto or English. Your own words stay as you typed them. Kaata starts with the customer's bill language, or with your last choice in this browser.

To change the language of a saved note, select the language beside it in the account's history or under **Notes in accounts** in the hawala. Each choice shows the text it saves. The pencil opens the note for editing. You need permission to edit entries. The number, the amounts and the slip stay the same. A later correction or cancellation of the hawala repeats what the account already says. The journal's search finds your own words too.

Notes are limited to 240 characters. If your words and the automatic part are longer together, Kaata leaves the names and the place out of the note, never your words. Hawalas from the phone app still get a note with only the number. The web shows their names and place above it in the history, and one tap on a language adds them to the note.

Phones keep showing the first note until an app version that reads the edited one. Installed phones refuse any change to a hawala's signed entry, so the server saves the new wording in `entry_notes`, beside the ledger, through `PUT /v1/vaults/{vault_id}/hawala-notes/{entry_id}`. The ledger and bill responses already contain it. The request carries the note it replaces, so two people can't overwrite each other unseen. The web offers editing only when the ledger response has `hawala_notes: true`.

## Hawala numbers

Sent and received hawalas each go on from their highest number. If you use another system, open **Hawala settings → Hawala numbers**, or select the settings icon beside the number in a new hawala.

| Choice             | What it does                                                                                                                                                                                   |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| How to count       | Sent and received separately, all hawalas together, or each partner separately. The partner is the saved account that pays out a sent hawala, or that sends a received one.                    |
| Letters in front   | Up to 12 characters for sent and for received hawalas, such as `KBL-`. A partner's letters come from the last number you typed with that account. After `HRT-12`, Kaata goes on with `HRT-13`. |
| Start again from 1 | Never, every year or every month, in Shamsi or Miladi. The year or month then stands in front, as in `1405/58` or `1405/10/58`.                                                                |
| Zeros in front     | Fills up short numbers, as in `0058`.                                                                                                                                                          |

**Next numbers** shows the result before you save. The rule belongs to the kaata, so everyone who records hawalas there gets the same numbers. The owner can change it, and so can a manager whose role allows changes to the kaata's settings. Recorded hawalas keep their numbers.

Kaata only suggests the number. If you type another one, the next hawala goes on from it, for example from the last page of a paper book. A number that was already used in the same direction is refused, and one tap takes the next free number. If you count each partner separately, two partners can have the same number.

The rule is stored in `hawala_numbering` and saved with `PUT /v1/vaults/{vault_id}/hawala-numbering`, together with the revision it replaces. The journal response carries it as `numbering`. `apps/mobile/lib/hawala-numbering.ts` works out the next number for web and phone. The year and month always end in a slash, because a hyphen between two numbers turns them around in Dari and Pashto text. In the journal's CSV, a number with zeros or a year in front is written as text, so a spreadsheet can't turn it into a date. Installed phones suggest plain numbers until they get an update that knows the rule.

## Hawala dates and sharing

Open **Hawala → Hawala settings** to choose Shamsi or Miladi and set your default sharing format. These choices and your business details follow your account for this kaata across web and mobile. New slips use your preferred calendar. You can switch calendars on a hawala without changing the selected day. Earlier records with no calendar use your preference.

Enter the delivery address separately from your office address. The slip shows the destination province, district and delivery instructions. Add a company name, logo, phone numbers, office address or footer note in settings if you want them on your slips. Preview the sample before saving. The logo appears on images. Both formats include fathers’ names and phone numbers when supplied unless you turn that option off. Review the preview before sharing. Private balances, settlement methods and correction notes stay out of the slip.

**Slip image** is the default. On web, select the sender or recipient under the slip. Kaata copies the preview to the clipboard and opens the WhatsApp chat for the displayed number. Paste with Ctrl+V, ⌘V or the device’s Paste command. Check the image and recipient before pressing Send. If copying fails, use **Share image** or download the PNG and attach it manually.

**Text** opens WhatsApp with the message filled in, or lets you use Telegram or copy the text. You can change the format for a single slip without changing your default. Both formats use Dari for the recipient.

## Opening WhatsApp

Every WhatsApp button opens the app itself with a `whatsapp://send` link (`apps/web/src/lib/whatsapp.ts`). Links such as `wa.me` load a web page first, and its redirects can turn emoji into question marks. If the app doesn't open within a few seconds, a card offers to try again, to use WhatsApp Web or to copy the message. A computer that once chose WhatsApp Web keeps using it until you select **Use the app instead**.

Windows can cut a long app link short. Above 2,000 characters Kaata copies the message, opens the chat and asks you to paste it.

## Help from a person

**Help** is in the sidebar, which on a phone is behind the menu button. It opens a card with four subjects. Each one opens our own WhatsApp chat with a first line in the language of the app. A person reads and answers there, so there is no bot and no form.

| Subject                | What the message has as well                |
| ---------------------- | ------------------------------------------- |
| I have a question      |                                             |
| Something doesn't work | The address of the page, and the account ID |
| Kaata Gold and payment | The account ID                              |
| I have an idea         |                                             |

The account ID is the number from **Account settings → General**. [Kaata Gold](web-pro.md) explains how to find the account by it. Page addresses never name a customer, and a message never has anything from the ledger. The privacy page describes these messages. Change it together with `supportText` in `SupportMenu.tsx`.

The links use `VITE_WHATSAPP_CONTACT_URL`. The card shows `WEB_PRO_CONTACT`, so change both when the number changes. The sign-in page, the first setup and the page that appears when Kaata can't open have a link to the same chat.

## Hawala commission on web

Choose **Hawala settings → How to enter amounts**. Kaata remembers the choice for your account in this kaata. You can switch at any time without rewriting existing records.

With **Sender + recipient amounts**, enter the amount paid by the sender and the amount due to the recipient in the same currency. Kaata calculates the difference as commission. Equal amounts give zero commission. The recipient amount must be positive and cannot exceed the sender amount. For new transfers Kaata records the sender amount as the hawala amount and deducts the commission. Editing a slip originally charged separately preserves that treatment.

The default **Amount + commission** mode lets you enter an amount and an optional flat commission. **Deduct commission from amount** starts on. With an amount of 15,000 AFN and a commission of 100 AFN, the two options work as follows.

| Deduct commission | Collect from sender | Pay recipient | Commission |
| ----------------- | ------------------: | ------------: | ---------: |
| On                |              15,000 |        14,900 |        100 |
| Off               |              15,100 |        15,000 |        100 |

The slip and prefilled message show the recipient’s payout. The journal and its CSV keep the amount, commission and method.

**Daybook → Transactions** includes each active hawala’s commission once under **Other income**, on the hawala date and in the original currency. This applies to cash, ledger and mixed settlements. Both examples above add 100 AFN to income and profit. The transfer amount stays out of income and expenses. Use the **Hawala commission** filter to see just these entries or export them as CSV.

Open the linked hawala number to correct a commission. Changing the amount, currency or date updates the existing income. Waiving the commission or cancelling the hawala removes that income. The journal retains the history. Check for commissions you previously entered by hand to avoid counting them twice. Kaata leaves unlinked manual transactions untouched.

**Daybook → Hawala cash** appears once the kaata has a hawala. It shows actual receipts, payouts and net cash. In the first example, if both sides settle in cash the drawer gains 100 AFN. The income row describes the same 100 AFN and creates no additional receipt. If both sides settle by ledger, cash stays unchanged and the fee still counts as income. Older phones can keep syncing account entries. Refresh an older browser tab if it encounters a commission it cannot display.

## Hawala settlement and corrections

Open **Hawala** or follow **Open hawala** from a linked tally. People with access to transactions can read the journal and its history. Changes require permission to create entries, plus permission to edit or delete entries for corrections or cancellations respectively.

Choose the sender and recipient separately. A walk-in pays or receives cash. A saved private customer can use **Cash** or **Ledger**. Selecting a new account starts on Cash. Changing the method keeps the contact details. Check the preview before saving.

| Sender | Recipient | Daybook (روزنامچه)                                               | Kaata balances                            |
| ------ | --------- | ---------------------------------------------------------------- | ----------------------------------------- |
| Cash   | Cash      | Receipt less payout equals the commission, or zero without a fee | Unchanged                                 |
| Cash   | Ledger    | Cash received                                                    | Credit the recipient                      |
| Ledger | Cash      | Cash paid out                                                    | Debit the sender                          |
| Ledger | Ledger    | No cash movement                                                 | Debit the sender and credit the recipient |

For example, if the sender pays 28,030 AFN in cash and the recipient uses their ledger, the drawer gains 28,030 AFN. Changing the sender to Ledger removes that receipt and debits the sender by 28,030 AFN. The recipient keeps their existing credit. A cancellation then reverses both balances. Hawala cash is separate from income and expenses.

Earlier slips keep their recorded treatment. A missing settlement method means Ledger for a saved account and Cash for a walk-in. Old browser tabs that encounter a cash payment linked to a saved customer prompt for a refresh. This applies only to the journal request on that client. Older phones can continue syncing their tallies.

Each change needs a reason. Review the account balances and cash movements before confirming. A correction posts the difference for each affected account and currency. Cancellation is final and reverses the latest amounts. The original entries and all revisions stay available. Old slip numbers remain searchable and reserved in their original direction. **Daybook → Hawala cash** shows the current cash movements by date and currency. Changing a record in Kaata does not move money or recall a message already sent.

Web users can record, correct and cancel hawalas while older phones are signed in or offline. Older phones keep syncing the ledger and can see the signed account postings. Use the web journal for history, corrections and hawala cash movements until the phone has the journal. Only the client opening or writing the journal or requesting recovery metadata needs journal support.

On Android builds 107 and 111, standalone postings use the existing signed `bill_balance` lock. Hawalas with two ledger sides already have the transfer lock on creation. This keeps the rows read-only and out of manual cash classification. The server and updated apps use `hawala_id` to identify the source and exclude these rows from sales. A historical posting signed before this compatibility change may still look editable on an old phone. The server rejects independent mutations to all linked entries.

Mobile migration 066 restores protected tallies from acknowledged creations. The next compatible pull also repairs older snapshot-only links. If a local change was rejected, check the journal and enter any intended correction there. Keep local app data intact when upgrading.

## Cash book

**Cash book** shows one day of the drawer in one currency, with the same calculation as the phone. It lists opening cash, cash in and out, sales, gross profit and the last physical count. If another currency moved that day, a line under the total names it and opens it.

- **Exchange cash** records both amounts in one dated entry. For 200 USD exchanged for 6,500 AFN, the USD drawer loses 200 and the AFN drawer gains 6,500. The original sale keeps its figures.
- Web Daybook entries save a payment method and start on Cash. An entry without a method stays outside the total. This includes everything recorded on the web before the Cash book existed. Choose **Review** and mark each entry, or all of them, as cash.
- Select an entry to open its sale, exchange, hawala or customer tally.

A rejected or unconfirmed save keeps the original entry ID. Retrying checks that entry and never adds a second one.

## Profit and exchange rates

The Daybook shows **Profit** beside income and spending. Select **How it’s worked out** to see each figure. [Profit](transactions.md#profit) explains what counts.

A product keeps one currency. When you buy or sell it in another one, Kaata asks for the exchange rate as the price of the dearer currency, such as “How much AFN buys 1 USD?”. This works the same way in the Daybook, in customer accounts and at the point of sale. The rate converts the price, and for a sale also the cost. A price you typed stays as it is.

A charger costs 8 USD and sells for 12 USD. At 66 AFN for 1 USD, selling two for afghani adds 1,584 AFN to income and 528 AFN to profit.

An older sale may lack the cost because nobody entered a rate. Edit the sale and enter the rate of that day. Its price stays the same.

## Market rates

Exchange rates are off for every kaata. The owner switches them on under **Kaata settings → Currencies → Exchange rates**, and so can a manager whose role allows changes to the kaata's settings. Until then the workspace shows no prices, and the server asks nobody for them.

| Source                 | Prices                                              |
| ---------------------- | --------------------------------------------------- |
| Sarai Shahzada, Kabul  | The money market in Kabul, several times a day      |
| Khorasan Market, Herat | The money market in Herat, with the dollar in toman |
| Da Afghanistan Bank    | The central bank's prices, once a day               |
| World rates            | One middle rate a day for nearly every currency     |
| My own prices          | Only what you type or paste                         |

Switching them on adds:

- **Rates** in the sidebar, in the ledger, Inventory and Hawala. The page lists what the market pays and asks for each currency of the kaata, and converts an amount. **Show all prices** opens the rest of the board.
- Today's buy and sell prices beside exchange fields. A new sale for today starts with the midpoint, which fills the converted catalog price. Type a rate or tap **Buy** or **Sell** to use a different quote.
- **One total for all currencies**, if you also select that. It adds up what people owe you and what you owe, at the middle between buying and selling. The sign ≈ marks it as an estimate, and the line below says where the prices come from. It names every currency that has no price and isn't in the total.

**Set my prices** on the Rates page takes your own buying and selling prices. They count instead of the market's until you remove them. You can also paste a message with prices from Telegram or WhatsApp, in Dari, Pashto or English. Check what Kaata read before you save. It lists the lines it didn't understand.

A closed market keeps its last prices, and older ones show their date. Kaata works out a price that isn't on the board through the afghani or the dollar. What the market doesn't quote at all comes from the world rates, with that name beside it. A rial is always a tenth of a toman. Gold and silver have no price here.

The server reads the markets from [sarafi.af](https://sarafi.af) and the world rates from [ExchangeRate-API](https://www.exchangerate-api.com), whose terms ask for the link on the Rates page. Neither needs a key, and the requests contain nothing about a kaata. One answer serves every kaata for 15 minutes, or for six hours in the case of the world rates. If a source doesn't answer, its last prices stay in `market_rates` and the page says so. `internal/rates` leaves out prices that contain a typing mistake.

`GET` and `PUT /v1/vaults/{vault_id}/exchange-rates` read and save the choice in `exchange_rate_settings`. A save carries the revision it replaces, so two people can't overwrite each other unseen. The ledger response has `exchange_rates: {revision, source}`, which lets open pages follow a change.

The phone app uses the same rules, words and prices, from `exchange-rates.ts`, `rates-model.ts`, `price-message.ts`, `rates-copy.ts` and `bill-rates.ts` in `apps/mobile/lib`. The switch is under **Kaata settings → Exchange rates** and needs an account and internet. The phone keeps the last answer for each account and kaata, so the prices are there without a connection, with the time they are from. It asks every 5 minutes while rates are on and every hour while they are off, to notice that somebody switched them on.

## Point of sale

Open **Inventory → Point of sale**. It needs [Kaata Gold](web-pro.md) and permission to record sales and stock. Inventory reopens on Products or Point of sale, whichever you used last in that kaata.

1. Tap products to fill the cart. Search accepts a name, an SKU or a scanned barcode. The first product sets the bill currency, and you can change it in the cart.
2. For a product priced in another currency, review the rate once. With exchange rates on, the cart starts at the midpoint between buying and selling. You can enter an agreed rate and the tab keeps it for the next sale. You can also type an agreed price on the line. The rate still converts the cost.
3. Choose full, partial or no payment, and cash or bank. A balance needs a private customer, whom you can add from the cart.

One request saves the sale, the stock movement and any balance due. Cash goes into the Cash book. The unit cost is saved with each line, so a later price change leaves the profit of older sales alone. To change the items or price of a saved sale, delete it in Daybook and sell again. Deleting returns the goods to stock and removes the linked debt.

If the reply is lost, the tab keeps the sale and locks the cart. **Check sale** sends the same sale again, so it can't be recorded twice. Opening another page doesn't stop a sale that is being saved.

## Change the currency of a balance

Open a private customer and choose **Convert balance**. Enter the amount to convert and the agreed amount in the new currency, then review both balances. Kaata records two linked tallies in opposite directions. No cash or stock moves. To exchange money that's already in the drawer, use **Exchange cash** in the Cash book.

## Your account

**Account settings → General** has a card for each thing: the name and phone number, the username, the account ID with **Copy**, **Let people find me** and **Delete account**. The account ID has eight digits and never changes. The username is the name someone chooses. Both find the account while **Let people find me** is on.

**Delete account** names the day the account is gone for good. It first checks that the server keeps the account for 30 days (`GET /v1/account/deletion-policy`), then deletes it and signs this browser out. Signing in again before that day brings everything back. Entries that only a phone has stay on that phone, so the dialog asks to open Kaata there first.

The profile request the workspace starts with carries the username and the account ID, so this page has nothing to wait for. `updateWebSessionProfile` keeps both with the session for the menus and for support messages.

## Security

**Account settings → Security** has a card for each part of signing in. `docs/kaata-accounts.md` (§6.13 to §6.16) has the rules, and the server enforces every one.

- **Sign-in methods:** connect Google or Apple, and each of them opens this same account. Kaata never joins two accounts, so a Google or Apple account that already opens another one is refused. The way this browser signed in can't be disconnected here.
- **Password:** someone who came with Google or Apple sets one with a code sent to the account's address. Changing it signs every other phone and browser out.
- **Two-step verification:** signing in then also takes a code from an authenticator app. A computer shows a QR code. A phone can't scan its own screen, so it shows a button that opens the app. The ten recovery codes are shown once, and leaving them takes two presses of Back.
- **Active sessions:** see below.

A change that decides who can open the account needs a sign-in or a confirmation from the last 10 minutes. If the server asks for one, **Confirm it's you** takes the password, a mailed code or a code from the authenticator app, and the change then goes on by itself. Wrap a new request of this kind in `confirmed` from `AccountConfirm.tsx`. A browser that signed in with the password is asked for a mailed code before it connects an account with another address or sets up two-step verification.

Phone apps up to 3.1.1 can't ask for the code of two-step verification, so a phone that is signed out can't come back while it is on. The page says so before it is turned on, while it is on (`twoStepOnPhone`), and before anything that signs such a phone out (`phoneStaysOut`). Take these texts out when nobody uses those versions any more.

A phone's browser may drop the page while its owner reads the mailed code or adds Kaata to the authenticator app. So the tab remembers three things in `sessionStorage` (`web-account-steps.ts`), for this account only and until the sign-out: where a code was mailed and when the next one can be sent (15 minutes), and the key of a set-up that isn't finished (an hour at most, gone once it is on or cancelled). The key is the one secret that leaves memory: without it every return would make a new key, and the one in the app would never work. Passwords and codes stay in memory.

When no answer comes, the change may have gone through (`isUnanswered`). The page then says that it can't tell, reads the account again, and pressing the button once more is always safe.

Apple's page takes the place of this one and comes back to `/app`. The browser remembers for which account it left. If another account is open by then, nothing is connected.

Someone who lost both their phone and their recovery codes writes to us. In the admin, the details of such an account under **Users** have **Turn off…**. Make sure it's really them, because a password alone then opens the account. They get an email about it.

### Active sessions

The card lists every browser and phone that is signed in, with this one first. Each other row has **Sign out**, and **Sign out everywhere else** ends all of them. Both ask first. A phone that is signed out keeps its records and stops syncing.

Every sign-in still gets a new installation of its own, because the signing key and unconfirmed saves belong to it. A random number in the browser (`kaata_web_browser_v1`) stays across sign-outs, so the server puts a new sign-in in the place of this browser's earlier one. `docs/kaata-accounts.md` (§6.13 and §6.14) describes the endpoints. The server sends fixed words for browsers and systems, and `sessions-copy.ts` writes them in the reader's language. A test compares that list with the server's.

## Dark look

The account menu and **Preferences** offer Light, Dark and Auto, which follows the phone or computer. Everyone starts with Light. The choice stays in the browser (`kaata_web_appearance`) and covers every page under `/app`, including sign-in and the Gold page. The public pages, bills, invitations, the phone app's payment page and the admin stay light.

`src/lib/appearance.ts` puts the class `dark` on the page and matches the browser's own bar. Without help, the page would flash white before the app has loaded. The head of `/app` therefore carries a few lines that make the same decision before anything is drawn. Caddy's policy allows exactly those lines by their fingerprint. After changing them, copy the new fingerprint from the failing `appearance.test.ts` into the `Caddyfile`.

Every color in the workspace is a token from `src/globals.css` with a light and a dark value. `scripts/app-colors.test.mjs` refuses a color written into a style or a Tailwind class. Add new screens in both looks.

## Routes

| Route                      | Page                                                                                        |
| -------------------------- | ------------------------------------------------------------------------------------------- |
| `/app`                     | Authenticated workspace                                                                     |
| `/app/hawala`              | Hawala journal and history                                                                  |
| `/app/hawala/cash`         | Cash side of every hawala                                                                   |
| `/app/hawala/settings`     | Hawala settings beside the journal                                                          |
| `/app/transactions`        | Daybook                                                                                     |
| `/app/cashbook`            | Cash book                                                                                   |
| `/app/dashboard`           | Dashboard                                                                                   |
| `/app/rates`               | Market rates, once they are switched on                                                     |
| `/app/inventory`           | Products and stock                                                                          |
| `/app/inventory/pos`       | Point of sale                                                                               |
| `/app/settings`            | Settings of the open kaata: members, bills, currencies and so on, each at `/app/settings/…` |
| `/app/account`             | Your account: name, phone, username, account ID, who can find you, deletion                 |
| `/app/account/security`    | Sign-in methods, password, two-step verification, active sessions                           |
| `/app/account/preferences` | Language, appearance and tally labels                                                       |
| `/app/subscription`        | Optional Kaata Gold plans and payment status                                                |
| `/app/sign-in`             | Apple, Google and email options                                                             |
| `/app/sign-in/email`       | Email sign-in, creation and recovery                                                        |
| `/app/sign-up`             | Redirect to the provider sign-in screen                                                     |
| `/app/forgot-password`     | Redirect to the provider sign-in screen                                                     |

Inventory and Hawala share the ledger's bookkeeping. Each opens those pages at an address of its own, such as `/app/hawala/cashbook` or `/app/inventory/ledger`, so the sidebar stays on that product, also after a reload. `workspacePath` and `workspacePlace` in `web-routes.ts` translate between a page and its addresses. A person without access to the product lands on the same page in the ledger.

The provider screen loads separately from the ledger. It uses the existing shadcn Card, Button, Input and Select primitives, with black primary buttons on white and neutral gray surfaces. Desktop shows an illustrated market street beside the form; narrow layouts show only the form. An outlined email button sits below Google and Apple and stays available when provider discovery or SDK loading fails. Its separate route contains email/username sign-in and the same signup/code/reset steps as mobile. Session guards replace the current entry when redirecting signed-out visitors to sign-in or signed-in visitors to the workspace; retired auth URLs also use replacement redirects. Unknown `/app/*` routes show a localized 404. Page titles follow the active route and language.

An account with two-step verification is asked for its code after any of the three ways in (`SecondStep.tsx`). The server writes nothing until the code is right, so the same request goes out again with the code. Until then the password or the provider's proof stays in memory only, and Back forgets it.

Email sign-in reuses the existing public email endpoints, a fresh browser install identity and the same persistent Kaata session handling as OAuth. New-password structural rules match mobile; existing-password sign-in leaves validation to the server. Signup/reset start responses remain generic so account existence is not disclosed. Codes expire after 15 minutes, with server-provided resend and throttle delays. A tab may remember only the purpose, email and timing of an unfinished verification; passwords and codes stay in memory and out of storage, URLs and analytics. Reloading a signup code step asks for its password again. Only an explicitly uncertain verification retry may reconcile an already-consumed code by proving the same email/password. Navigation cancels late authentication replies on both sign-in routes.

Google owns its visible sign-in button. Its supported pill shape, measured width and 40px height match the Apple button without overlays or iframe restyling. The initial SDK and each button receive a supported locale (Dari or English, with English for Pashto). Resizing re-renders presentation while preserving the same nonce and credential callback; aborting a mount disconnects its observer and pending resize timer.

Auth history changes cancel pending sign-in, including browser Back, so a late response cannot open an account after the visitor leaves. The existing Apple `/app#...` return remains compatible: its fragment is removed before routing or provider scripts load, and completion is consumed once. Sign-out returns to `/app/sign-in` without replaying a completed Apple return.

## Data and security

The workspace is free. Kaata Gold covers adding photos and voice notes to tallies. On the web it costs 200 AFN monthly or 2,000 AFN yearly, prepaid through HesabPay. See [Kaata Gold](web-pro.md) for mobile plans, payment verification, renewal and deployment checks.

`GET /v1/sync/ledger?vault_id=...` reads current authorization, vault metadata, all events and tab bindings in one repeatable-read transaction. It folds the current event log, including events newer than any persisted snapshot. It does not expose a second source of ledger truth. Reads are authenticated, rate-limited and `no-store`. Exact decimal amounts are returned as strings; UI arithmetic uses integer hundredths, and totals never mix currencies. Only the estimate in [Market rates](#market-rates) does, for a kaata that asked for it.

Writes use the existing device registration, server witness and signed `/v1/sync/push` endpoints. The browser signs Ed25519 events with the same canonical encoding as mobile. Credit checks and role enforcement still run on the server. New kaatas include signed membership/device genesis, shop profile and currency-setting events. Editing reloads the current ledger and checks the prior entry revision; amendments carry only changed fields. Concurrent changes between that check and push retain the existing mobile last-writer-wins behavior, rather than a new compare-and-swap guarantee.

Customer notes use `person_note_set` with a 2,000-code-point limit and revision checks before signing. Relationship-scoped `/v1/sync/person-notes` pages expose private revisions in signed-clock order, without changing mobile's existing recovery stream. Claimed actor fields are not treated as verified author identity. Customer notes are never added to statement exports. Independent credit settings reuse authenticated GET/PUT `/v1/sync/credit-limits`; fresh-policy checks catch known conflicts but do not provide atomic compare-and-swap. Blank caps mean unlimited, zero means no new exposure, and currencies never net or convert. Disputed entries are excluded from financial totals. The additive `credit_balances_complete` marker gates web exposure calculations during mixed-version deployments.

Ledger and credit-policy requests share `WEB_SYNC_HEADERS`, including currency-edit and shared-account format support. Omitting these from credit reads or saves makes the server reject books with corrected currencies or grouped shared accounts as outdated clients (HTTP 426), even when their ledger opens normally. The server's upgrade and membership guards remain authoritative.

The calculator and currency catalog are imported from the same platform-independent mobile modules used by the release. The web Docker context includes only those explicit domain files, their pure money/digit dependencies, the web app and shared palette. No native runtime or private mobile environment files are included.

Every explicit sign-in creates a fresh browser install ID so it cannot rebind a phone. The Kaata JWT, matching browser signing key and pending signed operation persist together in origin-scoped `localStorage`, allowing new tabs and browser restarts to reuse the same credential. When persistent storage is disabled, all three consistently fall back to `sessionStorage`. Existing tab-only sessions migrate with their matching key and pending batch. Provider ID tokens and Apple sign-in challenges are never stored persistently. Keep CSP and HTTPS enabled; browser storage is not protection against same-origin script compromise. Sign out on shared computers.

Sign-out revokes the server credential, clears its signing/retry material and notifies other open tabs. A persisted signed-out marker prevents another tab's legacy cache from restoring a signed-out credential. Delayed sign-in, renewal, sign-out and unauthorized responses cannot overwrite a newer login. Tokens retain the server's 30-day expiry; after seven days, the visible online workspace heartbeat returns a renewed token for the same live account, browser install, provider and credential epoch. Regular use rolls that window forward, while expiry after inactivity and server revocation still require sign-in. Renewal preserves drafts, pending signed IDs and in-flight ledger, credit and payment work.

`GET /v1/auth/providers` exposes only public provider settings: `{google: {client_id} | null, apple: {start_url} | null}`. The backend is the single source of provider configuration. Google Identity Services returns a credential to the browser, which submits it to the existing `/v1/auth/google` token-verifying endpoint. Apple opens the existing backend authorization flow with a browser-specific signed state valid for ten minutes and a nonce. The browser sends its current origin as `return_origin`; the backend permits only `WEB_BASE_URL`, plus `https://www.kaata.af` when the configured site is `https://kaata.af`. The chosen origin is included in signed state and validated again on callback. Apple's registered callback stays `/v1/auth/apple/web/callback`; browser completion returns to `/app` on the initiating allowed origin with a fragment, while Android keeps its app deep link. Browser state and nonce checks bind completion to the sign-in attempt. The callback fragment is cleared before normal workspace navigation. Provider credentials do not belong in server URLs or analytics.

Before sending a mutation, its exact signed IDs are saved with the browser session. A lost response can be retried without creating a duplicate record, including after reopening Kaata. Browser Web Locks serialize writes across tabs using the same install. Explicit rejection clears the retry; uncertain network failures preserve it. Signing out with an unconfirmed save requires acknowledging that the retry will be lost and that the server might already have received the change. This is recovery for an in-flight online request, not an offline outbox.

The workspace subscribes to the existing live notification broker. An authenticated `POST /v1/sync/live-ticket` exchanges the session for an opaque, single-use ticket expiring after 30 seconds; `/v1/sync/web-live` consumes it and revalidates the session before upgrading. The browser never places its session JWT in a WebSocket URL. Native `/v1/sync/live` remains compatible.

Live messages contain invalidation hints, not ledger data. Visible tabs reload the kaata list and current authorized ledger, coalescing bursts for 250 ms and spacing automatic reads at least eight seconds apart. A notification during a read queues a follow-up; rate-limit responses defer reads until their retry window. Connecting/reconnecting also catches up missed changes, and membership changes reconnect the subscription. Account-level hints make newly created kaatas discoverable. Polling every 30 seconds and refresh on focus remain fallbacks; manual refresh is available. Background updates preserve open drafts. Unsynced phone changes appear after the phone uploads them. Revoked-access responses clear displayed ledger data and its open draft. Marketing analytics skip initial workspace visits and redact `/app` paths/query parameters.

## Deployment

Deploy backend and web from the same commit, backend first. The web Cash book asks the API for the source of each cash entry (`include_sources=1`). Until the API supports it, the page says that Kaata is updating. The ledger parity features need no database migration; optional Kaata Gold adds migration `076_web_pro.sql`. Keep the existing mesh signer configured: witnessed admission of another device needs it.

- Existing backend `SESSION_JWT_SECRET` and database configuration continue to apply. Browser sign-in uses the configured Apple and Google providers.
- Set web build argument `VITE_BACKEND_URL` to the API origin.
- Google uses backend `GOOGLE_WEB_CLIENT_ID`, also used by mobile. No separate web client ID or web build argument is needed; remove obsolete `VITE_GOOGLE_WEB_CLIENT_ID` arguments. In Google Cloud, authorize both production origins (`https://kaata.af` and `https://www.kaata.af`) for that Web application client. Local testing requires `http://localhost` and the exact localhost port. The callback-based GIS flow does not need a separate Google redirect URI. Keep the existing consent branding and authorized domains current. See [Google's setup guide](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid).
- Apple uses backend `APPLE_SERVICES_ID` (the existing production Services ID is `af.kaata.auth`), the existing JWT secret, and valid HTTPS API/site origins. `WEB_BASE_URL` defaults to `https://kaata.af`; only for that canonical site, an empty `PUBLIC_API_BASE_URL` uses the fixed `https://api.kaata.af` Apple endpoint. Custom site origins require an explicit HTTPS API origin. Invalid explicit origins disable browser Apple sign-in; request Host headers never select the callback. In Apple Developer, associate the Services ID with the existing primary App ID `af.kaata.app` so users retain their Apple identity across platforms, register the relevant domains, and retain the exact return URL `https://api.kaata.af/v1/auth/apple/web/callback`. The new browser flow reuses that return URL. No additional Apple frontend ID, private key, or client secret is needed for this ID-token flow. Apple does not allow localhost or IP return URLs; use a registered HTTPS environment for real sign-in tests. See [Apple's web configuration guide](https://developer.apple.com/help/account/capabilities/configure-sign-in-with-apple-for-the-web) and [authorization requirements](https://developer.apple.com/documentation/signinwithapplerestapi/request-an-authorization-to-the-sign-in-with-apple-server).
- Caddy serves `/app` with its dedicated GIS CSP, no-store, no-referrer and noindex headers. The marketing-to-workspace link must perform a full document navigation so the browser receives that CSP. Marketing and admin pages retain their previous stricter CSP.
- Production supports both `https://kaata.af/app` and `https://www.kaata.af/app`. Apple begins and finishes on the same allowed origin so existing sessions, pending saves and the sign-in challenge remain in their original browser storage. There is no forced origin redirect or cross-origin session transfer.
- Direct `/app` reloads must fall back to the SPA shell. HTTPS is required for browser signing outside localhost. No new hosting service is needed.
- Auth routes also use the `/app/*` SPA fallback and private headers, so their direct links and reloads work without additional server endpoints.
- Preserve WebSocket upgrades for `/v1/sync/web-live`. The existing live broker and new ticket store are in-process and assume one backend instance. Multiple replicas need shared notification/ticket infrastructure (or appropriate routing); ordinary polling still works during live-channel outages.

## Verification

From the repository root:

```powershell
bun test ./apps/web/src
node --test apps/web/scripts/analytics-privacy.test.mjs apps/web/scripts/social-metadata.test.mjs
cd apps/web
bun run build
```

With a dedicated disposable PostgreSQL test database configured through `POSTGRES_TEST_URL`:

```powershell
cd apps/backend
go test ./internal/auth -count=1 -v
go test ./internal/sync ./internal/httpx -count=1
go test ./internal/vaults -run TestLiveInvalidation -count=1 -v
go test ./cmd/server
```

The database test harness resets its test schema. Never point it at a real application database. Without a reachable test database it skips integration tests; a skipped test is not a verified authorization path.

The mobile-parity update passed 262 web tests across 26 files, the production TypeScript/Vite build, and nine analytics/privacy and metadata checks. The full sync and HTTP middleware suites passed against disposable PostgreSQL, including note revision ordering, pagination, redaction, revoked access and unchanged mobile recovery signatures. Server compilation passed. The temporary database was stopped and removed afterward.

A disposable browser API with synthetic records verified real Ed25519-signed note, tally and currency saves, note history, independent AFN/USD credit-policy saves, country-based currency search, exact-amount search across settled history, currency/date filters and an inclusive single-day range. It also verified that disputed amounts do not enter balances, shared accounts keep private notes without fabricated exposure, viewers cannot edit, and the 390px Dari layout fits without horizontal overflow. A committed note followed by a simulated 503 response displayed the pending-save banner and sign-out warning; retry reused the event ID and produced exactly one revision. CSV tests verify localized current/settled/disputed status labels while preserving all history and formula neutralization. No real provider account or customer record was used.

Provider release checks passed all 233 web tests across 23 files, all nine analytics/privacy and social-metadata tests, and the full backend auth suite against disposable PostgreSQL. A local browser fixture using synthetic Apple credentials verified same-tab completion, immediate removal of the callback fragment, one exchange despite React StrictMode, sign-out without automatic re-entry, and cancellation. A failed Apple exchange displayed an unavailable error; a fresh sign-in attempt then succeeded, with the callback fragment removed in both cases. The real Google Identity Services library rendered its button in that fixture; Google rejected the unregistered `localhost:3004` origin as expected. These checks do not represent completed consent with a real Apple or Google account.

Production `/v1/auth/providers` returns both providers. The Apple button on `www.kaata.af` opens Kaata's branded Apple sign-in page, and browser Back restores an enabled login screen. Both `https://kaata.af` and `https://www.kaata.af` are now saved as authorized JavaScript origins on the existing Google OAuth client. In Chrome, Google's buttons on both origins open the real account chooser showing “to continue to kaata.af,” with no console errors. The popups were closed without selecting an account; no real OAuth consent or complete production provider sign-in was performed.

The OAuth-only release passed all 233 web tests and nine analytics/privacy and metadata checks. Auth, ledger and live-update test fixtures now sign in through Google; the web client has no email/password auth helpers. Browser QA verified that retired signup and recovery URLs redirect to `/app/sign-in`, with no credential fields or separate registration links. A disposable local API verified retry behavior for both an empty provider configuration and a 503 response, followed by recovery to the two provider buttons. The compact screen also passed a 390px Dari RTL check. Earlier synthetic Apple checks verified one exchange per start and sign-out without callback replay; no real provider account was used in these browser checks.

Local browser checks covered existing-account sign-in, existing kaata balances, adding a person, Dari decimal input, entry correction, separate USD/AFN totals, new kaata creation, and Dari layout at desktop and 390px widths. A real isolated API smoke also covered person edits, entry deletion, new-vault signed genesis, sign-out/re-sign-in, and fresh-device witness admission. Mock transport tests cover lost-response retries. Real Google/Apple consent and completed production sign-in, existing Apple-account continuity and a physical-phone round trip still need release-environment verification.

Live-update verification uses real PostgreSQL tests for ticket authentication/revocation, committed event delivery, account isolation, and post-commit kaata lifecycle notifications. Browser transport and refresh-queue tests cover reconnects, heartbeat loss, stale sessions, burst coalescing and rate-limit cooldowns. A disposable local WebSocket fixture verified automatic balance/history/customer changes, preservation of an unsaved draft, and catch-up after disconnection without manually refreshing.
