import assert from "node:assert/strict";
import { test } from "node:test";
import { profitOf, calculateBill, setBillRate, type BillDraft, type Product } from "../../lib/mobile-domain";
import type { WebPerson } from "../../lib/web-ledger";
import { exchangeRates } from "../../lib/web-rates";
import { quote, quotedRate } from "./exchange-quote";
import {
  addPOSProduct,
  addUnlistedLine,
  changePOSCurrency,
  newPOSDraft,
  pendingPOSKey,
  posCartKey,
  posCustomers,
  posSaleChange,
  preparePOS,
  prepareSplitPOS,
  pricedPOSDraft,
  readPendingPOS,
  readPendingPOSCheckout,
  readPOSCart,
  splitPOSDrafts,
} from "./inventory-pos-model";

const product = (name: string, currency: string, price_minor: number): Product => ({
  id: crypto.randomUUID(),
  mutation_id: crypto.randomUUID(),
  revision: 1,
  kind: "product",
  name,
  currency,
  price_minor,
  cost_minor: 0,
  sku: "",
  category: "",
  unit: "kg",
  opening_milli: 10_000,
  on_hand_milli: 10_000,
  low_milli: 0,
  archived: false,
  status: "saved",
});
const flour = product("Flour", "AFN", 650_000);
const tea = product("Tea", "USD", 1_250);
const catalog = new Map([
  [flour.id, flour],
  [tea.id, tea],
]);
const enabled = ["AFN", "USD"];
const customer: WebPerson = {
  user_id: crypto.randomUUID(),
  relationship_id: crypto.randomUUID(),
  name: "Zahra",
  phone_e164: null,
  archived_at: null,
  default_entry_currency: "AFN",
  read_only: false,
  read_only_reason: null,
};

function storage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  };
}

function cart(currency: string, ...products: Product[]) {
  let draft = newPOSDraft(currency);
  for (const item of products) draft = addPOSProduct(draft, item, enabled);
  return changePOSCurrency(draft, currency);
}

const posRate = (draft: BillDraft, code: string) =>
  quote(draft.currency, code, draft.rates?.[code]);
const setPOSRate = (draft: BillDraft, code: string, typed: string) =>
  setBillRate(draft, code, quotedRate(draft.currency, code, typed));

test("one product in two sizes survives the point of sale cart and checkout", () => {
  const piece = crypto.randomUUID(),
    carton = crypto.randomUUID();
  const eggs = {
    ...product("Eggs", "AFN", 18000),
    unit: "carton",
    cost_minor: 10001,
    sizes: [
      { id: piece, name: "piece", factor: 1, price_minor: 120 },
      { id: carton, name: "carton", factor: 180 },
    ],
  };
  let draft = addPOSProduct(newPOSDraft("AFN"), eggs, enabled, "2", carton);
  draft = addPOSProduct(draft, eggs, enabled, "3", piece);
  draft = addPOSProduct(draft, eggs, enabled, "2", piece);
  const local = storage();
  local.setItem("cart", JSON.stringify(draft));
  const resumed = readPOSCart(local, "cart", enabled);
  const loaded = new Map([
    [eggs.id, eggs],
    [tea.id, tea],
  ]);
  const result = preparePOS(resumed, loaded, enabled, []);
  assert.ok("input" in result);
  assert.equal(result.input.amount_minor, 36600);
  assert.deepEqual(
    result.input.stock?.map((l) => [l.size_id, l.qty_milli, l.unit_minor, l.cost_factor]),
    [
      [carton, 2000, 18000, 180],
      [piece, 5000, 120, 180],
    ],
  );
  assert.deepEqual(
    result.input.bill?.items.map((l) => l.size),
    ["carton", "piece"],
  );
  const split = prepareSplitPOS(addPOSProduct(resumed, tea, enabled), loaded, enabled, []);
  assert.ok("changes" in split);
  assert.equal(split.changes.find((c) => c.currency === "AFN")?.stock?.length, 2);
});

test("a bill starts in its first product's currency, when the Kaata uses it", () => {
  assert.equal(addPOSProduct(newPOSDraft("AFN"), tea, enabled).currency, "USD");
  assert.equal(addPOSProduct(newPOSDraft("AFN"), tea, enabled).items[0].price, "12.5");
  assert.equal(addPOSProduct(newPOSDraft("AFN"), tea, ["AFN"]).currency, "AFN");
  const started = addPOSProduct(newPOSDraft("USD"), flour, enabled);
  assert.equal(addPOSProduct(started, tea, enabled).currency, "AFN");
});

test("a rate is asked by the dearer money on either bill, and converts exactly", () => {
  const inAfghanis = { unit: "USD", count: 1, other: "AFN", value: "65.5" };
  const dollars = setPOSRate(cart("USD", flour, tea), "AFN", "65.5");
  assert.deepEqual(posRate(dollars, "AFN"), inAfghanis);
  assert.deepEqual(
    dollars.items.map(({ price }) => price),
    ["99.24", "12.5"],
  );
  const afghanis = setPOSRate(cart("AFN", flour, tea), "USD", "65.5");
  assert.deepEqual(posRate(afghanis, "USD"), inAfghanis);
  assert.deepEqual(
    afghanis.items.map(({ price }) => price),
    ["6500", "818.75"],
  );
  // Cheap money is asked by the thousand, as on the boards.
  const rice = product("Rice", "PKR", 9_500_00);
  const rupees = setPOSRate(cart("AFN", rice), "PKR", "236");
  assert.deepEqual(posRate(rupees, "PKR"), {
    unit: "PKR",
    count: 1000,
    other: "AFN",
    value: "236",
  });
  assert.equal(rupees.items[0].price, "2242");
  assert.equal(posRate(changePOSCurrency(rupees, "PKR"), "AFN").value, "236");
  const rial = { ...newPOSDraft("IRR"), items: afghanis.items.slice(1) };
  assert.equal(setPOSRate(rial, "USD", "1100000").items[0].price, "13750000");
  assert.equal(setPOSRate(afghanis, "USD", "").items[1].price, "");

  // The rate stays when the bill changes its currency, and for the next sale.
  assert.equal(posRate(changePOSCurrency(afghanis, "USD"), "AFN").value, "65.5");
  assert.equal(changePOSCurrency(afghanis, "USD").items[0].price, "99.24");
  assert.equal(changePOSCurrency(afghanis, "AFN"), afghanis);
  const next = addPOSProduct(newPOSDraft("AFN", afghanis.rates), tea, enabled);
  assert.equal(next.currency, "USD");
  assert.equal(addPOSProduct(next, flour, enabled).items[1].price, "99.24");
});

test("mixed POS prices, money, and stock lines use one settlement currency", () => {
  let draft = cart("USD", flour, tea);
  assert.deepEqual(
    draft.items.map(({ price }) => price),
    ["", "12.5"],
  );
  assert.ok("error" in preparePOS(draft, catalog, enabled, []));
  draft = setPOSRate(draft, "AFN", "65");
  draft.items[1] = { ...draft.items[1], quantity: "1.25" };
  const prepared = preparePOS(draft, catalog, enabled, []);
  assert.ok("input" in prepared);
  assert.equal(prepared.input.currency, "USD");
  assert.equal(prepared.input.amount_minor, 11563);
  assert.equal(prepared.input.bill?.paid_minor, 11563);
  assert.deepEqual(prepared.input.stock, [
    { product_id: flour.id, qty_milli: 1000, unit_minor: 10000 },
    { product_id: tea.id, qty_milli: 1250, unit_minor: 1250 },
  ]);
  assert.equal(posSaleChange(prepared.input).bill?.entry_id, undefined);
  assert.ok("error" in preparePOS(draft, new Map([[tea.id, tea]]), enabled, []));
  assert.ok("error" in preparePOS(draft, catalog, ["AFN"], []));
});

test("a split POS checkout settles each product in its catalog currency on the same bill", () => {
  const costed = { ...flour, cost_minor: 520_000 };
  const products = new Map([
    [costed.id, costed],
    [tea.id, { ...tea, cost_minor: 900 }],
  ]);
  const draft = {
    ...setPOSRate(cart("USD", ...products.values()), "AFN", "65"),
    discount: "10",
    percent: true,
    payment: "bank" as const,
    customerId: customer.user_id,
    customer: customer.name,
  };
  draft.items[0] = { ...draft.items[0], price: "111", priceOverride: true };
  draft.items[1] = { ...draft.items[1], price: "12", priceOverride: true, quantity: "1.25" };
  const sections = splitPOSDrafts(draft, enabled);
  assert.deepEqual(
    sections.map((section) => [section.currency, section.items[0].price]),
    [
      ["AFN", "6500"],
      ["USD", "12"],
    ],
  );
  const prices = new Map([[flour.id, "6400"]]);
  const preview = splitPOSDrafts(draft, enabled, prices);
  const earlier = [
    { bill: { items: [], customer: "", discount_minor: 0, paid_minor: 0, number: "7" } },
  ];
  const checkout = prepareSplitPOS(draft, products, enabled, [customer], earlier, prices);
  assert.ok("changes" in checkout);
  const [afn, usd] = checkout.changes;
  assert.ok(afn.bill?.checkout_id);
  assert.equal(afn.bill.checkout_id, usd.bill?.checkout_id);
  assert.equal(afn.bill.checkout_size, 2);
  assert.equal(usd.bill?.checkout_size, 2);
  assert.notEqual(afn.id, usd.id);
  assert.notEqual(afn.mutation_id, usd.mutation_id);
  assert.deepEqual(
    checkout.changes.map((row) => [row.currency, row.amount_minor, row.bill?.paid_minor]),
    [
      ["AFN", 576_000, 576_000],
      ["USD", 1350, 1350],
    ],
  );
  assert.deepEqual(
    preview.map((section) => calculateBill(section).total),
    [576_000, 1350],
  );
  for (const row of checkout.changes) {
    assert.equal(row.bill?.number, "8");
    assert.equal(row.bill?.entry_id, undefined);
    assert.equal(row.bill?.relationship_id, customer.relationship_id);
    assert.equal(row.payment_method, "bank");
  }
  assert.deepEqual(afn.stock, [
    { product_id: flour.id, qty_milli: 1000, unit_minor: 640_000, unit_cost_minor: 520_000 },
  ]);
  assert.deepEqual(usd.stock, [
    { product_id: tea.id, qty_milli: 1250, unit_minor: 1200, unit_cost_minor: 900 },
  ]);
  assert.equal(draft.items[0].price, "111");
});

test("a split checkout requires an enabled currency for each item and validates all sections", () => {
  const rice = product("Rice", "AFN", 100);
  const draft = cart("AFN", flour, tea, rice);
  const products = new Map([...catalog, [rice.id, rice]]);
  assert.deepEqual(prepareSplitPOS(cart("AFN", flour), catalog, enabled, []), {
    error: "splitUnavailable",
  });
  assert.deepEqual(prepareSplitPOS(draft, products, ["AFN"], []), { error: "splitUnavailable" });
  assert.deepEqual(prepareSplitPOS({ ...draft, paid: "1" }, products, enabled, []), {
    error: "splitFullPayment",
  });
  assert.deepEqual(prepareSplitPOS({ ...draft, discount: "1" }, products, enabled, []), {
    error: "splitFixedDiscount",
  });
  assert.deepEqual(
    prepareSplitPOS(
      draft,
      new Map([
        [flour.id, flour],
        [rice.id, rice],
      ]),
      enabled,
      [],
    ),
    { error: "productChanged" },
  );
  assert.deepEqual(
    prepareSplitPOS(draft, products, enabled, [], undefined, new Map([[rice.id, "0"]])),
    { error: "invalidItem", line: 3 },
  );
});

test("a split checkout keeps captured prices and checks that catalog currencies still match", () => {
  const draft = cart("AFN", flour, tea);
  const repriced = new Map(catalog).set(tea.id, { ...tea, price_minor: 5000 });
  const checkout = prepareSplitPOS(draft, repriced, enabled, []);
  assert.ok("changes" in checkout);
  assert.equal(checkout.changes.find((row) => row.currency === "USD")?.amount_minor, 1250);

  const changed = new Map(catalog).set(tea.id, { ...tea, currency: "AFN" });
  assert.deepEqual(prepareSplitPOS(draft, changed, enabled, []), { error: "productChanged" });
  assert.deepEqual(
    prepareSplitPOS({ ...draft, items: [...draft.items, draft.items[0]] }, catalog, enabled, []),
    { error: "productChanged" },
  );
});

test("the pending checkout journal keeps all sections and accepts older single sales", () => {
  const journal = storage();
  const key = pendingPOSKey("account", "vault");
  const checkout = prepareSplitPOS(cart("USD", flour, tea), catalog, enabled, []);
  assert.ok("changes" in checkout);
  assert.equal(readPendingPOSCheckout(journal, key), null);
  journal.setItem(key, JSON.stringify(checkout.changes));
  assert.deepEqual(readPendingPOSCheckout(journal, key), checkout.changes);
  journal.setItem(key, JSON.stringify([checkout.changes[0]]));
  assert.throws(() => readPendingPOSCheckout(journal, key), /Invalid pending checkout/);
  journal.setItem(key, JSON.stringify([checkout.changes[0], checkout.changes[0]]));
  assert.throws(() => readPendingPOSCheckout(journal, key), /Invalid pending checkout/);

  const prepared = preparePOS(cart("USD", tea), catalog, enabled, []);
  assert.ok("input" in prepared);
  const single = posSaleChange(prepared.input);
  for (const saved of [single, [single]]) {
    journal.setItem(key, JSON.stringify(saved));
    assert.deepEqual(readPendingPOSCheckout(journal, key), [single]);
  }
});

test("the POS midpoint fills converted prices and costs without changing the stored cart", () => {
  const at = Date.now();
  const board = exchangeRates({
    settings: { revision: 1, source: "sarai-shahzada", currency: "AFN", total: false, own: {} },
    market: { checked_at: at, prices: { "USD/AFN": { buy: "64", sell: "66", at } } },
  });
  const costed = { ...flour, cost_minor: 520_000 };
  const draft = cart("USD", costed, tea);
  const preview = pricedPOSDraft(draft, board);
  assert.equal(preview.rates?.AFN, "65");
  assert.equal(preview.items[0].price, "100");
  assert.equal(draft.items[0].price, "");
  assert.equal(draft.rates, undefined);
  const sale = preparePOS(preview, catalog, enabled, []);
  assert.ok("input" in sale);
  assert.equal(sale.input.amount_minor, 11_250);
  assert.equal(sale.input.stock?.[0].unit_cost_minor, 8000);
  assert.equal(pricedPOSDraft(draft, null), draft);

  const manual = setPOSRate(draft, "AFN", "64");
  assert.equal(pricedPOSDraft(manual, board), manual);
  const cleared = setPOSRate(draft, "AFN", "");
  assert.equal(pricedPOSDraft(cleared, board), cleared);
  const next = newPOSDraft("USD", cleared.rates);
  assert.equal(pricedPOSDraft(addPOSProduct(next, costed, ["USD"]), board).items[0].price, "100");

  const negotiated = {
    ...draft,
    items: [{ ...draft.items[0], price: "125", priceOverride: true }, draft.items[1]],
  };
  const agreed = preparePOS(pricedPOSDraft(negotiated, board), catalog, enabled, []);
  assert.ok("input" in agreed);
  assert.equal(agreed.input.amount_minor, 13_750);
  assert.equal(agreed.input.stock?.[0].unit_cost_minor, 8000);
});

test("partial checkout binds a private customer and keeps the original retry IDs", () => {
  let draft = cart("USD", tea);
  draft = { ...draft, paid: "5", customerId: customer.user_id, customer: customer.name };
  assert.ok("error" in preparePOS(draft, catalog, enabled, []));
  const archived = { ...customer, archived_at: 1 };
  const shared = { ...customer, read_only: true, read_only_reason: "shared_tab" as const };
  assert.deepEqual(posCustomers([archived, shared, customer]), [customer]);
  const prepared = preparePOS(draft, catalog, enabled, [customer]);
  assert.ok("input" in prepared);
  const sale = posSaleChange(prepared.input);
  assert.equal(sale.bill?.paid_minor, 500);
  assert.equal(sale.bill?.customer_id, customer.user_id);
  assert.equal(sale.bill?.relationship_id, customer.relationship_id);
  assert.ok(sale.bill?.entry_id);
  const journal = storage(),
    key = pendingPOSKey("account", "vault");
  journal.setItem(key, JSON.stringify(sale));
  assert.deepEqual(readPendingPOS(journal, key), sale);
  assert.equal(readPendingPOS(journal, pendingPOSKey("another-account", "vault")), null);

  const converted = changePOSCurrency({ ...draft, discount: "1" }, "AFN");
  assert.equal(converted.paid, "");
  assert.equal(converted.discount, "");
  assert.equal(converted.items[0].price, "");
  assert.equal(converted.items[0].quantity, "1");
});

test("a repeated product adds quantity up to the shared line limit", () => {
  let draft = cart("AFN", flour, flour);
  assert.equal(draft.items[0].quantity, "2");
  for (let i = 0; i < 50; i++)
    draft = addPOSProduct(draft, product(`Product ${i}`, "AFN", 100), enabled);
  assert.equal(draft.items.length, 50);
  assert.equal(addPOSProduct(draft, flour, enabled).items[0].quantity, "3");
  assert.equal(addPOSProduct(draft, flour, enabled, "200").items[0].quantity, "202");
  assert.equal(addPOSProduct(draft, tea, enabled, "100"), draft);
});

test("typed quantities reach the single product line and its stock deduction", () => {
  const initial = addPOSProduct(newPOSDraft("USD"), flour, enabled, "۱۰۰");
  assert.equal(initial.currency, "AFN");
  assert.equal(initial.items[0].quantity, "100");
  const bulk = addPOSProduct(initial, flour, enabled, "200");
  const draft = addPOSProduct(bulk, flour, enabled, "۰٫۱۲۵");
  assert.equal(draft.items.length, 1);
  assert.equal(draft.items[0].quantity, "300.125");
  const prepared = preparePOS(draft, catalog, enabled, []);
  assert.ok("input" in prepared);
  assert.equal(prepared.input.amount_minor, 195_081_250);
  assert.deepEqual(prepared.input.stock, [
    { product_id: flour.id, qty_milli: 300_125, unit_minor: 650_000 },
  ]);
});

test("invalid and overflowing additions leave the cart intact", () => {
  const empty = newPOSDraft("USD");
  for (const quantity of ["", "0", "-100", "100.0001", "1000000", "1e2"]) {
    assert.equal(addPOSProduct(empty, flour, enabled, quantity), empty, quantity);
  }
  const full = addPOSProduct(empty, flour, enabled, "999999.999");
  assert.equal(full.items[0].quantity, "999999.999");
  assert.equal(addPOSProduct(full, flour, enabled, "0.001"), full);
});

test("a sale saves what each product cost in the currency it was sold for", () => {
  const costed = { ...flour, cost_minor: 520_000 };
  const products = new Map([
    [costed.id, costed],
    [tea.id, { ...tea, cost_minor: 900 }],
  ]);
  const draft = setPOSRate(cart("USD", ...products.values()), "AFN", "65");
  const prepared = preparePOS(draft, products, enabled, []);
  assert.ok("input" in prepared);
  assert.deepEqual(
    prepared.input.stock?.map((line) => line.unit_cost_minor),
    [8_000, 900],
  );
});

test("bill numbers count up from the highest one and fall back to the sale's own ID", () => {
  const prepared = preparePOS(cart("USD", tea), catalog, enabled, []);
  assert.ok("input" in prepared);
  const bill = prepared.input.bill!;
  const earlier = [{ bill: { ...bill, number: "7" } }, { bill: { ...bill, number: "A-90" } }, {}];
  assert.equal(posSaleChange(prepared.input, earlier).bill?.number, "8");
  assert.equal(posSaleChange(prepared.input, []).bill?.number, "1");
  const alone = posSaleChange(prepared.input);
  assert.equal(alone.bill?.number, alone.id.replaceAll("-", "").slice(0, 10).toUpperCase());
});

test("a cart comes back after leaving the page, but only one this book can still use", () => {
  const saved = storage();
  const key = posCartKey("account", "vault");
  const draft = { ...cart("USD", tea), discount: "2", customerId: "someone" };
  saved.setItem(key, JSON.stringify(draft));
  assert.deepEqual(readPOSCart(saved, key, enabled), draft);
  assert.equal(readPOSCart(saved, posCartKey("account", "other"), enabled).items.length, 0);
  // The sale currency was switched off since.
  assert.equal(readPOSCart(saved, key, ["AFN"]).currency, "AFN");
  assert.equal(readPOSCart(saved, key, ["AFN"]).items.length, 0);
  for (const broken of ["{", "null", "[]", '{"currency":"USD","items":[{}]}']) {
    saved.setItem(key, broken);
    assert.deepEqual(readPOSCart(saved, key, enabled), newPOSDraft("AFN"));
  }
});

test("a handwritten line is a phone bill item, never a stock movement", () => {
  const line = { name: " Tea ", quantity: "۲.۵", price: "11", size: "box", currency: "AFN" };
  const result = addUnlistedLine(newPOSDraft("USD"), line, enabled);
  assert.ok("draft" in result);
  const { draft, key } = result;
  assert.equal(draft.currency, "AFN");
  assert.equal(draft.items[0].key, key);
  const tab = storage();
  tab.setItem("cart", JSON.stringify(draft));
  assert.deepEqual(readPOSCart(tab, "cart", enabled).items, draft.items);
  const prepared = preparePOS(draft, catalog, enabled, []);
  assert.ok("input" in prepared);
  assert.equal(prepared.input.amount_minor, 2750);
  assert.equal(prepared.input.stock, undefined);
  assert.deepEqual(prepared.input.bill?.items, [
    { name: "Tea (box)", qty_milli: 2500, unit_minor: 1100 },
  ]);
  const mixed = addPOSProduct(draft, flour, enabled);
  const both = preparePOS(mixed, catalog, enabled, []);
  assert.ok("input" in both);
  assert.deepEqual(both.input.stock?.map((l) => l.product_id), [flour.id]);
  assert.deepEqual(splitPOSDrafts(mixed, enabled), []);
  for (const bad of [{ name: " " }, { quantity: "0" }, { price: "0" }, { price: "-4" },
    { size: "x".repeat(100) }, { currency: "USD" }, { currency: "EUR" }])
    assert.ok("error" in addUnlistedLine(draft, { ...line, ...bad }, enabled));
  assert.ok("error" in addUnlistedLine({ ...draft, items: Array(50).fill(draft.items[0]) }, line, enabled));
  // The counter adds it with only its name. It can't be sold before it has a price.
  const unpriced = addUnlistedLine(newPOSDraft("AFN"), { ...line, price: "" }, enabled);
  assert.ok("draft" in unpriced);
  assert.ok("error" in preparePOS(unpriced.draft, catalog, enabled, []));
});

test("handwritten costs in either currency use the phone's profit rule", () => {
  const line = { name: "Tea", quantity: "2.5", price: "11", currency: "AFN", cost: "10" };
  for (const cost of ["-5", "abc"])
    assert.ok("error" in addUnlistedLine(newPOSDraft("AFN"), { ...line, cost }, enabled));
  for (const cost of ["10", ""]) {
    const result = addUnlistedLine(newPOSDraft("AFN"), { ...line, cost }, enabled);
    assert.ok("draft" in result);
    const prepared = preparePOS(result.draft, catalog, enabled, []);
    assert.ok("input" in prepared);
    assert.equal(profitOf([prepared.input]).profit, cost ? 250n : 2750n);
  }
  const foreign = addUnlistedLine(newPOSDraft("AFN"),
    { ...line, cost: "0.10", costCurrency: "USD" }, enabled);
  assert.ok("draft" in foreign);
  assert.ok("error" in preparePOS(foreign.draft, catalog, enabled, []));
  const saved = preparePOS(setPOSRate(foreign.draft, "USD", "65"), catalog, enabled, []);
  assert.ok("input" in saved);
  assert.equal(saved.input.bill!.items[0].unit_cost_minor, 650);
  assert.equal(profitOf([saved.input]).profit, 1125n);
});
