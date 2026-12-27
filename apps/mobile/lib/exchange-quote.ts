import { parseExchangeRate } from "./exchange-rate";
import { decimalText, shifted } from "./exchange-rates";

// People quote a rate by the dearer money: 1 USD is 278 PKR, never 1 PKR is
// 0.0036 USD. Dearest first. The order of close neighbours makes no difference.
const DEAREST =
  "KWD BHD OMR JOD GBP CHF EUR USD SGD CAD AUD NZD AZN GEL ILS TMT PLN QAR AED SAR MYR BRL DKK CNY HKD SEK TJS NOK ZAR THB TRY UAH EGP PHP AFN RUB KGS INR BDT JPY NPR PKR LKR KZT IQD KRW UZS IDR VND LBP IRT IRR".split(
    " ",
  );
const place = (code: string) => (DEAREST.includes(code) ? DEAREST.indexOf(code) : DEAREST.length);

// Afghan boards always price in afghanis, and count money cheaper than the
// afghani by the thousand: 1,000 PKR are 236 AFN. A thousand toman are 10,000
// rial.
const THOUSANDS = new Set(
  "BTN INR CVE RSD XPF SYP VUV BDT ISK KES HTG DZD NPR JMD LRD ETB JPY DJF GYD YER PKR LKR HUF AMD CRC KZT KMF SDG SOS XAF XOF AOA VES CLP KRW NGN RWF IQD ARS MWK MMK CDF TZS BIF COP MNT KHR UGX MGA SSP PYG GNF UZS IDR LAK VND LBP IRT".split(
    " ",
  ),
);

export type QuotePair = { unit: string; count: number; other: string };

// Which way round people say a rate: how much `other` buys `count` `unit`.
export function quotePair(a: string, b: string): QuotePair {
  // Two that are not in the list still need one order for everybody.
  const later = place(a) - place(b) || (a > b ? 1 : -1);
  const swap = a === "AFN" || (b !== "AFN" && later > 0);
  const [unit, other] = swap ? [b, a] : [a, b];
  const count = other !== "AFN" ? 1 : unit === "IRR" ? 10_000 : THOUSANDS.has(unit) ? 1000 : 1;
  return { unit, count, other };
}
export const quoteUnit = ({ unit, count }: QuotePair) => `${count.toLocaleString("en-US")} ${unit}`;
export const placesOf = (count: number) => String(count).length - 1;

// The same rate seen from the other currency, still exact.
export const turned = (rate: string) =>
  rate.startsWith("1/") ? rate.slice(2) : rate && "1/" + rate;

// What isn't a number yet stays as it was typed, and never counts as a rate.
const scaled = (text: string, places: number) => {
  const number = decimalText(text);
  return number === null ? text.replaceAll("/", "?") : shifted(number, places);
};

// Bills and entries keep a rate per one unit of their own currency. This is
// how to ask for it. A sale begun long ago can hold it the other way round,
// where it stays exact.
export function quote(currency: string, code: string, rate = ""): QuotePair & { value: string } {
  const pair = quotePair(currency, code);
  const value = pair.unit === currency ? rate : turned(rate);
  if (value.startsWith("1/"))
    return { unit: pair.other, count: 1, other: pair.unit, value: turned(value) };
  return { ...pair, value: scaled(value, placesOf(pair.count)) };
}

// Something is typed, and it is not a rate. A blank one only waits.
export const badRate = (rate = "") => !!rate.replace(/^1\//, "").trim() && !parseExchangeRate(rate);

// The way back, from the number typed for that question to the rate to keep.
export function quotedRate(currency: string, code: string, typed: string, rate?: string) {
  const { unit, count } = quote(currency, code, rate);
  const value = scaled(typed, -placesOf(count));
  return unit === currency ? value : turned(value);
}
