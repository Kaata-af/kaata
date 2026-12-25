import { parseExchangeRate } from "../../lib/mobile-domain";

// People quote a rate by the dearer money: 1 USD is 65 AFN, never 1 AFN is
// 0.0154 USD. Dearest first. The order of close neighbours makes no difference.
const DEAREST =
  "KWD BHD OMR JOD GBP CHF EUR USD SGD CAD AUD NZD AZN GEL ILS TMT PLN QAR AED SAR MYR BRL DKK CNY HKD SEK TJS NOK ZAR THB TRY UAH EGP PHP AFN RUB KGS INR BDT JPY NPR PKR LKR KZT IQD KRW UZS IDR VND LBP IRT IRR".split(
    " ",
  );
const place = (code: string) => (DEAREST.includes(code) ? DEAREST.indexOf(code) : DEAREST.length);

// The same rate seen from the other currency, still exact.
export const turned = (rate: string) =>
  rate.startsWith("1/") ? rate.slice(2) : rate && "1/" + rate;

// Bills and entries keep a rate per one unit of their own currency. This is
// how to ask for it: how much `other` buys one `unit`.
export function quote(currency: string, code: string, rate = "") {
  return place(code) < place(currency)
    ? { unit: code, other: currency, value: turned(rate) }
    : { unit: currency, other: code, value: rate };
}

// Something is typed, and it is not a rate. A blank one only waits.
export const badRate = (rate = "") => !!rate.replace(/^1\//, "").trim() && !parseExchangeRate(rate);

// The way back, from the number someone typed to the rate to keep.
export function quotedRate(currency: string, code: string, value: string) {
  return quote(currency, code).unit === currency ? value : turned(value);
}
