# Kaata 3.0.0 store screenshots

These promotional compositions use fictional data. The artwork was designed against Android 106 and iOS 69 from `c78b938587cfd24086c1fd686e89c8074e5ef08f`. The production upload manifest targets Android 107 and iOS 70 from `2e8d4abc60f63a3141e9f88717abd6f0a0cf7e3e`.

The six panels show the Kaata home screen, the customer ledger, the tally calculator, customer search, optional app lock, and personal reminders. The Home example shows AFN 22,850 net across 25,850 to collect and 3,000 to pay. The bar below the balance represents two currencies.

The campaign uses a neutral backdrop, the black Kaata mark, satin device rims, and platform-specific camera and side-button details. The app UI uses Kaata's Dari copy, Vazirmatn, JetBrains Mono and Ionicons. Green and cherry retain their collect and pay meanings. Side-aligned black controls sit on the physical right in the Dari layouts.

The medium iPhone uses a Dynamic Island. The large Face ID iPhone uses a notch.

## Source references

- `apps/mobile/components/HomeBalanceSummary.tsx`, `BalanceCardGlass.tsx`, and `PersonRow.tsx`
- `apps/mobile/app/person/[id].tsx`, `CustomerNoteCard.tsx`, and `TallyFlowSummary.tsx`
- `apps/mobile/app/entry/new.tsx`, `EntryCalculator.tsx`, and `lib/calculator.ts`
- `apps/mobile/components/AppLockGate.tsx`, `AppLockBackground.tsx`, and `ReminderEditor.tsx`
- `apps/mobile/lib/colors.ts`, `fonts.ts`, and the Dari catalog in `i18n.ts`

## Export

Run from the repository root:

```
node docs/store-assets/render-store-assets.js
node docs/store-assets/build-upload-manifest.js
```

The optional lead-image variant uses «دفتر حساب، همیشه رایگان» for the free ledger. Run `node docs/store-assets/render-store-assets.js --free-forever` to create six review images in `.generated/free-forever/` and a `free-forever.html` gallery. Use the standard upload manifests when submitting assets, since Google advises against price and promotional content in screenshots and Apple advises keeping prices out of screenshots. [Google Play screenshot guidance](https://support.google.com/googleplay/android-developer/answer/9866151#screenshots) · [App Review Guidelines 2.3.7](https://developer.apple.com/app-store/review/guidelines/#accurate-metadata)

The installed bundled Playwright and Chrome render local files only. The exporter checks fonts, images, unexpected Latin text and visible text overflow/clipping, then guarantees opaque 8-bit RGB PNG output. The manifest builder verifies all 36 exports, exact dimensions, absence of transparency chunks, image hashes and renderer proof. Review galleries, contact sheets and detailed diagnostics are under ignored `.generated/`.

| Destination         | Size        | Folder / Apple display type         |
| ------------------- | ----------- | ----------------------------------- |
| Play phone          | 1080 x 1920 | `screenshots`                       |
| Play 7-inch tablet  | 1260 x 2240 | `tablet-screenshots/7-inch`         |
| Play 10-inch tablet | 1620 x 2880 | `tablet-screenshots/10-inch`        |
| iPhone medium       | 1206 x 2622 | `iphone-6.1` / `APP_IPHONE_61`      |
| iPhone legacy large | 1284 x 2778 | `iphone-6.5` / `APP_IPHONE_65`      |
| iPad                | 2048 x 2732 | `ipad-13` / `APP_IPAD_PRO_3GEN_129` |

`play-screenshots-manifest.json` and `apple-screenshots-manifest.json` contain the ordered upload sets. `store-upload-manifest.json` records their hashes, dimensions and provenance. The artwork is Dari, with `en-US` as the existing primary listing locale. The [3.0.0 search metadata](store-search-metadata-3.0.0.json) describes the storefront updates to apply after production approval.
