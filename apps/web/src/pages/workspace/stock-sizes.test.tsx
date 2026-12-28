import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider } from "../../lib/i18n";
import {
  inventoryRecord,
  inventoryView,
  type InventoryRecord,
  type Product,
  type StockLine,
} from "../../lib/mobile-domain";
import { prepareWebBillEdit } from "../../lib/web-bill-edit";
import { inventoryChange, type InventoryChange } from "../../lib/web-inventory";
import { transactionChange, type Transaction } from "../../lib/web-transactions";
import { newBillInput, openBillForm, readBillForm } from "./bill-form";
import {
  addPOSProduct,
  newPOSDraft,
  posSaleChange,
  preparePOS,
  readPendingPOSCheckout,
} from "./inventory-pos-model";
import { SaleSummary } from "./SaleSummary";
import {
  correction,
  keptSizes,
  parseDrafts,
  savedDrafts,
  stockAfter,
  suggestedPrice,
  wholePieces,
} from "./stock-draft";
import { changeText, countText } from "./StockCount";
import { useStockPicker } from "./StockPicker";
import { refusalText } from "./unsent-copy";

// A tray of 30 eggs and a carton of six trays. The website can't choose a size
// yet, but what came from a phone in trays has to stay in trays.
const eggs = crypto.randomUUID();
const tray = { size_id: crypto.randomUUID(), size: "tray", size_factor: 30 };
const piece = { size_id: crypto.randomUUID(), size: "piece", size_factor: 1 };
const carton = { size_id: crypto.randomUUID(), size: "carton", size_factor: 180 };
const plain = (text: string) => text.replace(/[\u2066-\u2069]/g, "").replaceAll("\u00a0", " ");

const product: InventoryRecord & { kind: "product" } = {
  kind: "product",
  id: eggs,
  revision: 1,
  mutation_id: crypto.randomUUID(),
  name: "Eggs",
  sku: "",
  category: "",
  unit: "carton",
  currency: "AFN",
  price_minor: 180000,
  cost_minor: 162000,
  opening_milli: 1000,
  low_milli: 0,
  archived: false,
  sizes: [
    { id: piece.size_id, name: "piece", factor: 1, price_minor: 1100 },
    { id: tray.size_id, name: "tray", factor: 30 },
    { id: carton.size_id, name: "carton", factor: 180 },
  ],
};
/** The product as the page shows it after these changes. */
function shown(rows: readonly InventoryRecord[] = [], sales: readonly Transaction[] = []) {
  const { products, movements } = inventoryView(
    [product, ...rows].map((row) => ({ ...row, status: "saved" as const })),
    sales as never,
  );
  return { item: products[0] as Product, movements };
}
const onHand = (item: Product) => plain(countText(item, item.on_hand_milli, "en"));

const purchase = (stock: StockLine[]): Transaction => ({
  id: crypto.randomUUID(),
  mutation_id: crypto.randomUUID(),
  revision: 4,
  kind: "purchase",
  amount_minor: 54000,
  currency: "AFN",
  date: "2026-12-28",
  category: "",
  note: "",
  deleted: false,
  stock,
});

/** What the form of a saved purchase or sale sends when nobody touches its products. */
function untouched(row: Transaction) {
  let picked: ReturnType<typeof useStockPicker> | undefined;
  function Form() {
    picked = useStockPicker({
      vaultID: crypto.randomUUID(),
      source: {
        kind: "transaction",
        original: row.stock,
        previous: row.kind === "purchase" ? "in" : "out",
      },
      direction: row.kind === "purchase" ? "in" : "out",
      currency: row.currency,
      amount: "540",
      setAmount: () => {},
      disabled: false,
    });
    return picked.picker;
  }
  renderToStaticMarkup(
    <I18nProvider>
      <Form />
    </I18nProvider>,
  );
  return picked!;
}

test("a purchase of two trays stays two trays when only its note changes", () => {
  const row = purchase([{ product_id: eggs, qty_milli: 2000, unit_minor: 27000, ...tray }]);
  const { lines, changed } = untouched(row);
  assert.equal(changed, false);
  const change = transactionChange(row, { ...row, note: "From the market", stock: lines });
  assert.deepEqual(change.stock, row.stock);
});

test("two sizes of one product stay two lines", () => {
  const row = purchase([
    { product_id: eggs, qty_milli: 2000, unit_minor: 27000, ...tray },
    { product_id: eggs, qty_milli: 5000, unit_minor: 900, ...piece },
  ]);
  assert.deepEqual(untouched(row).lines, row.stock);
});

test("a sale and its cost keep their size when only its category changes", () => {
  const line = { product_id: eggs, qty_milli: 2000, unit_minor: 30000, ...tray };
  const row: Transaction = {
    ...purchase([{ ...line, unit_cost_minor: 162000, cost_factor: 180 }]),
    kind: "sale",
  };
  // The server puts the cost back, as long as the line is still the same one.
  assert.deepEqual(untouched(row).lines, [line]);
});

test("the products of a tally come back the same, so that nothing is sent", () => {
  const saved = inventoryRecord({
    kind: "private",
    id: crypto.randomUUID(),
    revision: 3,
    mutation_id: crypto.randomUUID(),
    direction: "out",
    date: "2026-12-28",
    voided: false,
    stock: [
      { product_id: eggs, qty_milli: 2000, unit_minor: 30000, ...tray },
      { product_id: eggs, qty_milli: 5000, unit_minor: 1100, ...piece },
    ],
  });
  assert.ok(saved.kind === "private");
  assert.equal(JSON.stringify(parseDrafts(savedDrafts(saved.stock))), JSON.stringify(saved.stock));
});

test("what is left counts every size of the product", () => {
  const { item } = shown();
  const before = [{ product_id: eggs, qty_milli: 2000, unit_minor: 0, ...tray }];
  const drafts = [
    { id: eggs, quantity: "1", price: "", ...tray },
    { id: eggs, quantity: "5", price: "", ...piece },
  ];
  // One carton is 180. Two trays come back, one tray and five pieces go.
  assert.equal(stockAfter(item, before, "out", drafts, "out"), 205000);
  assert.equal(
    stockAfter(item, [], undefined, [{ id: eggs, quantity: "2", price: "" }], "out"),
    -180000,
  );
  assert.equal(wholePieces(item, "0.5", carton.size_id), false);
  assert.equal(wholePieces(item, "0.5"), true, "a line from before the sizes, 90 pieces");
  assert.equal(wholePieces({ ...item, sizes: undefined }, "0.333"), true);
});

test("an edited product takes its sizes along", () => {
  const { sizes, ...typed } = product;
  const edited = (currency: string) =>
    inventoryRecord(
      {
        ...inventoryChange(
          { ...typed, name: "Fresh eggs", currency, ...keptSizes(product as Product, currency) },
          eggs,
          1,
        ),
        revision: 1,
      },
      true,
    );
  const same = edited("AFN");
  assert.deepEqual(same.kind === "product" && same.sizes, sizes);
  // The price of a piece was in Afghanis. In dollars it would be another price.
  const dollars = edited("USD");
  assert.deepEqual(dollars.kind === "product" && dollars.sizes?.map((size) => size.price_minor), [
    undefined,
    undefined,
    undefined,
  ]);
  assert.deepEqual(keptSizes({ ...product, sizes: undefined } as Product, "AFN"), {});
});

const recorded = (change: InventoryChange, revision = 2) =>
  inventoryRecord({ ...change, revision }, true);

test("a correction counts in the unit that its form names, and its undo too", () => {
  const { item } = shown();
  const change = inventoryChange(
    correction(item, -1000, "2026-12-28", "Broken"),
    crypto.randomUUID(),
    0,
  );
  assert.equal(change.kind === "adjustment" && change.size, "carton");
  const broken = shown([recorded(change)]);
  assert.equal(onHand(broken.item), "0 piece");
  assert.equal(plain(changeText(broken.item, broken.movements[0], "en")), "− 1 carton");
  // One piece in the reader's direction, so the sign and the number stay beside each other.
  assert.equal(
    changeText(broken.item, broken.movements[0], "fa"),
    "\u2067−\u00a0\u20681\u00a0carton\u2069\u2069",
  );
  // Undoing it on the phone or here sends no quantity, and the server turns it round.
  const undo = recorded(
    {
      ...change,
      id: crypto.randomUUID(),
      delta_milli: 1000,
      mutation_id: crypto.randomUUID(),
    } as InventoryChange,
    3,
  );
  assert.equal(onHand(shown([recorded(change), undo]).item), "1 carton");
});

test("a product without sizes is sent and shown as before", () => {
  const rice = { ...product, unit: "kg", sizes: undefined, on_hand_milli: -1500 } as Product;
  assert.deepEqual(correction(rice, 500, "2026-12-28", "Count"), {
    kind: "adjustment",
    product_id: eggs,
    delta_milli: 500,
    date: "2026-12-28",
    note: "Count",
  });
  assert.equal(countText(rice, -1500, "fa"), "-1.5 kg");
  const line = { product_id: eggs, qty_milli: 1500, unit_minor: 100 };
  assert.deepEqual(savedDrafts([line]), [{ id: eggs, quantity: "1.5", price: "1" }]);
  assert.deepEqual(parseDrafts(savedDrafts([line])), [line]);
});

test("stock is told in the sizes of the product, in all three languages", () => {
  const { item } = shown();
  assert.equal(plain(countText(item, 215000, "en")), "1 carton, 1 tray, 5 piece");
  assert.equal(plain(countText(item, -60000, "en")), "Below zero 2 tray");
  assert.equal(plain(countText(item, -60000, "fa")), "زیر صفر 2 tray");
  assert.equal(plain(countText(item, 65000, "ps")), "2 tray، 5 piece");
});

const cart = (quantity = "2") => addPOSProduct(newPOSDraft("AFN"), shown().item, ["AFN"], quantity);
function sold(draft = cart()) {
  const { item } = shown();
  const result = preparePOS(draft, new Map([[eggs, item]]), ["AFN"], []);
  assert.ok("input" in result, JSON.stringify(result));
  return posSaleChange(result.input, []);
}

test("the checkout names the size, also in a cart from before the sizes", () => {
  const [line] = cart().items;
  assert.deepEqual([line.size, line.size_factor, line.price], ["carton", 180, "1800"]);
  assert.equal(cart("0.5").items.length, 0);

  const older = cart();
  const { size: _s, size_id: _i, size_factor: _f, costFactor: _c, ...unsized } = older.items[0];
  const next = addPOSProduct({ ...older, items: [unsized] }, shown().item, ["AFN"]);
  assert.deepEqual(
    next.items.map(({ quantity }) => quantity),
    ["3"],
  );
  const half = { ...older, items: [{ ...unsized, quantity: "0.333" }] };
  assert.deepEqual(preparePOS(half, new Map([[eggs, shown().item]]), ["AFN"], []), {
    error: "invalidItem",
    line: 1,
  });
});

test("an interrupted sale is sent again exactly as it was", () => {
  const change = sold();
  const kept = readPendingPOSCheckout({ getItem: () => JSON.stringify([change]) }, "sale");
  assert.deepEqual(kept, [JSON.parse(JSON.stringify(change))]);
  assert.deepEqual(
    kept?.[0].stock?.map(({ qty_milli, size, size_factor }) => [qty_milli, size, size_factor]),
    [[2000, "carton", 180]],
  );
});

type SavedBill = Parameters<typeof openBillForm>[0];
const bill = {
  ...sold({
    ...cart(),
    items: [{ ...cart().items[0], ...tray, price: "300" }],
  }),
  revision: 5,
  status: "saved",
} as SavedBill;

test("an edited, repeated or copied bill keeps its trays", () => {
  const form = openBillForm(bill);
  const read = readBillForm({ ...form, draft: { ...form.draft, date: "2026-12-27" } });
  assert.ok(read.input);
  const result = prepareWebBillEdit(bill, read.input);
  assert.ok(result.ok);
  const { stock, bill: edited } = result.edit.change;
  assert.deepEqual(
    stock?.map(({ size_id, size, size_factor }) => ({ size_id, size, size_factor })),
    [tray],
  );
  assert.equal(edited?.items[0].size_id, tray.size_id);

  const copy = newBillInput(bill, form);
  assert.ok("input" in copy);
  assert.deepEqual(copy.input.stock, bill.stock);

  const html = renderToStaticMarkup(
    <I18nProvider>
      <SaleSummary sale={bill} />
    </I18nProvider>,
  );
  assert.match(html, /Eggs \(tray\)/);
});

test("a deleted purchase or sale takes back what it moved", () => {
  assert.deepEqual(transactionChange(bill, null).stock, bill.stock);
});

test("the price of a line follows its own size", () => {
  const { item } = shown();
  assert.equal(suggestedPrice(item, "out", "AFN", {}, tray.size_id), "300");
  assert.equal(suggestedPrice(item, "out", "AFN", {}, piece.size_id), "11");
  assert.equal(suggestedPrice(item, "in", "AFN", {}), "1620");
});

test("work from an old page says what to do about its lost size", () => {
  for (const lang of ["en", "fa", "ps"] as const) {
    const text = refusalText("size_conflict", lang, "records");
    assert.ok(text);
    assert.notEqual(text, refusalText("inventory_conflict", lang, "records"));
  }
});
