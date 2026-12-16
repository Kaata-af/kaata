# Kaata Pro

Kaata Web keeps its open trial for core workspace access. The free mobile Summary, tallies, text notes and access to existing files remain available before purchase and after expiry. Adding an image or voice recording requires an active membership for the account doing the upload. Book and entry permissions still apply. The server checks membership before reading the upload. Free members with permission may still read and remove files.

Pro follows the signed-in account across web, iOS and Android. The approved HesabPay prices are **200 AFN for one month** and **2,000 AFN for twelve months**. These are prepaid periods with manual renewal. Ledger currencies do not change the AFN subscription price. Native store products have their own localized prices and renewal settings.

The latest valid expiry across prepaid web purchases, unrevoked grants and store purchases governs membership. Open trial access alone gives no paid benefits. Active members see no Home sponsorships. Their gold Pro badge denotes paid features and does not verify identity. Directory ordering favors Pro within similar matches, respecting privacy and exact matches.

## Mobile rollout

1. Apply migrations `115_receipt_method.sql` and `116_kaata_pro_store.sql` and deploy the API before enabling the clients. Coordinate the upload restriction with the mobile update. Older clients can read existing attachments but cannot explain a new `403 pro_required` response. Blocked mobile files stay local and can be retried after purchase.
2. For a directly distributed Android APK, use the `direct` EAS profile. This uses the existing authenticated checkout, verified return status and merchant configuration described below. Keep the direct distribution flag out of store profiles. An existing verified web subscription works on all builds.
3. For App Store and Google Play distribution, create auto-renewing monthly and annual products `kaata_pro_monthly` and `kaata_pro_yearly` for `af.kaata.app` with the corresponding one-month and one-year periods. Group the iOS products together. Set prices in each store. Connect both apps to one RevenueCat project, attach only these products to entitlement `kaata_pro`, and include both packages in the current offering. Configure restore behavior to keep purchases with their original app user ID. Use the same project across platforms.
4. Configure `EXPO_PUBLIC_RC_APPLE_KEY` and `EXPO_PUBLIC_RC_GOOGLE_KEY` as public SDK keys for the EAS environment. Keep the RevenueCat **v1 secret** `REVENUECAT_SECRET_KEY` and a separate random URL-safe `REVENUECAT_WEBHOOK_TOKEN` (32–128 characters) exclusively on the backend. Register `POST https://api.kaata.af/v1/pro/store/webhook` for subscription events with `Authorization: Bearer <token>`. Server verification reads the current subscriber from RevenueCat after purchase, restore and webhook notifications. Webhook contents and browser redirects cannot grant time. The billing ID is a private random UUID separate from the public Kaata ID. Refunds or expiry affect only the store record.
5. Use a native development or store build for testing. Expo Go does not run store checkout. Use `REVENUECAT_ALLOW_SANDBOX=true` only on an isolated test backend. Check renewals, restore on a second phone with the same Kaata account, cancellation, expiry, refund, account switching, web purchase recognition and retained attachment access. Confirm live provider setup and review store privacy disclosures before release.

The Pro screen in Profile handles purchase, restore and membership status. If billing is unconfigured, the app shows the current plan and keeps existing benefits. Access-controlled features always depend on server verification.

Opening a native purchase reserves the account for 15 minutes, blocking overlapping web and mobile checkouts. A confirmed subscription or explicit store cancellation releases the hold. An interrupted payment can still settle. The server rechecks RevenueCat after a restore or payment, honors store-reported grace periods and ignores older snapshots. An expired HesabPay link requires a charge review before starting another checkout.

The workspace banner links to authenticated `/app/subscription`. Its route dialog preserves the mounted workspace and open drafts. The dialog owns scrolling while open, starts at the top, and restores the workspace's scroll position and focus when closed. Loading the subscription module does not hide the ledger. English, Dari and Pashto show the plans, open-trial status, checkout setup or errors, and server-confirmed subscription expiry.

## Payment flow

- Authenticated `GET /v1/web-pro` returns the open-trial access policy, current subscription, fixed plans, checkout availability, exact allowed checkout hosts and any unresolved order ID.
- `POST /v1/web-pro/checkout` accepts a server-known plan and a client request UUID. The server snapshots the price and period. An account lock prevents concurrent tabs from opening separate live checkouts. Reusing a request UUID never creates another provider session.
- The server calls HesabPay's hosted-checkout API. The API key stays on the backend. The browser receives only the checkout link and order ID. The checkout anchor sends an origin-only referrer, preserving private page paths and the existing authentication-page referrer policy.
- Return URLs retain the validated initiating site origin. The configured Kaata origin and its supported `www` equivalent are accepted; arbitrary return destinations are rejected. Browser return data never grants Pro.
- Authenticated `GET /v1/web-pro/orders/{id}` reads only the current account's order. The UI clears provider return parameters and checks this server record. A checkout-link expiry does not prove payment failed. An explicit new checkout after expiry requires reviewing the unresolved payment first; late verified payments remain fulfillable.
- Verified payment notifications update the order and subscription atomically. Globally unique transaction IDs and paid-order checks prevent replay from adding time twice. Renewals extend from the later of the current expiry or the server time, using UTC calendar months with month-end clamping.

HesabPay's published signature verifier accepts a signature and timestamp, without documenting binding to the complete event body. The receiver therefore also requires an independent high-entropy token in its private callback path. After provider verification, it matches the stored random order ID, item ID/name, exact AFN amount and successful-payment fields. Receiver-validation probes never grant subscriptions. Verified notifications for another application are acknowledged without changing Kaata records. Payment failures cannot downgrade a paid order.

See the official [checkout API](https://docs.hesab.com/api-reference/create-payment-session/), [payment-result guide](https://docs.hesab.com/quickstart/handle-result/), [webhook guide](https://docs.hesab.com/webhooks/overview/), and [signature verifier](https://docs.hesab.com/webhooks/verify-signatures/). The extra callback-token check is Kaata's defensive design, rather than an assertion that the provider signs every payload field.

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

Once the deployed receiver is available, register its private `https://api.kaata.af/v1/web-pro/hesabpay/webhook/<token>` URL for `payment_success` and `payment_failure` in the merchant portal. Its signed validation request must pass before setting `HESABPAY_WEBHOOK_READY=true`. The readiness flag enables creating checkouts, independently of the receiver and open workspace access. Verify the merchant's website/domain configuration when completing the provider setup.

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

This release passed all 271 web tests across 27 files, nine privacy/metadata checks, the production TypeScript/Vite build, nine Web Pro tests with real disposable PostgreSQL, the full backend auth suite, HTTP middleware tests and server compilation. Browser QA with sample records verified optional trial access during billing setup/outage, preserved note drafts, the yearly checkout and origin-only link, explicit expired-payment review, a paid receipt alongside an older pending payment, and the 390px Dari layout. Test services and the temporary PostgreSQL cluster were stopped and removed after verification.

The optional shared-receiver relay update passed all 15 Web Pro tests, including
six new TLS relay tests, real disposable PostgreSQL lifecycle checks, HTTP
middleware tests and server compilation. Coverage includes untouched legacy
success/failure JSON, header isolation, body limits, verification before
forwarding, local probes, normalized self-loop rejection, redirect refusal,
200-only acknowledgement, timeout retries and no forwarding of known Kaata
paid/replayed/tampered/failed orders. Its temporary PostgreSQL instance was
stopped and its data removed. These checks do not switch merchant receivers or
authorize forwarding in production. The subsequent approved production cutover
and its live checks are recorded above.
