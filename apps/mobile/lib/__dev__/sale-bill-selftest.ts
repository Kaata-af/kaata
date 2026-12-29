import { profitOf } from "../profit";
import { receiptRates } from "../bill-book";
import { billRateCurrencies, wrongRate } from "../bill-rates";
import { saleCost } from "../sale-cost";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { prepareBill, setBillRate, startBill, type BillRow } from "../bill-draft";
import { pricedBillDraft } from "../bill-rates";
import type { ExchangeRates } from "../exchange-rates";
import type { Product } from "../inventory-model";
import {
  addAmount,
  beyondStock,
  changeSize,
  chosenOnBill,
  emptySale,
  lineOf,
  putOnBill,
  removeLine,
  saleTotals,
  settleSale,
  stepLine,
  writePrice,
  writeQuantity,
} from "../sale-bill";

const product = (more: Partial<Product>): Product => ({
  id: randomUUID(),
  mutation_id: randomUUID(),
  revision: 1,
  status: "saved",
  kind: "product",
  name: "روغن",
  sku: "",
  unit: "بوتل",
  category: "",
  currency: "AFN",
  price_minor: 54000,
  cost_minor: 47500,
  opening_milli: 0,
  low_milli: 0,
  archived: false,
  on_hand_milli: 4000,
  ...more,
});
const oil = product({});
const [piece, tray, carton] = [randomUUID(), randomUUID(), randomUUID()];
const eggs = product({
  name: "تخم مرغ",
  unit: "کارتن",
  price_minor: 180000,
  cost_minor: 162000,
  on_hand_milli: 395000,
  sizes: [
    { id: piece, name: "دانه", factor: 1, price_minor: 1100 },
    { id: tray, name: "پتنوس", factor: 30, price_minor: 31000 },
    { id: carton, name: "کارتن", factor: 180 },
  ],
});
const goods = [oil, eggs];

// Taps add up, and each size is a line of its own.
let sale = putOnBill(emptySale(), oil, undefined, "AFN");
sale = putOnBill(sale, oil, undefined, "USD");
assert.equal(sale.currency, "AFN", "only an empty bill takes its currency from a product");
sale = putOnBill(sale, eggs, carton, "AFN");
sale = putOnBill(sale, eggs, carton, "AFN");
sale = putOnBill(sale, eggs, piece, "AFN");
assert.deepEqual(chosenOnBill(sale), {
  [oil.id]: "2",
  [eggs.id + carton]: "2",
  [eggs.id + piece]: "1",
});
assert.equal(saleTotals(sale).totalMinor, 2 * 54000 + 2 * 180000 + 1100);
assert.equal(lineOf(sale, eggs)?.size_id, carton, "without a size it is the original one");

// The minus takes the last one off, and an emptied bill forgets its customer.
const [oilLine] = sale.items;
assert.equal(stepLine(sale, oilLine.key, -1).items[0].quantity, "1");
assert.equal(writeQuantity(sale, oilLine.key, "1.5").items[0].quantity, "1.5");
assert.equal(
  stepLine(writeQuantity(sale, oilLine.key, "1.5"), oilLine.key, -1).items[0].quantity,
  "0.5",
);
assert.equal(writeQuantity(sale, oilLine.key, "0").items.length, 2);
assert.equal(writeQuantity(sale, oilLine.key, "").items.length, 2);
// «1,250» can't be read. It is asked about: it takes no line away, and one more isn't 1.
const typed = writeQuantity(sale, oilLine.key, "1,250");
assert.equal(typed.items[0].quantity, "1,250");
assert.equal(stepLine(typed, oilLine.key, 1).items[0].quantity, "1,250");
assert.equal(stepLine(typed, oilLine.key, -1).items.length, 3);
assert.equal(saleTotals(typed).unfinished?.key, oilLine.key);
{
  const line = lineOf(sale, eggs, piece)!;
  const pieces = writeQuantity(sale, line.key, "1,250");
  assert.equal(changeSize(pieces, line.key, eggs, carton).sale, pieces, "nothing gets lost");
}
let one = putOnBill(emptySale(), oil, undefined, "AFN");
one = { ...one, customer: "احمد", customerId: "p1", discount: "5" };
assert.deepEqual(stepLine(one, one.items[0].key, -1), emptySale());
assert.deepEqual(removeLine(one, one.items[0].key), emptySale());

// Another size brings its own price; a size that is there already takes the count.
const cartons = lineOf(sale, eggs, carton)!;
const asTrays = changeSize(sale, cartons.key, eggs, tray);
assert.equal(asTrays.key, cartons.key);
assert.equal(lineOf(asTrays.sale, eggs, tray)?.price, "310");
assert.equal(lineOf(asTrays.sale, eggs, tray)?.quantity, "2");
const written = writePrice(sale, cartons.key, "1700");
assert.equal(lineOf(changeSize(written, cartons.key, eggs, tray).sale, eggs, tray)?.price, "310");
const asPieces = changeSize(sale, cartons.key, eggs, piece);
assert.equal(asPieces.sale.items.length, 2);
assert.equal(lineOf(asPieces.sale, eggs, piece)?.quantity, "3");
assert.equal(asPieces.key, lineOf(sale, eggs, piece)?.key);

// All sizes of a product come out of the same stock: 2 × 180 + 1 = 361 of 395.
assert.equal(beyondStock(sale, goods).size, 0);
const more = putOnBill(sale, eggs, carton, "AFN");
assert.deepEqual([...beyondStock(more, goods).keys()].sort(), [
  lineOf(sale, eggs, carton)!.key,
  lineOf(sale, eggs, piece)!.key,
]);

// Saved, it is an ordinary bill with the stock of every size.
const ready = prepareBill({ ...sale, number: "7", payment: "cash" });
assert.ok("input" in ready);
assert.equal(ready.input.amount_minor, 469100);
assert.deepEqual(
  ready.input.stock?.map(
    ({ product_id, qty_milli, size_id, size_factor, unit_cost_minor, cost_factor }) => ({
      product_id,
      qty_milli,
      size_id,
      size_factor,
      unit_cost_minor,
      cost_factor,
    }),
  ),
  [
    {
      product_id: oil.id,
      qty_milli: 2000,
      size_id: undefined,
      size_factor: undefined,
      unit_cost_minor: 47500,
      cost_factor: undefined,
    },
    {
      product_id: eggs.id,
      qty_milli: 2000,
      size_id: carton,
      size_factor: 180,
      unit_cost_minor: 162000,
      cost_factor: 180,
    },
    {
      product_id: eggs.id,
      qty_milli: 1000,
      size_id: piece,
      size_factor: 1,
      unit_cost_minor: 162000,
      cost_factor: 180,
    },
  ],
);

// A product in another currency keeps its price to itself until somebody writes one…
const radio = product({ name: "رادیو", currency: "USD", price_minor: 2500, cost_minor: 2000 });
const mixed = putOnBill(sale, radio, undefined, "AFN");
assert.equal(lineOf(mixed, radio)?.price, "");
assert.equal(saleTotals(mixed).totalMinor, null);
assert.equal(saleTotals(mixed).unfinished?.name, "رادیو");
assert.equal(pricedBillDraft(mixed, null), mixed, "nothing is converted without exchange rates");
const priced = writePrice(mixed, lineOf(mixed, radio)!.key, "1650");
assert.equal(saleTotals(priced).totalMinor, 469100 + 165000);
// …or the kaata switched exchange rates on.
const board: ExchangeRates = {
  settings: {
    revision: 1,
    source: "own",
    currency: "AFN",
    total: false,
    own: { "USD/AFN": { buy: "66", sell: "66", at: 1 } },
  },
  can_manage: true,
  market: null,
  world: null,
};
assert.equal(lineOf(pricedBillDraft(mixed, board), radio)?.price, "1650");

const converted = setBillRate(mixed, "USD", "1/64.50");
function receipt(draft: typeof mixed) {
  const saved = prepareBill({ ...draft, number: "7" });
  assert.ok("input" in saved);
  return saved.input;
}
assert.equal(receipt(converted).bill!.items.at(-1)!.price_quote, "USD:1/64.50");
assert.equal(receipt(pricedBillDraft(mixed, board)).bill!.items.at(-1)!.price_quote, "USD:1/66");
assert.equal(receipt(writePrice(converted, lineOf(mixed, radio)!.key, "1700")).bill!.items.at(-1)!.price_quote, undefined);
assert.equal(receipt(priced).bill!.items.at(-1)!.price_quote, undefined);
const reopened = startBill("AFN", receipt(converted) as BillRow);
assert.equal(receipt({ ...mixed, ...reopened }).bill!.items.at(-1)!.price_quote, "USD:1/64.50");
reopened.items.at(-1)!.price = "1710";
assert.equal(receipt({ ...mixed, ...reopened }).bill!.items.at(-1)!.price_quote, undefined);

// Only an amount: no stock, and the same empty line is not added twice.
const amount = addAmount(emptySale(), "مبلغ بل", "AFN");
assert.equal(addAmount(amount.sale, "مبلغ بل", "AFN").sale.items.length, 1);
const paid = prepareBill({ ...writePrice(amount.sale, amount.key!, "250"), number: "8" });
assert.ok("input" in paid);
assert.equal(paid.input.stock, undefined);
assert.equal(paid.input.amount_minor, 25000);
// An amount line that nobody filled in makes room and decides nothing.
const instead = putOnBill(amount.sale, radio, undefined, "USD");
assert.deepEqual(
  [instead.items.length, instead.currency, instead.items[0].price],
  [1, "USD", "25"],
);
// An empty amount line may survive after every priced item was removed.
const leftover = { ...amount.sale, rates: { PKR: "1/0.24" }, discount: "50", paid: "75" };
const restarted = putOnBill(leftover, radio, undefined, "USD");
assert.deepEqual([restarted.currency, restarted.rates, restarted.discount, restarted.paid],
  ["USD", undefined, "", ""], "AFN amounts and exchange rates cannot become USD");
const kept = putOnBill(leftover, oil, undefined, "AFN");
assert.deepEqual([kept.rates, kept.discount, kept.paid], [leftover.rates, "50", "75"]);
assert.equal(putOnBill({ ...leftover, percent: true }, radio, undefined, "USD").discount, "50");
// A filled one stays, in its currency.
const beside = putOnBill(writePrice(amount.sale, amount.key!, "250"), oil, undefined, "USD");
assert.deepEqual([beside.items.length, beside.currency], [2, "AFN"]);

// Another phone took a product off the list, retired a size, or added sizes.
assert.equal(settleSale(sale, goods).gone, undefined);
assert.equal(settleSale(sale, [{ ...oil, archived: true }, eggs]).gone?.name, "روغن");
const without = {
  ...eggs,
  sizes: eggs.sizes!.map((s) =>
    s.id === piece ? s : s.id === carton ? s : { ...s, retired: true },
  ),
};
assert.equal(settleSale(asTrays.sale, [oil, without]).gone?.size, "پتنوس");
const sized = {
  ...oil,
  sizes: [
    { id: piece, name: "دانه", factor: 1 },
    { id: carton, name: "بوتل", factor: 12 },
  ],
};
const settled = settleSale(sale, [sized, eggs]);
assert.equal(settled.gone, undefined);
assert.deepEqual(
  [
    settled.sale.items[0].size_id,
    settled.sale.items[0].size_factor,
    settled.sale.items[0].costFactor,
  ],
  [carton, 12, 12],
);

// The price in the list changes while the bill is open. The line follows it, also what
// was sold costs the shop, and only a price that was written by hand stays.
const dearer = { ...oil, price_minor: 60000, cost_minor: 50000 };
const followed = settleSale(sale, [dearer, eggs]);
assert.deepEqual(followed.repriced, ["روغن"]);
assert.equal(lineOf(followed.sale, dearer)?.price, "600");
assert.equal(lineOf(followed.sale, dearer)?.catalogCost?.minor, 50000);
assert.equal(saleTotals(followed.sale).totalMinor, 2 * 60000 + 2 * 180000 + 1100);
assert.equal(settleSale(followed.sale, [dearer, eggs]).sale, followed.sale, "and then it rests");
const byHand = settleSale(writePrice(sale, oilLine.key, "555"), [dearer, eggs]);
assert.deepEqual([byHand.repriced, lineOf(byHand.sale, dearer)?.price], [[], "555"]);
assert.equal(lineOf(byHand.sale, dearer)?.catalogCost?.minor, 50000, "the cost follows anyway");
// A field that is being written in is not filled behind somebody's back.
const empty = writePrice(sale, oilLine.key, "");
assert.equal(lineOf(settleSale(empty, goods).sale, oil)?.price, "");
// A price in dollars that changed is no price in afghanis.
const dollars = writePrice(mixed, lineOf(mixed, radio)!.key, "1650");
assert.equal(
  lineOf(settleSale(dollars, [...goods, { ...radio, price_minor: 3000 }]).sale, radio)?.price,
  "1650",
);

// Sizes come while the product is on the bill, and somebody taps it once more: that is
// one line with two, not two lines that can't be saved.
let twice = putOnBill(emptySale(), oil, undefined, "AFN");
twice = putOnBill(settleSale(twice, [sized]).sale, sized, undefined, "AFN");
assert.deepEqual(
  twice.items.map((line) => [line.size_id, line.quantity]),
  [[carton, "2"]],
);
// A bill from before that has both already is put in order.
let both = putOnBill(emptySale(), oil, undefined, "AFN");
both = { ...both, items: [...both.items, ...putOnBill(emptySale(), sized, carton, "AFN").items] };
both.items[1] = { ...both.items[1], key: 7 };
const joined = settleSale(both, [sized]);
assert.deepEqual(
  joined.sale.items.map((line) => [line.key, line.size_id, line.quantity]),
  [[0, carton, "2"]],
);
assert.equal(saleTotals(joined.sale).totalMinor, 2 * 54000);
assert.ok("input" in prepareBill({ ...joined.sale, number: "9", payment: "cash" }));

const manual = {
  ...emptySale("AFN"), number: "9", items: [
    { key: 1, name: "Box", quantity: "300", price: "11", cost: "10" },
  ],
};
const manualSale = receipt(manual);
assert.equal(manualSale.stock, undefined);
assert.equal(manualSale.bill!.items[0].unit_cost_minor, 1000);
assert.equal(profitOf([manualSale]).profit, 30000n);
const edited = startBill("AFN", manualSale as BillRow);
assert.equal(edited.items[0].cost, "10");
edited.items[0].cost = "";
assert.equal(receipt(edited).bill!.items[0].unit_cost_minor, 0);
assert.equal(profitOf([receipt(edited)]).profit, 330000n);
// A cleared cost says no more than one that was never written.
for (const unit_cost_minor of [undefined, 0])
  assert.equal(
    saleCost({ ...manualSale, bill: { items: [{ qty_milli: 300000, unit_cost_minor }] } }, new Map())
      .cost,
    null,
  );
assert.equal(saleCost(manualSale, new Map()).cost, 300000n);
// The cost of a whole line may be higher than any single amount.
const dear = receipt({ ...manual, items: [{ ...manual.items[0], quantity: "999999", cost: "9999999999" }] });
assert.equal(saleCost(dear, new Map()).cost, 999_999n * 999_999_999_900n);
const foreignCost = { ...manual, items: [{ ...manual.items[0], price: "700", costCurrency: "USD" }] };
assert.deepEqual(billRateCurrencies(foreignCost), ["USD"]);
assert.ok("error" in prepareBill(foreignCost));
const fx = receipt(setBillRate(foreignCost, "USD", "1/64.5"));
assert.equal(fx.bill!.items[0].unit_cost_minor, 64500);
assert.deepEqual(receiptRates(fx as BillRow), []);
assert.equal(profitOf([fx]).profit, 1650000n);
// Without the rate the cost is fine, and the rate is what is asked for.
assert.equal(wrongRate(foreignCost), "USD");
assert.equal(wrongRate(setBillRate(foreignCost, "USD", "1/64.5")), undefined);
assert.equal(wrongRate(setBillRate(foreignCost, "USD", "x")), "USD");
assert.equal(wrongRate({ ...foreignCost, items: [{ ...foreignCost.items[0], cost: "ten" }] }), undefined);
assert.equal(receipt(pricedBillDraft(foreignCost, board)).bill!.items[0].unit_cost_minor, 66000);
// A real cost must never become the explicit zero used for clearing it.
const smallCost = { ...manual, currency: "USD", items: [
  { ...manual.items[0], costCurrency: "AFN", cost: "0.15" },
] };
assert.deepEqual(prepareBill(setBillRate(smallCost, "AFN", "70")), { error: "invalidItem", line: 1 });
assert.equal(receipt(setBillRate(smallCost, "AFN", "30")).bill!.items[0].unit_cost_minor, 1);

console.log("sale bill: ok");
