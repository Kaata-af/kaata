# Landing pages

Every ad should open the page written for its reader. Each page makes one promise, shows it in an example that plays by itself, and leads to one button.

| Page         | Written for                                            | Promise                                   | Example                                                                                          |
| ------------ | ------------------------------------------------------ | ----------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `/`          | Families who buy on credit at the corner shop          | Shop credit, no misunderstandings         | The shopkeeper writes, the balance arrives on your phone and everyone at home knows              |
| `/personal`  | Anyone who lends to or borrows from family and friends | Never forget who owes you                 | A notebook of loans that adds up on two sides                                                    |
| `/inventory` | Shopkeepers                                            | Write the bill. Kaata does the rest.      | A bill with its cash and credit, the cash book on one side and the customer's kaata on the other |
| `/hawala`    | Sarrafs                                                | At the end of the day, your books balance | A hawala sent and one received, with the till and the other sarraf's account                     |
| `/download`  | People who have already decided                        | Both stores and a code to scan            |                                                                                                  |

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

| Page             | Android     | iPhone    | Computer                                 |
| ---------------- | ----------- | --------- | ---------------------------------------- |
| `/`, `/personal` | Google Play | App Store | The download page, with its code to scan |
| `/inventory`     | Google Play | App Store | Kaata web                                |
| `/hawala`        | Google Play | App Store | Kaata web                                |

The quieter second link is the video guide on the main page. On the other pages it opens a WhatsApp chat with us, and its first line says which page the question is about. The round WhatsApp button further down sends the same line.

## Changing a page

The words are in `home-copy.ts`, `personal-copy.ts`, `inventory-demo-copy.ts` and `hawala-copy.ts` under `apps/web/src/pages/`, always in all three languages. `lib/i18n.tsx` has the sentence below each headline (`personal.sub`) and the page title (`personal.title`). Search results and shared links use them too.

- Start with what the reader gains. Show it before explaining how it works.
- Claim only what the public app does today, on both kinds of phone. Say where Kaata Gold is needed.
- Use invented people in the examples. The sums come from the app's own code (`inventory-example.ts`, `hawala-example.ts`, `personal-example.ts`), and nothing typed there leaves the page.

**Whoever changes a landing page adds a line to `apps/web/src/pages/admin/landing-changes.ts`:** when it went live in Kabul, on which pages, and what a visitor sees now. The report marks it in the chart and can compare the days before and after it. Leave out what nobody would notice.

A new page needs a route in `App.tsx`, a line in `SITE_PATHS` (`lib/language.ts`) and in `prerender.tsx`, its path in the `Caddyfile` and its addresses in `sitemap.xml`. `bun test scripts` compares these with each other. If ads lead to it, add it to `landingPages` in `apps/backend/internal/admin/landing.go` and to `PAGE_NAMES` in `landing-model.ts` as well.

### Pictures for shared links

WhatsApp and Facebook show a picture with the page's headline, one for each page and language. Make them again after changing a headline or an amount in the example:

```bash
cd apps/web
node --experimental-strip-types scripts/render-social-images.mjs --pages
```

Raise `VERSION` in `src/lib/share-image.ts` first, because both services keep a picture for as long as its address stays the same. Leave the earlier files in `public/og/` for links that people have already sent. The Dari download link keeps the general Kaata picture.
