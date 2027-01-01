# Landing pages

Every ad should open the page written for its reader. Each page makes one promise, shows it in an example that plays by itself, and leads to one button.

| Page         | Written for                                            | Promise                                   | Example                                                                                          |
| ------------ | ------------------------------------------------------ | ----------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `/`          | Families who buy on credit at the corner shop          | Shop credit, no misunderstandings         | The shopkeeper writes, the balance arrives on your phone and everyone at home knows              |
| `/personal`  | Anyone who lends to or borrows from family and friends | Never forget who owes you                 | A notebook of loans that adds up on two sides                                                    |
| `/inventory` | Shopkeepers                                            | Write the bill. Kaata does the rest.      | A bill with its cash and credit, the cash book on one side and the customer's kaata on the other |
| `/hawala`    | Sarrafs                                                | At the end of the day, your books balance | A hawala sent and one received, with the till and the other sarraf's account                     |
| `/download`  | People who have already decided                        | Both stores and a code to scan            |                                                                                                  |
| `/pricing`   | Customers who ask what Kaata costs                     | Kaata is free. Gold is 200 AFN a month.   |                                                                                                  |
| `/links`     | Anyone who wants to follow or recommend Kaata          | Everything from Kaata in one place        |                                                                                                  |

Send `/pricing` when someone asks for the price on WhatsApp. It has Free and Gold beside each other, what only Gold adds, everything that is in both, how to pay and what happens when Gold ends. The main page has a shorter pricing section that shares its two cards, its questions and its way to the payment (`components/Pricing.tsx`). The amounts come from `WEB_PRO_OFFERS`. A few sentences have them in words, and `PricingPage.test.tsx` fails when they differ.

Bills are free in the phone app. On the web a new bill comes from Point of sale, which needs Gold, so every price text says "bills in the phone app". Take that limit out again when the new Inventory on the web is public (`stock-switch.ts`).

`/links` is the one address for a profile, a business card or a customer who passes Kaata on. Its profiles are the ones in the footer (`components/SocialProfiles.tsx`), with the addresses from `env.ts`. Opening a row is not counted. The two stores still learn which Kaata link a visitor came with, as on every other page.

## Links for ads and messages

Put the language first: `kaata.af/af` is Dari, `kaata.af/ps` Pashto and `kaata.af/en` English. The page comes after it, as in `kaata.af/af/personal`, `kaata.af/ps/hawala` or `kaata.af/en/inventory`.

- An address with a language always opens in it. On a first visit the app keeps that language too.
- An address without one opens in the language this visitor chose before. A first visit gets Dari, or Pashto when the phone asks for it. A phone set to English still gets Dari, because most phones in Afghanistan are set to English.
- Choosing another language on the page changes the address, so a copied link opens the same page.
- `?lang=ps` works on every public page as well. Keep the exact form of the [Gold banner links](web-pro.md#from-a-gold-banner-to-a-payment).

Give each ad a name of its own with `?s=`, for example `kaata.af/af/personal?s=fb-sewing`. Use lowercase letters, digits and hyphens. Start the name of an ad with `fb-`, or save it under **Admin → Links** with the channel Facebook ad. Only then does it count as an ad. A phone keeps the newest name it came with for 30 days, so test a new link in a private window.

**Admin → Links** shows what each name brought ([links.md](links.md)). **Admin → Activity → Landing pages** shows how many visits of each page led to a store, an install and an account, and compares before and after. Ads can only be compared there when each has a name of its own.

## Where the main button leads

`startingPoint` in `apps/web/src/lib/landing.ts` decides this from the page and the device.

| Page                         | Android     | iPhone    | Computer                                 |
| ---------------------------- | ----------- | --------- | ---------------------------------------- |
| `/`, `/personal`, `/pricing` | Google Play | App Store | The download page, with its code to scan |
| `/inventory`, `/hawala`      | Google Play | App Store | Kaata web                                |

On `/pricing` the two Gold buttons open the payment for that period, after signing in. `/links` has a row for each place instead of a main button. Every phone gets the same page, and `Links.css` puts the App Store first on an iPhone before any script runs.

The quieter second link is the video guide on the main page. On the other pages it opens a WhatsApp chat with us, and its first line says which page the question is about. The round WhatsApp button further down sends the same line.

## Changing a page

The words are in `home-copy.ts`, `personal-copy.ts`, `inventory-demo-copy.ts`, `hawala-copy.ts`, `pricing-copy.ts` and `links-copy.ts` under `apps/web/src/pages/`, always in all three languages. `lib/i18n.tsx` has the sentence below each headline (`personal.sub`) and the page title (`personal.title`). Search results and shared links use them too. Only `/pricing` has its own sentence for those, `pricing.search`, because a shared link must also say what Kaata is.

- Start with what the reader gains. Show it before explaining how it works.
- Claim only what the public app does today, on both kinds of phone. Say where Kaata Gold is needed.
- Many phones here are old. These pages must open in Chrome 80 and iOS 13, so use no `replaceAll` or `.at()`, no `:is()` in a rule the page depends on and no `gap` in a flex row. `older-iphones.test.mjs` checks the functions.
- Use invented people in the examples. The sums come from the app's own code (`inventory-example.ts`, `hawala-example.ts`, `personal-example.ts`), and nothing typed there leaves the page.

**Whoever changes a landing page adds a line to `apps/web/src/pages/admin/landing-changes.ts`:** when it went live in Kabul, on which pages, and what a visitor sees now. The report marks it in the chart and can compare the days before and after it. Leave out what nobody would notice.

A new page needs a route in `App.tsx`, a line in `SITE_PATHS` (`lib/language.ts`) and in `prerender.tsx`, its path in the `Caddyfile` and its addresses in `sitemap.xml`. `bun test scripts` compares these with each other. If ads lead to it, add it to `landingPages` in `apps/backend/internal/admin/landing.go` and to `PAGE_NAMES` in `landing-model.ts` as well.

### Pictures for shared links

The home page, the download page, invitations and every bill show one general picture, in the language of the page: «چقدر دادید؟ چقدر گرفتید؟» and below it «به همیشه رایگان». Its words are in `src/lib/share-image.ts`. This makes it again:

```bash
cd apps/web
node --experimental-strip-types scripts/render-social-images.mjs
```

The other landing pages show a picture with their own headline, one for each page and language. Make them again after changing a headline or an amount in the example:

```bash
cd apps/web
node --experimental-strip-types scripts/render-social-images.mjs --pages
```

Names after `--pages` make only those pages, as in `--pages pricing links`.

Raise the number in `src/lib/share-image.ts` first, because WhatsApp and Facebook keep a picture for as long as its address stays the same. The general one also has its number in `apps/backend/internal/shared/handler.go`, for the bills. Leave the earlier files in `public/og/` for links that people have already sent.
