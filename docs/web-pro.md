# Kaata Gold

One Gold membership follows the signed-in account on mobile and web. Each Kaata owner decides what that account can see and do in their book. Membership in a book never hands out another person's Gold benefits.

| Free                                                                                                                               | Kaata Gold                                                                     |
| ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Customer tallies in every currency, and gold and silver accounts by weight                                                         | Combined charts and balances across eligible Kaatas                            |
| [Income & expenses](transactions.md), with owner-controlled member access, and the [dashboard for each Kaata](business-summary.md) | New inventory activity, including products, stock movements and product photos |
| Bills without goods from stock, in the phone app                                                                                   | New bills on the web, from Point of sale                                       |
| Viewing [saved inventory](inventory.md) with permission                                                                            | Adding photos, PDFs or voice notes                                             |
| [Customer transfers](transfers.md) and viewing existing attachments                                                                | No ad banner on Home in the phone app                                          |

The server checks the acting account's plan for premium writes and file uploads. A Gold editor with Manage stock access can add products to a Free owner's Kaata. The products and their history belong to the Kaata. The Free owner can open the catalog, view photos and inspect stock history after the editor leaves or Gold expires. New stock activity still requires a Gold account with the right Kaata permissions. Each client builds the combined dashboard from the books that account can read.

Apply migrations through `126_inventory_permissions.sql` and deploy the API before the updated clients. New team members start with Inventory and the cash, bills and income grant hidden. Existing inventory seats keep their previous plan and role permissions until the owner assigns a specific Inventory grant. Older devices can retain previously downloaded records.

Kaata Gold follows the signed-in account across web, iOS and Android. The approved HesabPay prices are **200 AFN for one month** and **2,000 AFN for twelve months**. These are prepaid periods with manual renewal. Ledger currencies do not change the AFN subscription price.

Keep the existing `pro` identifiers, product IDs and payment links for compatibility with previous app versions and subscriptions. Kaata Gold is the display name across the app, website and checkout.

The latest valid expiry across prepaid web purchases, unrevoked grants and store purchases governs Gold access. A Gold ring can appear wherever someone is already allowed to see the member’s Kaata account identity. Billing details and expiry dates stay private. The ring does not change who appears in searches, the order of results, Home sponsorships or access to balances. The legacy API values `trial` and `trial_open` mean free ledger access and have no deadline.

## The price for customers

Send [kaata.af/af/pricing](https://kaata.af/af/pricing) when someone asks what Kaata costs, or the same page in [Pashto](https://kaata.af/ps/pricing) or [English](https://kaata.af/en/pricing). It opens without signing in. [Landing pages](web-landing-pages.md) says what is on it.

## From a Gold banner to a payment

In **Admin → Sponsorships**, set each Kaata Gold image to **Website**. Use [Dari](https://kaata.af/?lang=fa#pricing), [Pashto](https://kaata.af/?lang=ps#pricing) or [English](https://kaata.af/?lang=en#pricing) to match the carousel. Keep the exact query and fragment. These links show the comparison in the chosen language without changing a language someone already picked. On a first visit the link's language also becomes theirs, so the payment that follows is in it too. A signed-in visitor can read it before opening checkout.

On eligible phones, Gold upgrade buttons and first-party Gold banners use **Admin → Sales contact → Gold upgrade destination**. Choose the website subscription page, WhatsApp, or Telegram. The same choice applies to cached copies of the three old Gold chat links that the app recognizes. Website checkout is the default.

In **Sales contact**, set the WhatsApp number and, for Telegram, the public username for a chat that accepts messages. Edit the monthly and yearly invoice drafts separately. A blank plan draft uses the general Gold sales message. The app also uses the general message when the customer has yet to pick a plan. The general sales and Gold support fields each fall back to Kaata’s wording in the customer's language when blank. Telegram mode also directs Gold help and alternative-payment links to Telegram. Website and WhatsApp modes use WhatsApp for those conversations. The customer reviews and sends each draft.

On the website, customers choose a period and then how to pay. Gold activates after HesabPay confirms payment. The chat option supports Atoma Pay, a hawala to Sarai Shahzada and other arrangements. The list customers read on bills and reminders is `WAYS_TO_PAY` in `apps/web/src/pages/admin/messages.ts`. Website sales drafts include the period, the current AFN price and whether it is a purchase or a renewal.

Web drafts include the account ID from **Account settings → General**. **Admin → Gold & billing** and **Admin → Users** find the account by it, with or without the space. Older drafts carry the first eight characters of the internal ID, which both searches still find. A draft about a payment also has the order reference.

When answering older messages, ask what the person wanted to do if the only clue is an activation or membership template. Check for a question they added. For a chosen plan, verify the signed-in account, existing Gold access and outstanding orders before billing. Treat a blocked store, a failed status check and an uncertain payment as distinct support issues. A message alone never establishes payment or activation.

### The Gold page on the web

`/app/subscription` shows one step at a time: the period, the payment, then Gold. The address holds the step, so Back, a reload and a link all work:

- `/app/subscription` shows the two periods and what Gold gives.
- `/app/subscription?plan=month` or `?plan=year` opens the payment for that period. The pricing section on the main page and `/pricing` link there, and signing in keeps it. Use these links in messages and ads.
- `/app/subscription?order=<id>` is where HesabPay sends the customer back. `&unpaid=1` marks a cancelled payment. Both only choose the words on the page. The order on the server says whether it was paid.

`gold-view.ts` decides the step and `webProPayStep` in `lib/web-pro.ts` decides what the pay button does while an earlier order is unsettled. The words are in `gold-copy.ts`. Never describe what HesabPay asks for on its own page. Kaata does not control it.

## Mobile rollout

1. Apply migrations `115_receipt_method.sql` and `116_kaata_pro_store.sql` and deploy the API before enabling the clients. Coordinate the upload restriction with the mobile update. Older clients can read existing attachments but cannot explain a new `403 pro_required` response. Blocked mobile files stay local and can be retried after purchase.
2. Deploy the API and web handoff together before releasing new mobile binaries. The mobile and web apps use the same authenticated status, checkout and order endpoints. Keep merchant credentials exclusively on the backend. No separate store products or RevenueCat keys are needed for these plans.
3. The standalone Android APK uses the `direct` EAS profile. Keep that flag out of store profiles. The app checks the current storefront when opening Kaata Gold, returning to the foreground and starting or resuming checkout. It uses only a local eligibility decision and never stores the country. Missing native modules, query failures and other storefronts support membership sync without a payment link.
4. Google lists Afghanistan among [countries without Play billing](https://support.google.com/googleplay/android-developer/answer/12201481). The Play build checks for a successful `AF` result using [BillingConfig](https://developer.android.com/google/play/billing/integrate). The [billing FAQ](https://support.google.com/googleplay/android-developer/answer/10281818?hl=en) exempts those countries from mandatory Play billing. Confirm the hosted checkout with Play ahead of rollout because its [policy on links](https://support.google.com/googleplay/android-developer/answer/9858738?hl=en) is separate. Revisit this check if Play billing launches in Afghanistan.
5. The iOS build opens an external browser only for a confirmed US App Store storefront (`USA`) under [App Review Guideline 3.1.1(a)](https://developer.apple.com/app-store/review/guidelines/#payments). Check eligibility and review the shared web membership model with Apple when submitting. Neither phone locale nor a selected ledger currency establishes storefront eligibility.

The web checkout can resume a pending prepaid order. An expired link requires a charge review before a replacement. Existing subscriptions and pending reservations still prevent overlapping purchases. The app checks membership when the customer returns and never initiates a store transaction.

### Restoring Gold on a phone

Compare the signed-in identity on the Gold screen with the account in Admin. A revoked grant stays in the history. To restore it, issue a new grant and check the current expiry. The screen displays the effective membership first and skips older checkout links while complimentary time covers the account. An unfinished payment can coexist with a valid grant.

Open Profile, pull to refresh Home, or tap **Refresh Gold status** to fetch access again. The app also rechecks when it returns to the foreground or reconnects, once a minute while active, and ten seconds after detecting a revocation. Each account has its own offline expiry.

### Opening web checkout from the app

Deploy migrations `154_browser_handoffs.sql` and `156_gold_contact_destination.sql`, then deploy the API and website before releasing the mobile update. The app fetches the Sales contact settings when opening an upgrade or help link. In website mode, the authenticated app requests a short-lived, single-use code and opens `https://kaata.af/app/checkout-from-app` in the browser. The URL fragment carries the code and display language. The website clears it before rendering and keeps the code in memory. The app's session token stays on the phone.

A browser already signed in to the same account goes straight to Gold. Otherwise, the customer confirms the account shown by the server to sign in and continue. An existing session for a different account stays in place. Accounts with two-step verification use normal web sign-in when they need a new browser session. The regular website checkout still owns plan selection, pending orders and payment confirmation.

### Earlier mobile payment links

HesabPay's [domain verification](https://docs.hesab.com/quickstart/domain-verification/) can require a browser navigation from the verified merchant origin. After creating or resuming an authenticated checkout, the app opens `https://kaata.af/app/hesabpay` with the order ID, locale and a short-lived proof in the URL fragment. Treat this as sensitive. Never log it. The proof is the lowercase hex SHA-256 digest of the UTF-8 string `kaata.pro.handoff.v1`, the order ID and the original high-entropy signed checkout URL, joined by single LF characters with no trailing newline. Preserve the original URL bytes.

The page clears the fragment before mounting the app. It posts the order ID and proof to `/v1/web-pro/mobile-checkout` without account credentials. The proof grants read access only to the corresponding live pending payment. The page shows the verified plan and AFN amount and sends only the Kaata origin on the user's click to HesabPay. It stores only the order reference, language and time in the same browser tab for up to 20 minutes. A matching return clears the marker and offers a fixed `kaata://pro` link. Going back from HesabPay offers the same link, because the proof is no longer in the address. A missing or expired marker falls back to the ordinary web return. Phone apps from before 23 December 2026 use this handoff as soon as checkout is ready. The app checks the authenticated membership on return and briefly polls for delayed confirmation. Only a verified provider callback can add paid time.

Eligible Android users open the handoff in a Custom Tab, with the system browser as a fallback for the same order if the tab fails to open. Eligible iOS users open it in the system browser. The Gold screen can also open an existing payment in the system browser or take the user directly to the web plans. Web sign-in and sign-up from the plans return to `/app/subscription`.

Free accounts see **Upgrade to Kaata Gold** at the bottom of the sidebar's wider column and inside the account menu. On small screens, open the menu button first. Active members can open **Manage subscription** inside the account menu. This link also works while membership status is loading or unavailable.

Both links open `/app/subscription`. Its route dialog preserves the mounted workspace and open drafts. The dialog owns scrolling while open, starts at the top, and restores the workspace's scroll position and focus when closed. Loading the subscription module does not hide the ledger. English, Dari and Pashto show the plans, free access, checkout setup or errors, and server-confirmed subscription expiry.

## Payment flow

- Authenticated `GET /v1/web-pro` returns the free ledger access policy, current subscription, fixed plans, checkout availability, exact allowed checkout hosts and any unresolved order ID.
- `POST /v1/web-pro/checkout` accepts a server-known plan and a client request UUID, and answers with the order and its checkout link. The server snapshots the price and period. An account lock prevents concurrent tabs from opening separate live checkouts. Reusing a request UUID never creates another provider session.
- Only the account's newest order can be unsettled. While its payment page is open, the same period opens that page again and a different period replaces it. An order that HesabPay never gave a page is replaced without a question. When a page has closed without a confirmation, the customer is asked whether money left their account before a new payment starts.
- The server calls HesabPay's hosted-checkout API. The API key stays on the backend. The browser receives only the checkout link and order ID. The checkout anchor sends an origin-only referrer, preserving private page paths and the existing authentication-page referrer policy.
- HesabPay returns the customer to the order's address, with `&unpaid=1` after a cancelled payment. Return URLs retain the validated initiating site origin. The configured Kaata origin and its supported `www` equivalent are accepted; arbitrary return destinations are rejected. Browser return data never activates Gold.
- Authenticated `GET /v1/web-pro/orders/{id}` reads only the current account's order. The UI clears provider return parameters and checks this server record. A checkout-link expiry does not prove payment failed. An explicit new checkout after expiry requires reviewing the unresolved payment first; late verified payments remain fulfillable.
- Verified payment notifications update the order and subscription atomically. Globally unique transaction IDs and paid-order checks prevent replay from adding time twice. Renewals extend from the later of the current expiry or the server time, using UTC calendar months with month-end clamping.

HesabPay's published signature verifier accepts a signature and timestamp, without documenting binding to the complete event body. The receiver therefore also requires an independent high-entropy token in its private callback path. After provider verification, it matches the stored random order ID, item ID/name, exact AFN amount and successful-payment fields. Receiver-validation probes never grant subscriptions. Verified notifications for another application are acknowledged without changing Kaata records. Payment failures cannot downgrade a paid order.

See the official [checkout API](https://docs.hesab.com/api-reference/create-payment-session/), [payment-result guide](https://docs.hesab.com/quickstart/handle-result/), [webhook guide](https://docs.hesab.com/webhooks/overview/), and [signature verifier](https://docs.hesab.com/webhooks/verify-signatures/). The extra callback-token check is Kaata's defensive design, rather than an assertion that the provider signs every payload field.

### Recording a payment by hand

Under Gold & billing, **Record payment** and **Mark as paid** offer HesabPay transfer, Atoma Pay, Me2U (mobile credit), cash, bank transfer and other. The server lists what it accepts in `manual_payment_methods`, and the table has the same list in a CHECK (migration 174). A new method needs all three: the list in `internal/webpro/manual_payment.go`, a migration, and the names in `gold-slip.ts` and `revenue-model.ts`. The payment always records the plan's price, also when the customer paid the higher mobile credit price. The form says so when Me2U is chosen.

### Cancelling a payment

In the admin, open the customer under Gold & billing and choose Cancel beside the payment. It works for HesabPay and for payments recorded by hand. Kaata first shows how the Gold period changes. Later payments move forward to fill the gap, a linked invoice is voided or opened again, and the payment leaves revenue, targets and link results. Nothing is deleted: the payment stays under Cancelled payments and can be put back. Kaata never sends money back, so a real refund still happens in HesabPay. The code is `internal/webpro/payment_cancel.go` (migration 149) and `AdminCancelPayment.tsx`.

## Deployment

Migration `076_web_pro.sql` adds account subscriptions and checkout orders. Deploy the backend before enabling checkout; a missing billing API never blocks the workspace.

Configure these backend settings through the existing deployment secret configuration:

```dotenv
HESABPAY_API_KEY=<existing shared merchant key>
HESABPAY_ENVIRONMENT=production
HESABPAY_WEBHOOK_TOKEN=<independent random 32-byte token>
HESABPAY_CHECKOUT_HOSTS=developers.hesab.com
HESABPAY_WEBHOOK_READY=false
```

`developers.hesab.com` was observed in a successful response from the official production create-session API. The allowlist matches exact HTTPS hosts; the client validates it too. Sandbox calls use the provider's separate official sandbox API.

Once the deployed receiver is available, register its private `https://api.kaata.af/v1/web-pro/hesabpay/webhook/<token>` URL for `payment_success` and `payment_failure` in the merchant portal. Its signed validation request must pass before setting `HESABPAY_WEBHOOK_READY=true`. The readiness flag enables creating checkouts, independently of the receiver and open workspace access. Setting it back to `false` closes HesabPay without a new build: the Gold page then offers only WhatsApp, and payments that were already started are still credited. Verify the merchant's website/domain configuration when completing the provider setup.

### Existing merchant receiver

The current HesabPay merchant account permits one API key. Kaata and Kaka Malem
use the same existing merchant key, kept on their backends; coordinate any key
rotation across both applications. Kaata's private callback token remains an
independent secret. The live merchant portal also permits one receiver per event.
Moving those event URLs affects the other application using the same merchant account.
Do not replace them until the user has specifically approved the shared routing
change. The optional server-only setting below preserves verified foreign
notifications through the existing receiver; it is unset by default.

```dotenv
# Set only after approving the existing receiver's use as the relay destination.
HESABPAY_FOREIGN_WEBHOOK_URL=https://existing-merchant.example/api/webhooks/hesabpay
```

The relay destination is a fixed HTTPS DNS URL from deployment configuration,
never from a browser or callback field. Credentials, ports, literal IP addresses,
query strings, fragments and normalized self-loop callback paths are rejected.
An invalid nonempty destination disables new checkout creation and returns a
retryable error for foreign events; it never silently becomes an unset relay.

After the private callback token and HesabPay signature/timestamp checks pass,
the receiver classifies ownership from a minimal envelope. Foreign success and
failure payloads are forwarded synchronously as the original JSON bytes, up to
128 KiB, without Kaata authorization, cookies or other incoming headers. The
client validates TLS, refuses redirects and times out after five seconds. Only
the existing receiver's HTTP 200 acknowledges a foreign delivery; other statuses
and timeouts return 503 so HesabPay can retry with a fresh timestamp/signature.
There is no asynchronous replay queue for expiring signatures.

Here, unmatched means that the order ID is not present in Kaata's database. A
late notification for a deleted Kaata order also falls into that category; it
cannot recreate an account or restore its entitlement. Review this routing
boundary together with the added availability dependency before switching an
existing merchant receiver.

Kaata's known successful payments retain strict order/item/amount matching and
exactly-once fulfillment. Known Kaata failures are acknowledged locally without
downgrading a paid order. Validation probes stay local, and unverified events
never reach the other receiver. With the optional destination unset, verified
foreign events retain the original acknowledge-without-forwarding behavior.

The backend logger redacts the callback token. Proxies and external request logs must also keep that private path confidential. Never add the merchant key or callback token to a tracked file, frontend build argument, browser storage or public environment variable.

### Production routing

On 31 October 2026, both production HesabPay events were moved to Kaata's private
receiver after approval of the shared routing. Both provider validation requests
returned HTTP 200. Forwarding was applied and verified in the healthy runtime
before either event moved; a credential-free HTTPS request from that container
to Kaka Malem's existing receiver returned HTTP 200 in under one second with
certificate verification enabled. Checkout readiness was then enabled in both
the encrypted deployment configuration and running service. Web access remains
`trial_open` for every account.

Kaka Malem uses the same existing merchant key. Its timestamp window now matches
Kaata: ten minutes old and one minute ahead. Its PostgreSQL 16 compatibility fix
and migration 0053 are deployed, and the invoice timer below is active. These
validation and network checks do not establish a completed real payment or an
actual foreign payment notification passing through the relay.

For rollback, disable new checkout creation first. Keep forwarding configured
while either provider event still points to Kaata: an unset relay acknowledges
unmatched notifications without forwarding. Restore both existing Kaka Malem
receiver URLs before removing the relay destination.

### Production domain ownership

On 31 October 2026, `kaata.af` and `kakamalem.com` were verified and enabled in
HesabPay's production registered domains. Each Cloudflare zone retains its
public `_hesabpay-prod` TXT ownership proof. The same existing merchant API key
remains unchanged. Kaka Malem remains Primary as a management preference; it
does not restrict the shared key to that website. Existing website and email
routing records were preserved.

Both payment receiver checks were refreshed after verification and returned
HTTP 200 with the existing shared receiver URLs.

Keep both TXT records for future manual ownership rechecks. Follow the official
[domain verification guide](https://docs.hesab.com/quickstart/domain-verification/)
when maintaining registrations or replacing an expired challenge.

### Shared VPS invoice worker

Kaka Malem's subscription invoice queue runs every minute through the host's
`kakamalem-subscription-invoices.timer` and matching oneshot service. The runner
at `/usr/local/libexec/kakamalem-subscription-invoices.py` discovers the current
healthy Kaka Malem container and invokes its invoice endpoint over container-local
HTTP. It reads the existing `CRON_SECRET` inside that container; the host files
contain no copied credential. A deployment does not require changing a container
ID in the schedule. Systemd prevents overlapping host runs, and the application
also locks invoice jobs across replicas. Check the service result and queue age
when investigating delayed receipts. This schedule processes invoice PDFs and
emails; payment recording and subscription activation happen in the webhook.

## Verification

Web client tests cover authenticated account scope, request identity, fixed prices, unsafe checkout URLs, malformed responses and untrusted return data. Backend tests use disposable PostgreSQL and a simulated provider to cover binding, concurrent reservations and renewals, replay, failed and delayed payments, receiver probes, account isolation, and calendar boundaries. A production setup checkout validated the supplied key and actual checkout hostname without making a payment. A receiver-validation check verifies delivery setup, not a completed payment.

This release passed all 271 web tests across 27 files, nine privacy/metadata checks, the production TypeScript/Vite build, nine web membership tests with real disposable PostgreSQL, the full backend auth suite, HTTP middleware tests and server compilation. Browser QA with sample records verified optional trial access during billing setup/outage, preserved note drafts, the yearly checkout and origin-only link, explicit expired-payment review, a paid receipt alongside an older pending payment, and the 390px Dari layout. Test services and the temporary PostgreSQL cluster were stopped and removed after verification.

The optional shared-receiver relay update passed all 15 web membership tests, including
six new TLS relay tests, real disposable PostgreSQL lifecycle checks, HTTP
middleware tests and server compilation. Coverage includes untouched legacy
success/failure JSON, header isolation, body limits, verification before
forwarding, local probes, normalized self-loop rejection, redirect refusal,
200-only acknowledgement, timeout retries and no forwarding of known Kaata
paid/replayed/tampered/failed orders. Its temporary PostgreSQL instance was
stopped and its data removed. These checks do not switch merchant receivers or
authorize forwarding in production. The subsequent approved production cutover
and its live checks are recorded above.
