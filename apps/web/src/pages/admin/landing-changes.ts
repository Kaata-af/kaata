/** A change that a visitor of a public page could notice. Whoever makes one
 * adds a line here, with the time it went live (docs/web-landing-pages.md). */
export type LandingChange = {
  /** In Kabul. */
  at: `${number}-${number}-${number} ${number}:${number}`;
  /** Without a language. Empty when every public page changed. */
  pages: readonly string[];
  what: string;
};

const SHOP_PAGES = ["/", "/personal", "/inventory", "/hawala"];

// The oldest first. The chart numbers them in this order.
export const LANDING_CHANGES: readonly LandingChange[] = [
  { at: "2026-12-26 02:39", pages: [], what: "Pages open in Dari or Pashto, no longer in English" },
  {
    at: "2026-12-26 03:48",
    pages: SHOP_PAGES,
    what: "New pages, each with one promise, an example that plays and one main button",
  },
  { at: "2026-12-26 05:19", pages: SHOP_PAGES, what: "A WhatsApp button follows the reader" },
  {
    at: "2026-12-27 07:21",
    pages: ["/"],
    what: "The price list says that gold and silver accounts are free",
  },
  { at: "2026-12-28 05:44", pages: ["/hawala"], what: "The example slip says From and To" },
  {
    at: "2026-12-28 23:21",
    pages: ["/hawala"],
    what: "The main button takes iPhones to the App Store, no longer to Kaata web",
  },
  {
    at: "2026-12-29 14:25",
    pages: [],
    what: "Visitors can compare Free and Gold and find all official Kaata links",
  },
  {
    at: "2027-01-01 10:03",
    pages: ["/", "/download"],
    what: "The picture of a shared link asks what went out and came in, and says Free forever",
  },
];

export const changeTime = (change: LandingChange) =>
  Date.parse(change.at.replace(" ", "T") + ":00+04:30");

export const changesPage = (change: LandingChange, page: string) =>
  !page || !change.pages.length || change.pages.includes(page);
