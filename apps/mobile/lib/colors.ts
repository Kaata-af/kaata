// Everyday app chrome is neutral: white reading surfaces, gray separators and
// black actions, including onboarding, the logo and exports. The two entry
// actions use soft tints to distinguish their verbs. The marketing
// palette lives separately in apps/_shared/brand-palette.json for flyers and
// social posts; changing it must not recolor the app. Emerald/garnet direction,
// pending amber, provider artwork and danger keep their semantic meanings.
//
// Khatabook flow-direction convention: collect = money TOWARD you (the
// to-collect balance + "I received" entries); pay = money AWAY from you (the
// to-pay balance + "I gave" entries). One color always means "money toward
// you", on balances AND entries. Kept in sync with the web app
// (apps/web/src/theme.ts) + the backend SSR ledger (internal/shared/templates.go).
export const colors = {
  // Existing branding/onboarding roles remain neutral without changing layouts.
  brandPrimary: "#000000",
  brandAccent: "#171717",
  bgWarm: "#FFFFFF",
  // Keep action intent separate from brand identity so ordinary controls do
  // not become purple whenever the brand palette is used elsewhere.
  actionPrimary: "#000000",
  // Kaata Gold membership and feature icons.
  gold: "#946B0C",
  goldBlack: "#1E1D1B",
  goldLight: "#FFDB89",
  goldBorder: "#695431",
  goldBg: "#44351E",
  // Entry actions identify giving/receiving, independent of asset/liability
  // balances and review outcomes. Keep their arrows and labels as well as hue.
  entryActionGave: "#F6E4D5",
  entryActionGaveText: "#7D4923",
  entryActionGaveCoin: "#ECD0B7",
  entryActionReceived: "#E4EEE6",
  entryActionReceivedText: "#3E6149",
  entryActionReceivedCoin: "#CDDFD1",
  // Paper and ink for notes in the tally history.
  notePaper: "#F5ECD7",
  notePaperBorder: "#E4D6B7",
  notePaperInk: "#59472D",
  providerApple: "#000000",
  pressedOverlay: "#00000008",
  // Linked two-party account marker; never used for money direction.
  sharedAccount: "#2563EB",
  // Backgrounds
  bgDefault: "#FFFFFF",
  bgMuted: "#F7F7F7",
  bgSubtle: "#EFEFEF",
  bgInverted: "#000000",
  // Light frosted balance cards, with an opaque fallback on older phones.
  bgBalanceGlass: "#F6F9F7",
  borderBalanceGlass: "#DBE4DF",

  // Text
  textEmphasis: "#171717",
  textDefault: "#292929",
  textSubtle: "#616161",
  textMuted: "#6B6B6B",
  textInverted: "#FFFFFF",

  // Borders — hairline everywhere
  borderSubtle: "#EFEFEF",
  borderDefault: "#E2E2E2",
  borderEmphasis: "#CFCFCF",

  // Profile contribution intensity, independent of money direction.
  profileActivity: ["#F0F4F1", "#DDF3E4", "#A9E3BD", "#70C990", "#379C63"],
  profileActivitySurface: "#FAFCFA",
  profileActivityBorder: "#E2EBE4",
  profileActivityInk: "#245B3B",

  // Direction / semantic. collect = money TOWARD you (emerald), pay = money
  // AWAY from you (garnet). *Bg is the soft tint behind chips + arrow chips;
  // *Text the readable chip label on that tint; *Strong the saturated accent
  // for the big balance numbers + arrows.
  collectBg: "#E8F4EF",
  collectText: "#0A5A46",
  collectStrong: "#0C745A",
  payBg: "#F8EAEC",
  payCoin: "#F1DADE",
  payText: "#7E1B30",
  payStrong: "#A3203A",

  // Review state of a shared tally, independent of the money-direction colors
  // above. Closed rows show only the pending amber dot; opened labels show
  // each state's 6px dot in a neutral pill. Never a row tint or a button colour.
  // Accept uses the neutral primary action, independent of money direction.
  // The darker pending amber retains contrast at this small size; brand
  // Saffron is too light on white for a status cue. Pinned by selftest:tally-ui.
  reviewPending: "#D29A00",
  reviewAccepted: "#0A5A46",
  reviewRejected: "#A34242",

  // The amber disc on Home when the accounts need him (HomeSafetyLine). Darker
  // than reviewPending, which is too light on white for a sign of its own.
  needsYou: "#B86E00",
  // Its words, and the sheet behind them on the Backups page.
  needsYouText: "#855000",
  needsYouPaper: "#FFF9EE",
  needsYouEdge: "#F3DFBC",

  // The brief grey cue on a tally a notification opened (TallyHighlight).
  tallyHighlight: "#D4D4D4",

  // Reserved for destructive actions only
  danger: "#DC2626",
} as const;

// The faint graph paper behind money, in the web workspace's own shades
// (--collect-* and --pay-* in apps/web/src/globals.css). `square` is a lit
// square, `mark` the bar and arrows, `ink` the figures. A net balance takes the
// lighter sheet, so it never competes with the two sides it comes from.
export type MoneyPaperTone = "collect" | "pay" | "neutral";
export const moneyPaper = {
  collect: {
    paper: "#F0FDF4",
    line: "#CDF9DD",
    edge: "#B9F8CF",
    square: "#A4EEBF",
    soft: "#DCFCE7",
    mark: "#00A63E",
    text: "#016630",
    ink: "#0D542B",
  },
  pay: {
    paper: "#FFF1F2",
    line: "#FFDFE1",
    edge: "#FFD0D5",
    square: "#FFC0C8",
    soft: "#FFE5E7",
    mark: "#E34C67",
    text: "#A0193A",
    ink: "#821631",
  },
  neutral: {
    paper: "#FAFAFA",
    line: "#ECECEC",
    edge: "#E5E5E5",
    square: "#DEDEDE",
    soft: "#F0F0F0",
    mark: "#A3A3A3",
    text: "#525252",
    ink: "#171717",
  },
} as const;
export const lightMoneyPaper = {
  collect: {
    ...moneyPaper.collect,
    paper: "#FAFFFB",
    line: "#E6FAED",
    edge: "#CDF3DA",
    square: "#B9F8CF",
  },
  pay: { ...moneyPaper.pay, paper: "#FFFAFA", line: "#FFECED", edge: "#FFDCDF", square: "#FFD0D5" },
  neutral: moneyPaper.neutral,
} as const;
/** Kaata Gold keeps its black card. The squares glow in gold and garnet. */
export const goldMoneyPaper = {
  collect: {
    paper: "#1E1D1B",
    line: "#2D2A24",
    edge: "#695431",
    square: "#5C4520",
    mark: "#FFDB89",
    text: "#FFDB89",
    ink: "#FFDB89",
  },
  pay: {
    paper: "#211C1B",
    line: "#33241F",
    edge: "#6B3A33",
    square: "#5A2B2A",
    mark: "#FF8580",
    text: "#FF8580",
    ink: "#FF8580",
  },
  neutral: {
    paper: "#1E1D1B",
    line: "#2C2B29",
    edge: "#695431",
    square: "#3D3B38",
    mark: "#8C8A85",
    text: "#FFFFFF",
    ink: "#FFFFFF",
  },
} as const;

// memberTints — the ONLY place in the app where color identifies a PERSON
// rather than a direction or a danger.
//
// Why this exists independently of brand chrome:
// in a shared kaata the owner cannot tell their own tallies from their staff's
// without opening the Activity screen, and nobody opens the Activity screen.
// A name in text would have to compete with the amount and the date for the
// same trailing slot; a tinted initial reads at a glance and costs 20px.
//
// Constraints these six satisfy, and any future edit must keep:
//   - NO hue near emerald (collect) or garnet (pay). A member tint that reads
//     as a direction color would be worse than no tint at all: on a ledger row
//     that already encodes give/receive in color, a green-ish chip is a lie.
//     That rules out roughly 140-175° and 340-20°.
//   - The same soft-tint-plus-strong-ink construction as collectBg/collectText,
//     so a chip sits at the app's existing weight rather than shouting.
//   - Distinguishable from EACH OTHER at 20px, where all you see is a hue.
// Assigned deterministically from the account id (see lib/attribution.ts), so
// every member's phone paints the same person the same color.
//
// Mobile-only, and unlike `colors` above it needs NO counterpart in
// apps/web/src/theme.ts or internal/shared/templates.go: a shared bill and the
// web ledger view are one shopkeeper's statement to one customer, so there is
// nobody to tell apart there.
export const memberTints = [
  { bg: "#E8EAF7", fg: "#39409B" }, // indigo
  { bg: "#F7F0DF", fg: "#8A6108" }, // amber
  { bg: "#F2E9F6", fg: "#6E3A8C" }, // violet
  { bg: "#E2EFF8", fg: "#1B5E8C" }, // sky
  { bg: "#F2EBE4", fg: "#7A5433" }, // clay
  { bg: "#EEF1E2", fg: "#5A6B22" }, // olive
] as const;

export type MemberTint = (typeof memberTints)[number];
