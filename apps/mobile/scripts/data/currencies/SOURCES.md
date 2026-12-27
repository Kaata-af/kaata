# Currency catalog sources

The mobile app bundles the generated `lib/currency-catalog.ts`; it does not
download currency data at runtime. Regenerate with
`node apps/mobile/scripts/gen-currencies.mjs`, or verify with `--check`.
The generator checks SHA-256 hashes after normalizing line endings to LF.

## Current ISO 4217 codes

- Publisher: SIX, the ISO 4217 Maintenance Agency.
- Register: [List One: Current Currency & Funds](https://www.six-group.com/dam/download/financial-information/data-center/iso-currrency/lists/list-one.xml).
- Publication date in the downloaded XML: 2026-09-17.
- Source and explanation: [SIX Financial Data Standards](https://www.six-group.com/en/products-services/financial-information/market-reference-data/data-standards.html).
- Snapshot downloaded on 2026-10-24 as `iso-4217.xml`.

The register contains 178 distinct codes. The picker includes gold and silver
alongside all 155 codes with a numeric minor unit that are not marked
`IsFund="true"`. The 21 excluded codes describe fund/accounting units, other
metals, SDR, bond units, testing, or transactions without a currency.
Historical currencies from List Three are excluded. SVC and VED remain
selectable because SIX still lists them in List One, even though Unicode
no longer considers them everyday tender currencies.

The ISO minor-unit value is retained as metadata. It does not change Kaata's
existing two-decimal amount-storage contract, convert balances, or apply a
new rounding policy.

## Iranian toman

The generator adds Iranian toman (`IRT`) alongside Iranian rial (`IRR`) after
validating the ISO list. Kaata uses `IRT` as a local code for separately
entered toman amounts. Each unit has its own totals, and switching between
them leaves existing entries unchanged. Toman uses Kaata's two-decimal
precision. Its localized names, symbol and search aliases live in the generator.

## Gold and silver

Gold (`XAU`) and silver (`XAG`) use troy ounces as specified in the pinned
CLDR currency names. The generator writes the names of all four metal units in
three languages, and what stands after an amount (`unit`). ISO lists their minor units as `N.A.`,
so Kaata records quantities to 0.01 troy ounce. Each metal has its own
balance. Kaata does not apply market prices or convert quantities to cash.

Kaata also defines two independent units, `AUM` (fine gold, mg gold) and
`AGM` (fine silver, mg silver). These are application codes, outside ISO 4217.
One unit is one milligram of fine metal. This keeps the ledger's two decimal
places and preserves a scale reading of 0.001 g. No saved ounce balance is
converted or relabeled.

## Localized labels, symbols, and country search

All Unicode snapshots are pinned to [CLDR JSON 49.0.0](https://github.com/unicode-org/cldr-json/tree/49.0.0/cldr-json):

- `cldr-numbers-full/main/{en,fa-AF,ps}/currencies.json` →
  `currencies-{locale}.json`.
- `cldr-localenames-full/main/{en,fa-AF,ps}/territories.json` →
  `territories-{locale}.json`.
- `cldr-core/supplemental/currencyData.json` → `currency-data.json`.
- [Upstream LICENSE](https://github.com/unicode-org/cldr-json/blob/49.0.0/LICENSE) → `LICENSE`.

Currency names use English, Afghan Dari (`fa-AF`), and Pashto (`ps`). The nine
previously reviewed Kaata labels and symbols are preserved. SVC and VED lack
Dari/Pashto CLDR names, so their translations are explicit generator
overrides. New currencies use the standard English symbol or their ISO code,
not a narrow symbol that would collapse many currencies into `$` or `Rs`.

Search aliases include the ISO English currency/entity names, original CLDR
currency labels, and localized names of territories using each currency on
2026-10-24 according to CLDR. They are search aids, not a statement that a
currency is the only tender in a territory. The picker displays the currency code
alongside the localized name so shared symbols remain distinguishable.
