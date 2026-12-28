# Kaata 3.2.0 store artwork

The six images show balances in afghanis and dollars, one customer's running balance, the tally calculator, a sales bill, the cash book and an offline tally. The Play feature graphic uses the same Home capture as the first panel.

## Capture sources

The [source images](captures/3.2.0/) come from the 3.2.0 Android release bundle, build 116 at commit `9c37abbf7ed362c569e54c7c523af7439694f0a1`. The names, shop, items and transactions are fictional. The app was set to Dari with the Solar Hijri calendar.

Three emulator viewports provide separate phone, Android tablet and iPad layouts. The renderer preserves each app image's aspect ratio, replaces the system bars, and adds device frames and Dari captions. Both Apple phone sizes use the phone capture. Both Android tablet sizes use the same 9∶16 composition. The Apple layouts represent the shared app UI for iOS build 77. They were captured on Android.

## Export

From the repository root run

```
node docs/store-assets/render-store-assets.js
node docs/store-assets/build-upload-manifest.js
```

The renderer uses local Playwright and Chrome. It checks the caption text, fonts, image loading and frame boundaries. Check the app content in the PNGs visually, including the language, status bars, balance figures and presence of ads. Review both `.generated/contact-sheet-apple.png` and `.generated/contact-sheet-play.png` before uploading.

The manifest builder verifies the dimensions, renderer hashes and opaque 8-bit RGB encoding for all 36 screenshots and the Play feature graphic. The build identifiers describe the captured release and stay fixed when app development continues.

| Destination         | Size        | Folder / Apple display type         |
| ------------------- | ----------- | ----------------------------------- |
| Play graphic        | 1024 x 500  | `feature-graphic.png`               |
| Play phone          | 1080 x 1920 | `screenshots`                       |
| Play 7-inch tablet  | 1260 x 2240 | `tablet-screenshots/7-inch`         |
| Play 10-inch tablet | 1620 x 2880 | `tablet-screenshots/10-inch`        |
| iPhone medium       | 1206 x 2622 | `iphone-6.1` / `APP_IPHONE_61`      |
| iPhone legacy large | 1284 x 2778 | `iphone-6.5` / `APP_IPHONE_65`      |
| iPad                | 2048 x 2732 | `ipad-13` / `APP_IPAD_PRO_3GEN_129` |

`play-screenshots-manifest.json` and `apple-screenshots-manifest.json` contain the ordered upload sets. `store-upload-manifest.json` records their hashes, dimensions and provenance. The artwork is Dari, with `en-US` as the existing primary listing locale. The [3.0.0 search metadata](store-search-metadata-3.0.0.json) is retained as a historical reference.
