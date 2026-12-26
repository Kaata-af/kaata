# Kaata visual language

## Current direction

Matee confirmed the current direction on **December 3, 2026**: soft red and
green color, blurred gradients or glows, and frosted-glass blur. Purple and the
old Aubergine identity are not current brand guidance. Older Canva artwork may
use blue-and-glass styling; treat those campaign pieces as historical.

The everyday app still uses neutral reading surfaces and black primary actions.
Red/garnet identifies money paid or given; green/emerald identifies money
received or collected. Keep text, arrows, and labels with those colors so hue is
never the only signal. Glass and blur belong on decorative or background
surfaces; keep important text and touch targets crisp, and respect reduced-
transparency settings.

For exact implementation colors, use `apps/mobile/lib/colors.ts` and
`apps/web/src/theme.ts`. The mobile balance-card glass treatment is implemented
in `apps/mobile/components/BalanceCardGlass.tsx`. Follow those current sources
when matching the product UI; do not infer current colors from old artwork.

## The name in each language

| Language | One   | Several | In a sentence                                                                                          |
| -------- | ----- | ------- | ------------------------------------------------------------------------------------------------------ |
| English  | Kaata | kaatas  | A kaata is one ledger. The product keeps its capital letter.                                           |
| Dari     | کاتا  | کاتاها  | It never changes.                                                                                      |
| Pashto   | کاټه  | کاټې    | `د کاټې`, `له کاټې سره`, `کاټې ته`, but `په کاټه کې`. In other names it stays: `کاټه ګولډ`, `کاټه وېب` |

The web follows this everywhere. The phone app still has a few older lines with کاټا; correct them when you change them.

## Legacy palette and assets

`apps/_shared/brand-palette.json` still contains the old values:

| Color     | Value     |
| --------- | --------- |
| Aubergine | `#4A2A50` |
| Saffron   | `#ECB84A` |
| Ivory     | `#F9F2E7` |
| Charcoal  | `#29222B` |
| White     | `#FFFFFF` |

The existing flyer and social generators, plus `marketing/assets/logo.png`,
still use that palette. These files are retained to reproduce existing
artwork; they are **legacy assets**, not the approved direction for new
marketing or product work. Do not use the aubergine logo for new artwork.
Existing flyers, posts, screenshots, statements, and store assets remain
historical until Matee asks to update them.

## Historical store campaign

The October 2026 Persian store campaign used a separate white/blue design with
a thin yellow, blue, and red footer. Its files live under
`docs/store-assets/`; the campaign's colors and copy describe that specific
historical campaign, not the current red/green glass direction. The current
store-listing copy and delivery records remain in
[`store-listing.md`](store-listing.md) and
[`2.2.0-production-release.md`](2.2.0-production-release.md).

## Logo artwork

There is no editable logo master. The original app and website marks are white
K artwork on black; the legacy marketing mark is recolored to aubergine by
`marketing/recolor_logo.py`. Do not treat the aubergine recolor as the current
marketing mark or recolor product assets through that script. For new creative,
use a current supplied Kaata logo/reference; if it is not available, keep the
composition clean rather than substituting the old purple mark.
