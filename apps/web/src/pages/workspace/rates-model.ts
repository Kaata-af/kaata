import type { Lang } from "../../lib/i18n";
import { formatBillDate } from "../../lib/customer-dates";
import { isMetal, parseExchangeRate } from "../../lib/mobile-domain";
import {
  decimalText,
  isPrice,
  marketRate,
  middleRate,
  pairOf,
  rateBetween,
  shifted,
  type ExchangeRates,
  type Rate,
  type RatePrice,
  type RatePrices,
} from "../../lib/web-rates";
import { placesOf, quotePair, turned, type QuotePair } from "./exchange-quote";
import { localDateValue, localTimeValue, type CurrencyTotal } from "./model";
import type { ReadPrice } from "./price-message";

// What 1 USD, or 1,000 PKR, cost at a board: it buys them at the first price
// and sells them at the second.
export type Offer = QuotePair & Rate;
export const offerSides = ["buy", "sell"] as const;
export type OfferSide = (typeof offerSides)[number];

// A price worked out from others gets as many digits as a board would write.
// Whoever uses it gets exactly the number that they saw.
function rounded(price: number, exact?: boolean) {
  if (exact) return Number(price.toPrecision(12));
  const places =
    price >= 1000 ? 0 : price >= 10 ? 2 : Math.max(4, 2 - Math.floor(Math.log10(price)));
  return Number(price.toFixed(places));
}

function offerOf(rate: Rate | null, pair: QuotePair): Offer | null {
  return (
    rate && {
      ...pair,
      ...rate,
      buy: rounded(rate.buy * pair.count, rate.exact),
      sell: rounded(rate.sell * pair.count, rate.exact),
    }
  );
}

export function offerFor(rates: ExchangeRates, a: string, b: string): Offer | null {
  if (a === b || isMetal(a) || isMetal(b)) return null;
  const pair = quotePair(a, b);
  return offerOf(rateBetween(rates, pair.unit, pair.other), pair);
}

export function marketOffer(rates: ExchangeRates, a: string, b: string): Offer | null {
  const pair = quotePair(a, b);
  return offerOf(marketRate(rates, pair.unit, pair.other), pair);
}

const saleRateNumber = new Intl.NumberFormat("en-US", {
  useGrouping: false,
  maximumFractionDigits: 12,
});

// Take the midpoint in the direction displayed by the rate field, then store
// it per unit of the sale currency. An explicitly cleared quote stays blank.
export function saleRateDefaults(
  board: ExchangeRates | null,
  currency: string,
  codes: readonly string[],
  entered: Readonly<Record<string, string>>,
): Readonly<Record<string, string>> {
  if (!board || board.settings.source === "off" || isMetal(currency)) return entered;
  const defaults: [string, string][] = [];
  for (const code of codes) {
    if (code === currency || Object.hasOwn(entered, code) || isMetal(code)) continue;
    const { unit, other } = quotePair(currency, code);
    const sides = rateBetween(board, unit, other);
    if (!sides) continue;
    const price = saleRateNumber.format(Number(middleRate(sides).toPrecision(15)));
    const quote = unit === currency ? price : turned(price);
    if (parseExchangeRate(quote)) defaults.push([code, quote]);
  }
  return defaults.length ? { ...entered, ...Object.fromEntries(defaults) } : entered;
}

// In a column every price has its decimals, so that the points line up.
export function priceText(price: number, column = false) {
  return price.toLocaleString("en-US", {
    minimumFractionDigits: price < 1000 && (column || !Number.isInteger(price)) ? 2 : 0,
    maximumFractionDigits: 12,
  });
}

// What an amount in either currency comes to in the other one, in hundredths.
export function converted(minor: number, from: string, offer: Offer, side: OfferSide) {
  const price = offer[side] / offer.count;
  return Math.round(from === offer.unit ? minor * price : minor / price);
}

export type CombinedTotal = CurrencyTotal & {
  // The rate actually applied to each currency, with its own source and date.
  applied: (Pick<Rate, "origin" | "at"> & { currency: string; middle: number })[];
  // Currencies without a rate. Their amounts are not in the total.
  without: string[];
};

// Everything in one currency, at the middle between buying and selling. It is
// a rounded overview. No account changes.
export function combinedTotal(
  totals: readonly CurrencyTotal[],
  rates: ExchangeRates,
): CombinedTotal | null {
  const { currency } = rates.settings;
  const applied: CombinedTotal["applied"] = [];
  const without: string[] = [];
  let collect = 0;
  let pay = 0;
  for (const total of totals) {
    const rate = isMetal(total.currency) ? null : rateBetween(rates, total.currency, currency);
    if (total.currency !== currency && !rate) {
      without.push(total.currency);
      continue;
    }
    const middle = rate ? middleRate(rate) : 1;
    if (rate) applied.push({ currency: total.currency, middle, origin: rate.origin, at: rate.at });
    collect += Number(total.collect) * middle;
    pay += Number(total.pay) * middle;
  }
  if (!applied.length) return null;
  const whole = collect + pay >= 100_000 ? 100 : 1;
  const figure = (value: number) => BigInt(Math.round(value / whole)) * BigInt(whole);
  return {
    currency,
    collect: figure(collect),
    pay: figure(pay),
    applied,
    without,
  };
}

export type RateRow = {
  code: string;
  against: string;
  offer: Offer | null;
  // The market's price beside one set by hand.
  market: Offer | null;
  // How far the selling price moved the last time it changed.
  change: number;
};

function rowOf(rates: ExchangeRates, code: string, against: string): RateRow {
  const offer = offerFor(rates, code, against);
  const own = offer?.origin === "own" && offer.exact;
  let change = 0;
  if (offer?.origin === "market" && offer.exact) {
    const { pair, places } = pairOf(offer.unit, offer.other);
    const was = rates.market?.prices[pair]?.was;
    if (was)
      change = Number((offer.sell - Number(was) * offer.count * 10 ** -places).toPrecision(6));
  }
  return { code, against, offer, market: own ? marketOffer(rates, code, against) : null, change };
}

// A kaata with rial accounts reads the toman prices in rial.
function readable(pair: string, currencies: readonly string[]) {
  const rial = currencies.includes("IRR") && !currencies.includes("IRT");
  return pair.split("/").map((code) => (rial && code === "IRT" ? "IRR" : code));
}

// The world's rates have no board. These are the ones people here ask about.
const COMMON = "USD EUR GBP PKR IRT INR AED SAR TRY CNY".split(" ");

// The currencies this kaata uses come first. The board has more of them.
export function rateRows(rates: ExchangeRates, currencies: readonly string[]) {
  const { currency } = rates.settings;
  const used = currencies.filter((code) => code !== currency && !isMetal(code));
  const main = used.map((code) => rowOf(rates, code, currency));
  const more: RateRow[] = [];
  const listed = new Set(used.map((code) => pairOf(code, currency).pair));
  const board = rates.market
    ? Object.keys(rates.market.prices)
    : rates.world
      ? COMMON.map((code) => pairOf(code, currency).pair)
      : [];
  for (const pair of [...board, ...Object.keys(rates.settings.own)]) {
    const [a, b] = readable(pair, currencies);
    const back = pairOf(b, a).pair;
    if (a === b || listed.has(pair) || listed.has(back)) continue;
    listed.add(pair);
    const row = a === currency ? rowOf(rates, b, a) : rowOf(rates, a, b);
    // In Herat the dollar in toman matters as much as the dollar in afghanis.
    const dollar = b !== "AFN" && [a, b].every((code) => currencies.includes(code));
    if (dollar || rates.settings.own[pair]) main.push(row);
    else if (row.offer) more.push(row);
  }
  return { main, more };
}

// When the chosen source last wrote a price. A market that is closed today
// still shows yesterday's.
export const boardTime = ({ market, world }: ExchangeRates) =>
  market ? Math.max(0, ...Object.values(market.prices).map(({ at }) => at)) : (world?.at ?? 0);

// Everything that can be converted without looking for it first.
export function rateCodes(rates: ExchangeRates, currencies: readonly string[]): string[] {
  const { main, more } = rateRows(rates, currencies);
  const codes = [...main, ...more].flatMap(({ offer }) => (offer ? [offer.unit, offer.other] : []));
  return [...new Set([...codes, rates.settings.currency])];
}

// One line of the form for a kaata's own prices, as people would write it.
type OwnPrice = QuotePair & { pair: string; buy: string; sell: string };
export type TypedPrices = Partial<Record<string, Pick<OwnPrice, "buy" | "sell">>>;

// In a field a price has its hundredths too, like on the board above it.
const written = (text: string) => (/\.\d$/.test(text) ? text + "0" : text);

// Prices are kept for one unit, and an Iranian one in toman.
function kept({ unit, count, other }: QuotePair) {
  const { pair, places } = pairOf(unit, other);
  return { pair, places: places - placesOf(count) };
}

export function ownPrices(
  rates: ExchangeRates,
  currencies: readonly string[],
  // What has been changed in the form, by pair.
  typed: TypedPrices = {},
): OwnPrice[] {
  const { currency, own } = rates.settings;
  const rows = new Map<string, OwnPrice>();
  function add(a: string, b: string) {
    const row = quotePair(a, b);
    const { pair, places } = kept(row);
    const text = (side: OfferSide) => (own[pair] ? written(shifted(own[pair][side], -places)) : "");
    if (!rows.has(pair))
      rows.set(pair, { ...row, pair, buy: text("buy"), sell: text("sell"), ...typed[pair] });
  }
  for (const code of currencies) if (code !== currency && !isMetal(code)) add(code, currency);
  for (const pair of Object.keys({ ...own, ...typed })) {
    const [a, b] = readable(pair, currencies);
    add(a, b);
  }
  return [...rows.values()];
}

// The prices of a message, as if someone had typed them into that form.
export function typedPrices(
  read: readonly ReadPrice[],
  currencies: readonly string[],
): TypedPrices {
  return Object.fromEntries(
    read.map(({ buy, sell, ...from }) => {
      const { pair, places } = kept(from);
      const [a, b] = readable(pair, currencies);
      const by = places - kept(quotePair(a, b)).places;
      return [pair, { buy: written(shifted(buy, by)), sell: written(shifted(sell, by)) }];
    }),
  );
}

// One price is enough for both. Undefined while there is none, and null when
// it makes no sense.
export function ownPrice(row: OwnPrice): { buy: string; sell: string } | null | undefined {
  const texts = [row.buy, row.sell].map((text) => text.trim());
  if (!texts.some(Boolean)) return undefined;
  const { places } = kept(row);
  const [buy, sell] = [texts[0] || texts[1], texts[1] || texts[0]].map((text) => {
    const price = decimalText(text);
    return price && shifted(price, places);
  });
  return isPrice(buy) && isPrice(sell) && Number(sell) >= Number(buy) ? { buy, sell } : null;
}

// What the form keeps. A price that stays the same also keeps its date.
export function ownToSave(
  rates: ExchangeRates,
  rows: readonly OwnPrice[],
  now = Date.now(),
): RatePrices | null {
  const prices: Record<string, RatePrice> = {};
  for (const row of rows) {
    const price = ownPrice(row);
    if (price === null) return null;
    if (!price) continue;
    const saved = rates.settings.own[row.pair];
    prices[row.pair] =
      saved?.buy === price.buy && saved.sell === price.sell ? saved : { ...price, at: now };
  }
  return prices;
}

const words = {
  en: { yesterday: "yesterday" },
  fa: { yesterday: "دیروز" },
  ps: { yesterday: "پرون" },
};

export function rateTime(at: number, lang: Lang, now = Date.now()): string {
  const day = localDateValue(at);
  if (day === localDateValue(now)) return localTimeValue(at);
  const before = new Date(now);
  before.setDate(before.getDate() - 1);
  if (day === localDateValue(before.getTime()))
    return `${words[lang].yesterday} ${localTimeValue(at)}`;
  const date = formatBillDate(at, lang, "gregorian");
  return day.slice(0, 4) === localDateValue(now).slice(0, 4) ? date.replace(/ \S+$/, "") : date;
}
