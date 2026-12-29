import assert from "node:assert/strict";
import { test } from "node:test";
import { stockKey, type Product } from "../../lib/mobile-domain";
import { addAmount, emptySale, writePrice } from "../../lib/mobile-sale";
import { say } from "../../lib/mobile-stock";
import type { WebPerson } from "../../lib/web-ledger";
import { exchangeRates } from "../../lib/web-rates";
import type { Transaction } from "../../lib/web-transactions";
import { quotedRate } from "./exchange-quote";
import { ratesCopy } from "./rates-copy";
import {
  addPOSProduct,
  addUnlistedLine,
  newPOSDraft,
  pricedPOSDraft,
  readPendingPOSCheckout,
} from "./inventory-pos-model";
import {
  addToSale,
  changeSaleCurrency,
  currentSale,
  hasProduct,
  joinSale,
  nameLine,
  openSale,
  prepareSale,
  readSale,
  saleParts,
  searchGoods,
  sellAmount,
  sellTyped,
  tapRate,
  typePrice,
  typeQuantity,
  typeRate,
  typesOverCost,
  writeSplitPrice,
  wrongCost,
  type Paid,
  type WebSale,
} from "./stock-sale";

const id = () => crypto.randomUUID();
const product = (name: string, more: Partial<Product> = {}): Product => ({
  id: id(),
  mutation_id: id(),
  revision: 1,
  kind: "product",
  name,
  currency: "AFN",
  price_minor: 65_000,
  cost_minor: 50_000,
  sku: "",
  category: "",
  unit: "bag",
  opening_milli: 10_000,
  on_hand_milli: 10_000,
  low_milli: 0,
  archived: false,
  status: "saved",
  ...more,
});
const piece = { id: id(), name: "piece", factor: 1, price_minor: 1_100 };
const tray = { id: id(), name: "tray", factor: 30 };
const carton = { id: id(), name: "carton", factor: 180 };
const eggs = product("Eggs", {
  unit: "carton",
  price_minor: 180_000,
  sizes: [piece, tray, carton],
});
const flour = product("Flour");
const charger = product("Charger", { currency: "USD", price_minor: 1_200, unit: "piece" });
const products = [eggs, flour, charger];
const currencies = ["AFN", "USD"];
const zahra: WebPerson = {
  user_id: id(),
  relationship_id: id(),
  name: "Zahra",
  phone_e164: null,
  archived_at: null,
  default_entry_currency: "AFN",
  read_only: false,
  read_only_reason: null,
};
const day = "2026-12-28";
const book = { products, currencies, people: [zahra], lang: "en" as const };

function add(sale: WebSale, item: Product, size?: string, quantity = "1", last?: WebSale) {
  const next = addToSale(sale, item, size, quantity, currencies, last);
  assert.ok("sale" in next, "problem" in next ? next.problem : "");
  return next.sale;
}
const bill = (...items: [Product, string?, string?][]) =>
  items.reduce((sale, [item, size, quantity]) => add(sale, item, size, quantity), emptySale());
function save(sale: WebSale, how: Paid = "cash", more = {}, given = book) {
  const ready = prepareSale(sale, day, { how, ...more }, given);
  assert.ok("changes" in ready, "problem" in ready ? ready.problem.text : "");
  return ready.changes;
}
function stopped(
  sale: WebSale,
  how: Paid = "cash",
  given: Parameters<typeof prepareSale>[3] = book,
) {
  const ready = prepareSale(sale, day, { how }, given);
  assert.ok("problem" in ready, "it was saved");
  return ready.problem;
}

test("a product goes on the bill in the size and quantity that were chosen", () => {
  const sale = add(bill([eggs, carton.id, "2"], [eggs, piece.id, "5"]), eggs, carton.id);
  assert.equal(sale.currency, "AFN");
  assert.deepEqual(
    sale.items.map(({ size, quantity, price }) => [size, quantity, price]),
    [
      ["carton", "3", "1800"],
      ["piece", "5", "11"],
    ],
  );
  // Half a bag is fine, half an egg isn't.
  assert.equal(bill([flour, undefined, "2.5"]).items[0].quantity, "2.5");
  assert.equal(
    add(bill([flour, undefined, "0.1"]), flour, undefined, "0.2").items[0].quantity,
    "0.3",
  );
  const said = (quantity: string, sale = emptySale() as WebSale, size?: string) =>
    addToSale(sale, size ? eggs : flour, size, quantity, currencies);
  assert.deepEqual(said("1.5", emptySale(), tray.id), { problem: "wholeOnly" });
  for (const wrong of ["", "0", "abc", "1.2345"])
    assert.deepEqual(said(wrong), { problem: "invalidQuantity" }, wrong);
  assert.deepEqual(said("1", bill([flour, undefined, "999999.999"])), { problem: "tooMany" });
});

test("a thousand written with a comma is asked about, never sold as one and a quarter", () => {
  const said = (quantity: string, sale = emptySale() as WebSale) =>
    addToSale(sale, flour, undefined, quantity, currencies);
  for (const wrong of ["1,250", "۱,۲۵۰"])
    assert.deepEqual(said(wrong), { problem: "invalidQuantity" }, wrong);
  assert.equal(bill([flour, undefined, "1,5"]).items[0].quantity, "1.5");
  const sale = bill([flour]);
  const typed = typeQuantity(sale, sale.items[0].key, "1,250");
  assert.match(stopped(typed).text, /without a comma: .*1250/);
  // What comes on top doesn't replace it either.
  assert.deepEqual(said("1", typed), { problem: "invalidQuantity" });
});

test("a rate that was written for the last bill counts for the next one too", () => {
  const last = typeRate(bill([flour], [charger]), "USD", quotedRate("AFN", "USD", "70"));
  assert.equal(add(add(emptySale(), flour, undefined, "1", last), charger).items[1].price, "840");
  // Without one the price stays open. Nothing is converted by itself.
  assert.equal(bill([flour], [charger]).items[1].price, "");
});

test("the buttons below the bill say how it was paid", () => {
  const sale = bill([eggs, tray.id, "2"], [flour]);
  const [cash] = save(sale);
  assert.equal(cash.amount_minor, 125_000);
  assert.equal(cash.payment_method, "cash");
  assert.equal(cash.date, day);
  assert.equal(cash.bill?.paid_minor, 125_000);
  assert.deepEqual(
    cash.stock?.map(({ size, size_factor, qty_milli }) => [size, size_factor, qty_milli]),
    [
      ["tray", 30, 2_000],
      [undefined, undefined, 1_000],
    ],
  );
  assert.equal(save(sale, "online")[0].payment_method, "bank");

  const [owed] = save({ ...sale, customerId: zahra.user_id, customer: "Zahra" }, "account", {
    paid: "250",
    by: "bank",
  });
  assert.equal(owed.bill?.paid_minor, 25_000);
  assert.equal(owed.bill?.relationship_id, zahra.relationship_id);
  assert.ok(owed.bill?.entry_id);
  assert.equal(owed.payment_method, "bank");
  // Somebody has to owe it.
  assert.equal(stopped(sale, "account").place, "customer");
});

test("an amount can be sold without a product, and leaves the stock alone", () => {
  const { sale, key } = addAmount(emptySale(), "Amount", "AFN");
  assert.deepEqual(stopped(sale).line, key);
  const named = nameLine(writePrice(sale, key!, "250"), key!, "Repair", "en");
  const [change] = save(named);
  assert.equal(change.amount_minor, 25_000);
  assert.equal(change.bill?.items[0].name, "Repair");
  assert.equal(change.stock?.length ?? 0, 0);
  // Without a name it is "Amount" again, in the words of the reader.
  assert.notEqual(nameLine(named, key!, "", "fa").items[0].name, "Repair");
  // It is kept for a second try too, although it takes nothing from the stock.
  const kept = { getItem: () => JSON.stringify(change) };
  assert.equal(readPendingPOSCheckout(kept, "sale")?.[0].id, change.id);
});

test("what is missing is said, together with the line where it belongs", () => {
  const sale = bill([eggs, carton.id], [flour]);
  const [first, second] = sale.items;
  const price = stopped(writePrice(sale, second.key, ""));
  assert.match(price.text, /^Write the price of .?Flour/);
  assert.equal(price.line, second.key);
  assert.equal(stopped(typeQuantity(sale, first.key, "")).line, first.key);
  assert.equal(stopped(typeQuantity(sale, first.key, "1.5")).line, first.key);
  assert.equal(stopped({ ...sale, discount: "99999" }).place, "discount");

  // Taken off the list on another device.
  const without = { ...book, products: [eggs, { ...flour, archived: true }] };
  const gone = stopped(sale, "cash", without);
  assert.equal(gone.line, second.key);
  assert.match(gone.text, /Flour/);
});

test("a number that somebody wrote is kept, and may not be there twice", () => {
  const [before] = save({ ...bill([flour]), number: "12", numbered: true });
  assert.equal(before.bill?.number, "12");
  const records = new Map([[before.id, { ...before, status: "saved" } as unknown as Transaction]]);
  const given = { ...book, records };
  assert.equal(
    stopped({ ...bill([flour]), number: "12", numbered: true }, "cash", given).place,
    "more",
  );
  // Persian digits are the same number.
  assert.ok(stopped({ ...bill([flour]), number: "۱۲", numbered: true }, "cash", given));
  assert.equal(save(bill([flour]), "cash", {}, given)[0].bill?.number, "13");
});

test("another day stays on the bill, and an untouched one is always today", () => {
  assert.equal(save({ ...bill([flour]), date: "2026-12-01", dated: true })[0].date, "2026-12-01");
  assert.equal(save({ ...bill([flour]), date: "2026-12-01" })[0].date, day);
});

test("every product can be paid in its own currency, on one bill", () => {
  const sale: WebSale = { ...bill([flour], [charger, undefined, "2"]), splitPayment: true };
  assert.deepEqual(
    saleParts(sale, currencies).map((part) => part.currency),
    ["AFN", "USD"],
  );
  const changes = save(sale);
  assert.deepEqual(
    changes.map(({ currency, amount_minor }) => [currency, amount_minor]),
    [
      ["AFN", 65_000],
      ["USD", 2_400],
    ],
  );
  assert.equal(changes[0].bill?.number, changes[1].bill?.number);
  const kept = { getItem: () => JSON.stringify(changes) };
  assert.equal(readPendingPOSCheckout(kept, "sale")?.length, 2);
  // A debt has one currency.
  assert.match(stopped(sale, "account").text, /one currency/);
});

const unwritten = { ...book, products: [flour, charger] };
/** Flour for 80 AFN and a charger for 10 USD, both written by hand. */
function splitBill() {
  let sale: WebSale = { ...bill([flour], [charger]), splitPayment: true };
  sale = writeSplitPrice(sale, sale.items[0], "80", "AFN");
  return writeSplitPrice(sale, sale.items[1], "10", "USD");
}
const now = (sale: WebSale, goods = products, ratesOn = false) =>
  currentSale(sale, goods, currencies, ratesOn).sale;
const without = (sale: WebSale, line: number) =>
  now({ ...sale, items: sale.items.filter((_, index) => index !== line) });
const paid = (sale: WebSale, given = book) =>
  save(sale, "cash", {}, given).map(({ currency, amount_minor }) => [currency, amount_minor]);

test("the last currency of a split bill keeps its currency and its written price", () => {
  assert.deepEqual(paid(splitBill()), [
    ["AFN", 8_000],
    ["USD", 1_000],
  ]);
  for (const [gone, currency, amount] of [
    [0, "USD", 1_000],
    [1, "AFN", 8_000],
  ] as const) {
    const left = without(splitBill(), gone);
    assert.equal(left.splitPayment, undefined);
    assert.equal(left.splitPrices, undefined);
    assert.deepEqual(paid(left), [[currency, amount]]);
    // A second look at it changes nothing any more.
    assert.equal(now(left), left);
  }
});

test("an amount never puts a split bill into one currency without a word", () => {
  const split = splitBill();
  for (const lang of ["en", "fa", "ps"] as const)
    assert.ok("problem" in sellAmount(split, currencies, lang));
  assert.ok("sale" in sellAmount(without(split, 1), currencies, "en"));
  // Once it is one bill again, 10 USD aren't 10 AFN. They come back when it is split again.
  const joined = joinSale(split);
  assert.deepEqual(
    joined.items.map(({ price }) => price),
    ["80", ""],
  );
  assert.match(stopped(joined).text, /price of .?Charger/);
  assert.deepEqual(paid({ ...joined, splitPayment: true }), [
    ["AFN", 8_000],
    ["USD", 1_000],
  ]);
});

test("a price that was written in one currency is never taken in another", () => {
  const euro = { ...charger, currency: "EUR", price_minor: 0 };
  const given = { ...unwritten, products: [flour, euro], currencies: ["AFN", "USD", "EUR"] };
  const { sale } = currentSale(splitBill(), given.products, given.currencies, false);
  const problem = stopped(sale, "cash", given);
  assert.match(problem.text, /Charger/);
  assert.equal(problem.line, sale.items[1].key);
  const written = writeSplitPrice(sale, sale.items[1], "9", "EUR");
  assert.deepEqual(paid(written, given), [
    ["AFN", 8_000],
    ["EUR", 900],
  ]);
});

test("a bill with products needs the right to sell them, an amount alone doesn't", () => {
  const given = { ...book, noTrade: "Only looking" };
  assert.equal(stopped(bill([flour]), "cash", given).text, "Only looking");
  const amount = sellAmount(emptySale(), currencies, "en");
  assert.ok("sale" in amount);
  assert.equal(save(writePrice(amount.sale, amount.key, "250"), "cash", {}, given).length, 1);
});

const seventy = quotedRate("AFN", "USD", "70");
const prices = (sale: WebSale) => sale.items.map(({ price }) => price);

test("a tapped rate ends when exchange rates are switched off, a typed one stays", () => {
  const mixed = bill([flour], [charger]);
  const tapped = tapRate(mixed, "USD", seventy);
  assert.equal(now(tapped, products, true), tapped);
  assert.deepEqual(prices(tapped), ["650", "840"]);
  const off = now(tapped);
  assert.equal(off.rates, undefined);
  assert.deepEqual(prices(off), ["650", ""]);
  assert.match(stopped(off).text, /price of .?Charger/);
  // What somebody wrote in the bill's own currency was never converted.
  assert.deepEqual(prices(now(typePrice(tapped, tapped.items[1].key, "900"))), ["650", "900"]);

  // Typing one is a choice for this bill, also when exchange rates were never on.
  for (const typed of [typeRate(mixed, "USD", seventy), typeRate(tapped, "USD", seventy)]) {
    assert.equal(now(typed), typed);
    assert.deepEqual(prices(typed), ["650", "840"]);
    assert.equal(save(now(typed))[0].amount_minor, 149_000);
  }
});

test("a tapped rate is still a tapped one in another currency and on the next bill", () => {
  const tapped = tapRate(bill([flour], [charger]), "USD", seventy);
  const turned = changeSaleCurrency(tapped, "USD");
  assert.equal(turned.currency, "USD");
  assert.ok(turned.rates?.AFN);
  assert.equal(now(turned).rates, undefined);
  assert.equal(prices(now(turned))[0], "");
  const typed = changeSaleCurrency(typeRate(tapped, "USD", seventy), "USD");
  assert.deepEqual(now(typed).rates, turned.rates);

  const next = add(add(emptySale(), flour, undefined, "1", tapped), charger);
  assert.deepEqual(prices(next), ["650", "840"]);
  assert.equal(now(next).rates, undefined);
});

test("an emptied price stays empty while the next one is typed", () => {
  const at = Date.now();
  const board = exchangeRates({
    settings: { revision: 1, source: "sarai-shahzada", currency: "AFN", total: false, own: {} },
    market: { checked_at: at, prices: { "USD/AFN": { buy: "64", sell: "66", at } } },
  });
  const mixed = bill([flour], [charger]);
  const { key } = mixed.items[1];
  const shown = (sale: WebSale) => pricedPOSDraft(now(sale, products, true), board).items[1].price;
  assert.equal(shown(mixed), "780");
  // Today's price must not come back between two keys. It would stand before what is typed.
  const empty = typePrice(mixed, key, "");
  assert.equal(shown(empty), "");
  assert.equal(shown(typePrice(empty, key, "7")), "7");
  const { text } = stopped(pricedPOSDraft(empty, board));
  assert.match(text, /price of .?Charger/);
  // Nor does another rate write over it.
  assert.equal(shown(typeRate(empty, "USD", seventy)), "");
});

test("the price that was written last counts when a bill is split again", () => {
  const joined = joinSale(splitBill());
  assert.deepEqual(prices(joined), ["80", ""]);
  // It is split, written, joined, and then written once more in its own currency.
  let sale: WebSale = writeSplitPrice(
    { ...joined, splitPayment: true },
    joined.items[0],
    "90",
    "AFN",
  );
  sale = { ...sale, splitPayment: undefined };
  sale = typePrice(sale, sale.items[0].key, "75");
  assert.deepEqual(paid({ ...sale, splitPayment: true }), [
    ["AFN", 7_500],
    ["USD", 1_000],
  ]);
  // Afghani for the charger say nothing about its price in dollars.
  sale = typePrice(sale, sale.items[1].key, "700");
  assert.deepEqual(paid({ ...sale, splitPayment: true })[1], ["USD", 1_000]);
});

test("a price in a split bill follows a product that got sizes meanwhile", () => {
  const each = { id: id(), name: "each", factor: 1 };
  const box = { id: id(), name: "box", factor: 10 };
  const sized = { ...charger, unit: "each", sizes: [each, box] };
  const sale = now(splitBill(), [eggs, flour, sized]);
  assert.equal(sale.items[1].size_id, each.id);
  assert.deepEqual(paid(sale, { ...book, products: [eggs, flour, sized] }), [
    ["AFN", 8_000],
    ["USD", 1_000],
  ]);
});

test("a price that isn't one is asked for as a price", () => {
  for (const lang of ["en", "fa", "ps"] as const)
    for (const price of ["", "0", "abc"]) {
      const sale = bill([flour, undefined, "2"]);
      const given = { ...book, lang };
      const { text } = stopped(typePrice(sale, sale.items[0].key, price), "cash", given);
      assert.equal(text, say(lang, "writePrice", { name: "Flour" }), price);
      const none = stopped(typeQuantity(sale, sale.items[0].key, "0"), "cash", given);
      assert.equal(none.text, say(lang, "writeQuantity", { name: "Flour" }));
    }
});

test("a cart that the old page left in this tab goes on here", () => {
  const read = (value: unknown) =>
    readSale(
      { getItem: () => (typeof value === "string" ? value : JSON.stringify(value)) },
      "cart",
      currencies,
    );
  const old = addPOSProduct(newPOSDraft("AFN"), flour, currencies, "2");
  const sale = read(old);
  assert.equal(sale.items[0].quantity, "2");
  assert.equal(save(sale)[0].amount_minor, 130_000);
  for (const broken of ["{", "null", { ...old, currency: "EUR" }, { ...old, items: "no" }])
    assert.deepEqual(read(broken).items, []);
});

test("the old page's cart moves here once, and can't be sold a second time there", () => {
  const values = new Map<string, string>();
  const tab = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
  const here = { bill: "new", pending: "newSale" };
  const there = { bill: "old", pending: "oldSale" };
  const open = () => openSale(tab, here, there, currencies);
  let old = addPOSProduct(newPOSDraft("AFN"), flour, currencies, "2");
  old = addPOSProduct(old, charger, currencies, "1");
  // The old page kept a written price without its currency.
  const splitPrices = { [stockKey({ product_id: charger.id })]: "10" };
  values.set("old", JSON.stringify({ ...old, splitPayment: true, splitPrices }));
  assert.deepEqual(paid(open()), [
    ["AFN", 130_000],
    ["USD", 1_000],
  ]);
  assert.equal(values.has("old"), false);
  // What the old page keeps later doesn't replace the bill of this one.
  values.set("old", JSON.stringify(addPOSProduct(newPOSDraft("AFN"), flour, currencies, "9")));
  assert.equal(open().items.length, 2);
  values.set("new", JSON.stringify(emptySale()));
  assert.equal(open().items.length, 0);

  // A sale without an answer comes along with its bill, or this page would sell it again.
  const sent = JSON.stringify(save(bill([flour])));
  const start = (more: Record<string, string>) => {
    values.clear();
    for (const [key, value] of Object.entries(more)) values.set(key, value);
    return open();
  };
  assert.equal(start({ old: JSON.stringify(old), oldSale: sent }).items.length, 2);
  assert.deepEqual([...values.keys()].sort(), ["new", "newSale"]);
  assert.equal(values.get("newSale"), sent);
  // Its bill can be gone or broken. The sale is still asked about here.
  assert.equal(start({ old: "{", oldSale: sent }).items.length, 0);
  assert.deepEqual([...values], [["newSale", sent]]);

  // This page has work of its own, so that of the old page waits there, both parts of it.
  const mine = JSON.stringify(bill([eggs, tray.id]));
  for (const own of [{ new: mine }, { newSale: sent }] as Record<string, string>[]) {
    const before = { ...own, old: JSON.stringify(old), oldSale: "other" };
    start(before);
    assert.deepEqual(Object.fromEntries(values), before);
  }
});

test("new Inventory accepts the same handwritten lines for cash and credit", () => {
  const line = { name: "Tea", quantity: "3", price: "11", size: "box", currency: "AFN" };
  const result = addUnlistedLine(emptySale(), line, currencies);
  assert.ok("draft" in result);
  const [sale] = save(result.draft);
  assert.equal(sale.stock, undefined);
  assert.equal(sale.amount_minor, 3300);
  const [credit] = save({ ...result.draft, customerId: zahra.user_id, customer: zahra.name }, "account", { paid: "5" });
  assert.equal(credit.bill?.paid_minor, 500);
  assert.ok(credit.bill?.entry_id);
  assert.deepEqual(credit.bill?.items, sale.bill?.items);
  const split = { ...bill([flour], [charger]), splitPayment: true };
  assert.ok("error" in addUnlistedLine(split, line, currencies));
});

/** What was searched for, sold with these prices. */
function typed(sale: WebSale, name: string, quantity: string, price: string, cost = "") {
  const next = sellTyped(sale, name, quantity, currencies, "en");
  assert.ok("sale" in next, "problem" in next ? next.problem : "");
  const items = next.sale.items.map((line) =>
    line.key === next.key ? { ...line, price, ...(cost && { cost, costCurrency: "AFN" }) } : line,
  );
  return { sale: { ...next.sale, items }, key: next.key };
}

test("what the shop doesn't keep is sold as it was typed, with its buying price or without", () => {
  const { sale } = typed(bill([flour]), "  Tomato paste ", "300", "11", "10");
  const [cash] = save(typed(sale, "Biscuits", "100", "22").sale);
  // Only the product leaves the stock.
  assert.deepEqual(cash.stock?.map((line) => line.product_id), [flour.id]);
  assert.deepEqual(cash.bill?.items.slice(1), [
    { name: "Tomato paste", qty_milli: 300_000, unit_minor: 1_100, unit_cost_minor: 1_000 },
    { name: "Biscuits", qty_milli: 100_000, unit_minor: 2_200 },
  ]);
  const owes = { ...sale, customerId: zahra.user_id, customer: zahra.name };
  const [credit] = save(owes, "account", { paid: "0" });
  assert.equal(credit.bill?.paid_minor, 0);
  assert.ok(credit.bill?.entry_id);
  assert.equal(credit.bill?.items[1].unit_cost_minor, 1_000);

  // Added again, it is a line of its own. The first may have another price.
  assert.equal(typed(sale, "Tomato paste", "1", "12").sale.items.length, 3);
  // It asks for its price like a product that has none.
  const unpriced = sellTyped(emptySale(), "Tomato paste", "1", currencies, "en");
  assert.ok("sale" in unpriced);
  assert.equal(stopped(unpriced.sale).line, unpriced.key);
});

test("a typed item that can't be added says why", () => {
  const why = (sale: WebSale, name = "Tea", quantity = "1", lang: "en" | "fa" | "ps" = "en") => {
    const next = sellTyped(sale, name, quantity, currencies, lang);
    assert.ok("problem" in next, "it was added");
    assert.ok(next.problem.trim());
    return next.problem;
  };
  for (const lang of ["en", "fa", "ps"] as const) {
    const said = [
      why({ ...bill([flour], [charger]), splitPayment: true }, "Tea", "1", lang),
      why({ ...emptySale(), items: Array(50).fill(bill([flour]).items[0]) }, "Tea", "1", lang),
      why(emptySale(), "Tea", "0", lang),
      why(emptySale(), "x".repeat(101), "1", lang),
    ];
    assert.equal(new Set(said).size, said.length, said.join("\n"));
  }
  // A thousand written with a comma is asked about here too.
  assert.notEqual(why(emptySale(), "Tea", "1,250"), why(emptySale(), "Tea", "0"));
});

test("a buying price that can't be read stops the sale at its line, an empty one never does", () => {
  const first = typed(emptySale(), "Tomato paste", "300", "11");
  const { sale, key } = typed(first.sale, "Biscuits", "100", "22", "10.555");
  for (const cost of ["10.555", "-1", "ten"]) {
    const items = sale.items.map((line) => (line.key === key ? { ...line, cost } : line));
    const problem = stopped({ ...sale, items });
    assert.equal(problem.line, key, cost);
    assert.match(problem.text, /^Purchase cost: /);
    assert.deepEqual(wrongCost({ ...sale, items }, "en"), problem);
  }
  assert.equal(wrongCost(first.sale, "en"), undefined);
  const items = sale.items.map((line) => (line.key === key ? { ...line, cost: "1,250" } : line));
  assert.match(stopped({ ...sale, items }).text, /^Purchase cost: .*without a comma: .?1250/);
  // What is missing in the line itself is said first.
  const unpriced = sale.items.map((line) => ({ ...line, price: "" }));
  assert.match(stopped({ ...sale, items: unpriced }).text, /^Write the price of/);
});

test("a buying price in another currency asks for its rate and keeps its currency until emptied", () => {
  const { sale } = typed(emptySale(), "Tomato paste", "300", "11", "10");
  const [line] = sale.items;
  assert.equal(typesOverCost(line, "AFN"), true);
  assert.equal(typesOverCost({ ...line, costCurrency: undefined }, "USD"), true);
  assert.equal(typesOverCost(line, "USD"), false);

  const dollars = changeSaleCurrency(sale, "USD");
  const items = dollars.items.map((item) => ({ ...item, price: "0.2" }));
  assert.deepEqual(stopped({ ...dollars, items }), { text: ratesCopy.en.badRate, place: "rate" });
  const [saved] = save(typeRate({ ...dollars, items }, "AFN", quotedRate("USD", "AFN", "70")));
  assert.equal(saved.bill?.items[0].unit_cost_minor, 14);
  const tiny = typeRate({ ...dollars, items: [{ ...items[0], cost: "0.15" }] }, "AFN", "70");
  assert.equal(stopped(tiny).line, items[0].key);
  assert.match(stopped(tiny).text, /bill currency/);
});

test("a product of another category isn't offered as a typed item", () => {
  const juice = { ...flour, id: crypto.randomUUID(), name: "Tomato juice", category: "Drinks" };
  const paste = { ...flour, id: crypto.randomUUID(), name: "Tomato paste", category: "Food" };
  const goods = [juice, paste];
  assert.deepEqual(searchGoods(goods, "Drinks", ""), [juice]);
  assert.deepEqual(searchGoods(goods, "Drinks", "tomato"), [juice]);
  assert.deepEqual(searchGoods(goods, "Drinks", "paste"), [paste]);
  assert.deepEqual(searchGoods(goods, "", "tomato"), goods);
  assert.deepEqual(searchGoods(goods, "Drinks", "biscuits"), []);
  // Its name inside a longer one is another item.
  assert.equal(hasProduct(goods, "Tomato"), false);
  assert.equal(hasProduct(goods, " tomato Paste"), true);
  assert.equal(hasProduct([{ ...paste, name: "کیک ۱" }], "كيك 1"), true);
  assert.equal(hasProduct([{ ...paste, archived: true }], "Tomato paste"), false);
  const plain = { ...paste, name: "Tomato" };
  assert.deepEqual(searchGoods([juice, plain], "Drinks", "Tomato"), [plain]);
});
