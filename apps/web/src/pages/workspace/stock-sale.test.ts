import assert from "node:assert/strict";
import { test } from "node:test";
import { setBillRate, type Product } from "../../lib/mobile-domain";
import { addAmount, emptySale, stepLine, writePrice } from "../../lib/mobile-sale";
import type { WebPerson } from "../../lib/web-ledger";
import type { Transaction } from "../../lib/web-transactions";
import { quotedRate } from "./exchange-quote";
import { newPOSDraft, addPOSProduct, readPendingPOSCheckout } from "./inventory-pos-model";
import {
  addToSale,
  nameLine,
  prepareSale,
  readSale,
  saleParts,
  typeQuantity,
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
  const last = setBillRate(bill([flour], [charger]), "USD", quotedRate("AFN", "USD", "70"));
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
  // With only one currency left it is an ordinary bill again.
  assert.equal(save({ ...stepLine(sale, sale.items[1].key, -1), splitPayment: true }).length, 2);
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
