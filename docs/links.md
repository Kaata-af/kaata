# Links: from a tap to a new customer

Every post, ad, flyer and WhatsApp message gets its own link, `kaata.af/go/<name>`. The admin's Links page makes them and shows what each one brought: clicks, installs, sign-ups and Gold.

## The path of one tap

1. **Tap.** `kaata.af/go/<name>` goes through the website's Caddy to the Go server (`internal/visit/link.go`). The server writes the click down before any page loads, then sends the visitor on. A slow page, an ad blocker or a closed tab cannot lose it. Nothing that fails may stop the visitor.
2. **Where it goes.** The download page, the store itself, a page of the website, a WhatsApp chat, or another address. The store and page targets carry the name on.
3. **The website remembers.** `apps/web/src/lib/analytics.ts` keeps the last link this browser opened for 30 days. The newest link always wins.
4. **The store.** The Google Play address says which link it was, in `kaata_source` and `kaata_link`. The App Store address carries it as the campaign (`ct`), which Apple only reports as a total.
5. **Install.** The app's first check-in credits the link (`internal/visit/credit.go`).
6. **Sign-up.** An account opened in the browser reports its link through `POST /v1/account/source`. An account opened in the app belongs to the link of its install.
7. **Gold.** The payments of those accounts count for the link. Cancelled payments do not.

How many visits of a public page went on to a store, and whether that changed, is in Activity → Landing pages ([admin-analytics.md](admin-analytics.md#landing-pages)).

An old address with `?s=<name>` still works, on any public page. Links nobody saved are listed as "unsaved" and can be saved with their history.

## What counts as a click

A row in `web_visits` with `arrival` and no `skip`. Every other tap is kept too and says why it does not count:

| `skip` | Meaning |
| --- | --- |
| `bot` | A crawler, or a chat that loads the address to draw its preview |
| `own` | One of Matee's own devices (switched on in the admin's settings, cookie `kaata_own`) |
| `repeat` | The same phone opened the same link within the hour |

A test from another phone therefore counts at once, and a test that does not count shows its reason in the click list.

## How an install is credited

- **Android:** only when Google Play says the app came from a Kaata link. A phone without that word came from somewhere else, however busy its network is. App versions up to 2.3.0 only send the kind of link (ad, post or bill). The visit from the same network within a day then says which one it was. Newer versions send the name itself (`install_referrer_link`). A name that nobody saved yet is kept as it is, and saving it brings its installs along.
- **iPhone:** Apple tells the app nothing. The install is matched to a visit from the same network within an hour, or within three hours after a tap on the store button. This is a guess, and the page says so.
- One visitor brings one install, never two. Only installs from the last 24 hours are matched.

## Data

- `links` holds the saved links. `web_visits` holds each tap and visit for 180 days. `web_visit_days` keeps the daily totals after that.
- `installs.link_id` / `link_method` and `account_sources` say what a link brought.
- Built-in links (`bill_share`, `facebook_ads`, `organic_posts`) and the Outreach links (`wa-shop`, `wa-cust`) are ordinary rows.
- Country comes from Cloudflare. Phone type and app come from the browser's own description. A click id is only ever sent to our own server, never to Google or Apple.

## Rules that are easy to break

- `/v1/visit` must stay a plain-text request. A JSON one makes the browser ask first and drop the visit without a word. That lost every visit until 2026-12-26.
- The app in people's hands knows only `facebook_ads`, `organic_posts` and `bill_share`. Every other link must say `organic_posts` in `kaata_source`, or Google Play's proof is lost.
- `X-Kaata-Visitor-IP` can be written by anyone. It describes clicks and separates live-link visitors within the request address’s own rate limit. It never decides who has access.
- Apple's own campaign totals are typed in on the page. Apple shows a campaign only after it brought at least five people.
