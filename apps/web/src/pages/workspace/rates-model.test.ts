import assert from "node:assert/strict";
import { test } from "node:test";
import {
  decimalText,
  exchangeRates,
  rateBetween,
  shifted,
  type ExchangeRates,
  type RateSettings,
} from "../../lib/web-rates";
import { quote, quotedRate, quotePair, quoteUnit } from "./exchange-quote";
import { readPriceMessage } from "./price-message";
import { originName, ratesCopy } from "./rates-copy";
import {
  boardTime,
  combinedTotal,
  converted,
  marketOffer,
  offerFor,
  ownPrice,
  ownPrices,
  ownToSave,
  priceText,
  rateCodes,
  rateRows,
  rateTime,
  saleBoard,
  saleRateDefaults,
  typedPrices,
  type Offer,
} from "./rates-model";

const thursday = new Date(2026, 11, 24, 11, 39).getTime();
const monday = new Date(2026, 11, 21, 7, 16).getTime();
const price = (buy: string, sell = buy, at = thursday, was?: string) => ({ buy, sell, at, was });

// What Khorasan Market in Herat and the world's rates said on that Thursday.
const market = {
  "USD/AFN": price("67.5", "67.55", thursday, "67.6"),
  "EUR/AFN": price("72.3", "72.5"),
  "PKR/AFN": price("0.236", "0.237"),
  "IRT/AFN": price("0.00023", "0.00024"),
  "USD/IRT": price("284500", "285000", monday),
};
const world = { AFN: "66.97", PKR: "276.54", IRR: "2011399", UZS: "12047.4", AED: "3.6725" };
function answer(settings: Partial<RateSettings> = {}, parts: Partial<ExchangeRates> = {}) {
  return exchangeRates({
    settings: {
      revision: 3,
      source: "khorasan-market",
      currency: "AFN",
      total: false,
      own: {},
      ...settings,
    },
    can_manage: true,
    market: { checked_at: thursday, failed: false, prices: market },
    world: { checked_at: thursday, failed: false, at: monday, per_dollar: world },
    ...parts,
  });
}
const rates = answer();
const shown = (offer: Offer | null) =>
  offer &&
  `${quoteUnit(offer)} = ${priceText(offer.buy)} / ${priceText(offer.sell)} ${offer.other}`;

test("a typed price keeps its size in every way people write numbers", () => {
  for (const [typed, number] of [
    ["67.55", "67.55"],
    ["۶۷٫۵۵", "67.55"],
    ["۶۷/۵۵", "67.55"],
    ["67,5", "67.5"],
    ["0,236", "0.236"],
    ["142,250", "142250"],
    ["۲۸۴٬۵۰۰", "284500"],
    ["1,234,567.5", "1234567.5"],
    [" 65. ", "65"],
    [".5", "0.5"],
    ["0", "0"],
  ])
    assert.equal(decimalText(typed), number, typed);
  for (const typed of ["", " ", "abc", "6..5", "-3", "1/2/3", "65 5", "1e3", "1,2,3"])
    assert.equal(decimalText(typed), null, typed);
  assert.equal(shifted("236", -3), "0.236");
  assert.equal(shifted("0.236", 3), "236");
  assert.equal(shifted("0.23", 4), "2300");
  assert.equal(shifted("7", -4), "0.0007");
  assert.equal(shifted("120", 0), "120");
});

test("rates are asked the way the boards in Kabul write them", () => {
  const asked = (a: string, b: string) => {
    const pair = quotePair(a, b);
    return `${quoteUnit(pair)} in ${pair.other}`;
  };
  for (const [a, b, question] of [
    ["USD", "AFN", "1 USD in AFN"],
    ["PKR", "AFN", "1,000 PKR in AFN"],
    ["IRT", "AFN", "1,000 IRT in AFN"],
    ["IRR", "AFN", "10,000 IRR in AFN"],
    ["RUB", "AFN", "1 RUB in AFN"],
    ["USD", "PKR", "1 USD in PKR"],
    ["EUR", "USD", "1 EUR in USD"],
    ["MXN", "HUF", "1 HUF in MXN"],
  ]) {
    assert.equal(asked(a, b), question);
    assert.equal(asked(b, a), question);
  }

  // Someone answers 236.5 for a thousand rupees, on either kind of bill.
  assert.equal(quotedRate("AFN", "PKR", "236.5"), "1/0.2365");
  assert.equal(quotedRate("PKR", "AFN", "236.5"), "0.2365");
  assert.equal(quote("AFN", "PKR", "1/0.2365").value, "236.5");
  assert.equal(quote("PKR", "AFN", "0.2365").value, "236.5");
  // A sale that began with the older question keeps it, and stays exact.
  assert.deepEqual(quote("AFN", "PKR", "4.24"), {
    unit: "AFN",
    count: 1,
    other: "PKR",
    value: "4.24",
  });
  assert.equal(quotedRate("AFN", "PKR", "4.25", "4.24"), "4.25");
  // Half a number is not a rate for a single rupee.
  assert.equal(quotedRate("PKR", "AFN", "2x"), "2x");
  assert.equal(quote("PKR", "AFN", "2x").value, "2x");
});

test("the market answers first, and the world only for what it doesn't quote", () => {
  assert.equal(shown(offerFor(rates, "USD", "AFN")), "1 USD = 67.50 / 67.55 AFN");
  assert.equal(shown(offerFor(rates, "AFN", "USD")), "1 USD = 67.50 / 67.55 AFN");
  assert.equal(shown(offerFor(rates, "PKR", "AFN")), "1,000 PKR = 236 / 237 AFN");
  // The board writes toman with two digits. The dollar in toman says it better.
  assert.equal(shown(offerFor(rates, "IRT", "AFN")), "1,000 IRT = 0.2368 / 0.2374 AFN");
  assert.equal(shown(offerFor(rates, "IRR", "AFN")), "10,000 IRR = 0.2368 / 0.2374 AFN");
  assert.equal(shown(offerFor(rates, "USD", "IRR")), "1 USD = 2,845,000 / 2,850,000 IRR");
  assert.equal(offerFor(rates, "IRT", "AFN")?.at, monday);
  // Two boards' prices in one: a rupee costs its afghanis in dollars.
  assert.equal(shown(offerFor(rates, "USD", "PKR")), "1 USD = 284.81 / 286.23 PKR");
  assert.equal(offerFor(rates, "USD", "PKR")?.origin, "market");
  // Som are only in the world's list, and still go through the market's dollar.
  const som = offerFor(rates, "UZS", "AFN");
  assert.equal(shown(som), "1,000 UZS = 5.6029 / 5.607 AFN");
  assert.equal(som?.origin, "world");
  assert.equal(offerFor(rates, "UZS", "TJS"), null);
  assert.equal(offerFor(rates, "AUM", "AFN"), null);
  assert.equal(offerFor(rates, "USD", "USD"), null);
  // A thousand toman are ten thousand rial, without anyone's price.
  assert.equal(rateBetween(rates, "IRT", "IRR")?.buy, 10);
});

test("a price set by hand wins, and never hides the market's", () => {
  const mine = answer({ own: { "USD/AFN": price("68", "68.2", monday) } });
  const offer = offerFor(mine, "USD", "AFN");
  assert.equal(shown(offer), "1 USD = 68 / 68.20 AFN");
  assert.deepEqual([offer?.origin, offer?.at], ["own", monday]);
  const [usd, eur] = rateRows(mine, ["AFN", "USD", "EUR"]).main;
  assert.equal(shown(usd.market), "1 USD = 67.50 / 67.55 AFN");
  assert.equal(eur.market, null);
  // It also counts on the way to another currency.
  assert.equal(shown(offerFor(mine, "EUR", "USD")), "1 EUR = 1.0601 / 1.0662 USD");
  assert.equal(offerFor(mine, "EUR", "USD")?.origin, "own");

  // Only own prices: nothing else is known, and nothing is made up.
  const alone = answer(
    { source: "own", own: { "PKR/AFN": price("0.24") } },
    { market: null, world: null },
  );
  assert.equal(shown(offerFor(alone, "PKR", "AFN")), "1,000 PKR = 240 / 240 AFN");
  assert.equal(offerFor(alone, "USD", "AFN"), null);
});

test("an amount comes to what the shown price says", () => {
  const usd = offerFor(rates, "USD", "AFN")!;
  assert.equal(converted(100_00, "USD", usd, "buy"), 6750_00);
  assert.equal(converted(6755_00, "AFN", usd, "sell"), 100_00);
  const pkr = offerFor(rates, "PKR", "AFN")!;
  assert.equal(converted(50_000_00, "PKR", pkr, "buy"), 11_800_00);
  assert.equal(converted(11_800_00, "AFN", pkr, "buy"), 50_000_00);
});

test("sale defaults use the midpoint in the quoted direction and keep entered rates", () => {
  const entered = { EUR: "1/73", PKR: "" };
  assert.equal(saleRateDefaults(null, "AFN", ["USD"], entered), entered);
  assert.equal(saleRateDefaults(answer({ source: "off" }), "AFN", ["USD"], entered), entered);
  const defaults = saleRateDefaults(rates, "AFN", ["AFN", "EUR", "PKR", "USD", "XXX"], entered);
  assert.deepEqual(defaults, { EUR: "1/73", PKR: "", USD: "1/67.525" });
  assert.deepEqual(entered, { EUR: "1/73", PKR: "" });

  const own = answer({ own: { "USD/AFN": price("64", "66") } });
  assert.deepEqual(saleRateDefaults(own, "USD", ["AFN"], {}), { AFN: "65" });
  const large = answer({ own: { "USD/AFN": price("1000000000.01", "1000000000.03") } });
  assert.deepEqual(saleRateDefaults(large, "USD", ["AFN"], {}), { AFN: "1000000000.02" });
  const rupeeQuote = saleRateDefaults(rates, "AFN", ["PKR"], {}).PKR;
  assert.equal(quote("AFN", "PKR", rupeeQuote).value, "236.5");
  assert.deepEqual(saleRateDefaults(rates, "IRR", ["IRT", "AUM"], {}), { IRT: "1/10" });
});

test("an open sale stays at the prices it started with", () => {
  const first = answer({ own: { "USD/AFN": price("64", "66") } });
  const newer = answer({ own: { "USD/AFN": price("65", "67") } });
  assert.equal(saleBoard(null, first, ["AFN"]), first);
  assert.equal(saleBoard(first, newer, ["AFN"]), first);
  // Nothing in it needs a rate any more, so the next one starts again.
  assert.equal(saleBoard(first, newer, []), null);
  assert.equal(saleBoard(null, newer, ["AFN"]), newer);
  // Switched off means off, for an open sale too.
  assert.equal(saleBoard(first, null, ["AFN"]), null);
  assert.equal(saleBoard(first, answer({ source: "off" }), ["AFN"]), null);
});

test("one total adds what has a rate and names the rest", () => {
  const totals = [
    { currency: "AFN", collect: 10_000_00n, pay: 2_000_00n },
    { currency: "USD", collect: 100_00n, pay: 0n },
    { currency: "PKR", collect: 0n, pay: 50_000_00n },
    { currency: "AUM", collect: 5_00n, pay: 0n },
    { currency: "TJS", collect: 1_00n, pay: 0n },
  ];
  assert.deepEqual(combinedTotal(totals, rates), {
    currency: "AFN",
    collect: 16_753_00n,
    pay: 13_825_00n,
    applied: [
      { currency: "USD", middle: 67.525, origin: "market", at: thursday },
      { currency: "PKR", middle: 0.2365, origin: "market", at: thursday },
    ],
    without: ["AUM", "TJS"],
  });
  // A single currency is already its own total.
  assert.equal(combinedTotal([totals[0], totals[3]], rates), null);
});

test("the list has this kaata's currencies first and says what moved", () => {
  const { main, more } = rateRows(rates, ["AFN", "USD", "IRT", "UZS", "XAU"]);
  assert.deepEqual(
    main.map(({ code, against }) => code + "/" + against),
    ["USD/AFN", "IRT/AFN", "UZS/AFN", "USD/IRT"],
  );
  assert.deepEqual(
    more.map(({ code, against }) => code + "/" + against),
    ["EUR/AFN", "PKR/AFN"],
  );
  assert.equal(main[0].change, -0.05);
  assert.equal(main[1].change, 0);
  // With rial accounts, the same prices are in rial.
  const rial = rateRows(rates, ["AFN", "USD", "IRR"]).main;
  assert.equal(shown(rial[2].offer), "1 USD = 2,845,000 / 2,850,000 IRR");
  // Prices in dollars turn the afghani's own row around.
  const dollars = rateRows(answer({ currency: "USD" }), ["USD", "AFN", "EUR"]);
  assert.deepEqual(
    dollars.main.map(({ offer }) => shown(offer)),
    ["1 USD = 67.50 / 67.55 AFN", "1 EUR = 1.0703 / 1.0741 USD"],
  );
});

test("a price says when it was written", () => {
  const now = new Date(2026, 11, 25, 9).getTime();
  const morning = new Date(2026, 11, 25, 8, 5).getTime();
  assert.equal(rateTime(morning, "en", now), "08:05");
  assert.equal(rateTime(thursday, "en", now), "yesterday 11:39");
  assert.equal(rateTime(thursday, "fa", now), "دیروز 11:39");
  // The year only where it isn't this one.
  assert.equal(rateTime(monday, "en", now), "21 Dec");
  assert.equal(rateTime(monday, "en", new Date(2027, 0, 3).getTime()), "21 Dec 2026");
  assert.equal(boardTime(rates), thursday);
  assert.equal(boardTime(answer({ source: "world" }, { market: null })), monday);
  assert.equal(boardTime(answer({ source: "own" }, { market: null, world: null })), 0);
});

test("a price says whose it is", () => {
  const c = ratesCopy.en;
  const mine = answer({ own: { "USD/AFN": price("68") } });
  const name = (a: string, b: string) => originName(c, offerFor(mine, a, b)!, mine.settings.source);
  assert.equal(name("USD", "AFN"), "My price");
  assert.equal(name("EUR", "USD"), "From my price");
  assert.equal(name("PKR", "AFN"), "Khorasan Market, Herat");
  assert.equal(name("UZS", "AFN"), "World rate");
  // Ten rial are a toman without anybody saying so.
  assert.equal(name("IRT", "IRR"), "");
});

test("the form for own prices asks like the board, and keeps what didn't change", () => {
  const own = { "USD/AFN": price("67.6", "67.8", monday), "PKR/AFN": price("0.24") };
  const mine = answer({ own });
  const rows = ownPrices(mine, ["AFN", "USD", "IRT", "XAU"]);
  assert.deepEqual(
    rows.map((row) => [quoteUnit(row), row.other, row.buy, row.sell].join(" ")),
    ["1 USD AFN 67.60 67.80", "1,000 IRT AFN  ", "1,000 PKR AFN 240 240"],
  );
  const form = (typed: Parameters<typeof ownPrices>[2]) =>
    ownToSave(mine, ownPrices(mine, ["AFN", "USD", "IRT"], typed), thursday);
  // Nothing typed: the same prices from the same days.
  assert.deepEqual(form({}), {
    "USD/AFN": { buy: "67.6", sell: "67.8", at: monday },
    "PKR/AFN": { buy: "0.24", sell: "0.24", at: thursday },
  });
  // One price is enough for both, and only that row gets today's date.
  assert.deepEqual(form({ "IRT/AFN": { buy: "", sell: "۰٫۲۴" } }), {
    "USD/AFN": { buy: "67.6", sell: "67.8", at: monday },
    "IRT/AFN": { buy: "0.00024", sell: "0.00024", at: thursday },
    "PKR/AFN": { buy: "0.24", sell: "0.24", at: thursday },
  });
  // An empty row is a price less.
  assert.deepEqual(Object.keys(form({ "USD/AFN": { buy: " ", sell: "" } })!), ["PKR/AFN"]);
  for (const bad of [
    { buy: "68", sell: "67" },
    { buy: "0", sell: "" },
    { buy: "abc", sell: "68" },
  ])
    assert.equal(form({ "USD/AFN": bad }), null, bad.buy);
  assert.equal(ownPrice({ ...rows[1], buy: "", sell: "" }), undefined);
});

test("a pasted message fills the same form, in rial for a kaata with rial", () => {
  const pasted = (currencies: string[]) => {
    const { prices } = readPriceMessage(
      "USD 67.6 67.8\nدالر به تومان 142250 142500",
      "AFN",
      () => null,
    );
    const typed = typedPrices(prices, currencies);
    return ownPrices(answer(), currencies, typed)
      .filter(({ buy }) => buy)
      .map((row) => [quoteUnit(row), row.other, row.buy, row.sell].join(" "));
  };
  assert.deepEqual(pasted(["AFN", "USD", "IRT"]), [
    "1 USD AFN 67.60 67.80",
    "1 USD IRT 142250 142500",
  ]);
  assert.deepEqual(pasted(["AFN", "USD", "IRR"]), [
    "1 USD AFN 67.60 67.80",
    "1 USD IRR 1422500 1425000",
  ]);
  const typed = { "USD/IRT": { buy: "1422500", sell: "1425000" } };
  assert.deepEqual(
    ownToSave(answer(), ownPrices(answer(), ["AFN", "USD", "IRR"], typed), thursday),
    { "USD/IRT": { buy: "142250", sell: "142500", at: thursday } },
  );
});

test("whatever has a price can be converted, and the market's stays visible", () => {
  assert.deepEqual(rateCodes(rates, ["AFN", "USD", "UZS", "TJS"]), [
    "USD",
    "AFN",
    "UZS",
    "EUR",
    "PKR",
    "IRT",
  ]);
  const alone = answer({ source: "own" }, { market: null, world: null });
  assert.deepEqual(rateCodes(alone, ["AFN", "USD"]), ["AFN"]);
  const mine = answer({ own: { "USD/AFN": price("70") } });
  assert.equal(shown(marketOffer(mine, "USD", "AFN")), "1 USD = 67.50 / 67.55 AFN");
});

test("an answer that this version can't read shows no rates instead of wrong ones", () => {
  const strange = answer({
    source: "somewhere-new" as RateSettings["source"],
    own: { "USD/AFN": price("0"), "EUR/AFN": price("70", "60"), "PKR/AFN": price("0.24") },
  });
  assert.equal(strange.settings.source, "off");
  assert.deepEqual(Object.keys(strange.settings.own), ["PKR/AFN"]);
  assert.throws(() => exchangeRates({ settings: null }));
  assert.throws(() => exchangeRates("no"));
});
