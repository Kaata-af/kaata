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

  // The brief grey cue on a tally a notification opened (TallyHighlight).
  tallyHighlight: "#D4D4D4",

  // Reserved for destructive actions only
  danger: "#DC2626",
} as const;

// Direction on the solid black Home card. Neutral and pending totals have no tint.
export const goldBalance = {
  collect: { fg: colors.goldLight, bg: colors.goldBg },
  pay: { fg: "#FF8580", bg: "#482526" },
  neutral: { fg: colors.textInverted, bg: "#353535" },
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
