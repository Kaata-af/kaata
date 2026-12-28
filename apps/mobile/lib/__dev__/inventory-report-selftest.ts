import assert from "node:assert/strict";
import { inventoryView, type Product, type Movement } from "../inventory-model";
import { inventoryPreview } from "../inventory-preview";
import {
  buildInventoryReport,
  inventoryValues,
  type InventoryReportDocument,
} from "../inventory-report";
import { inventoryReportCopy } from "../inventory-report-copy";
import { dateRangeBetween, datePresetRange } from "../tally-date-filter";
import { transactionTime } from "../transaction-view";
import { stockCopy } from "../stock-copy";
import { stockText } from "../stock-text";
import { linesIn } from "./bill-fixture";
import { stockApp, stockOf, stockWorld } from "./stock-fixture";
import { deferred, nodes, settleUI } from "./ui-fixture";
import { element } from "./app-tree";

const product: Product = {
  ...inventoryPreview("en").products[0],
  id: "tea",
  name: "چای",
  sku: "T-15",
  category: "Private category",
  unit: "kg",
  currency: "AFN",
  cost_minor: 18000,
  price_minor: 30000,
  opening_milli: 10000,
  on_hand_milli: 8000,
  archived: false,
};
const archived = { ...product, id: "old", sku: "", name: "Archive", archived: true };
const unknown = { ...product, id: "blank", name: "Unpriced", cost_minor: 0, price_minor: 0 };
const negative = { ...product, id: "negative", name: "Negative", on_hand_milli: -500 };
const other = {
  ...product,
  id: "usd",
  name: "Sugar",
  currency: "USD",
  cost_minor: 75,
  on_hand_milli: 1500,
};
const empty = { ...unknown, id: "empty", on_hand_milli: 0 };

assert.deepEqual(inventoryValues([other, product, archived]), [
  { currency: "AFN", valueMinor: 144000, incomplete: false },
  { currency: "USD", valueMinor: 113, incomplete: false },
]);
assert.deepEqual(inventoryValues([archived]), []);
assert.deepEqual(inventoryValues([empty]), [{ currency: "AFN", valueMinor: 0, incomplete: false }]);
for (const missing of [unknown, negative]) {
  assert.deepEqual(inventoryValues([missing, empty]), [
    { currency: "AFN", valueMinor: null, incomplete: true },
  ]);
  assert.deepEqual(inventoryValues([missing, product]), [
    { currency: "AFN", valueMinor: 144000, incomplete: true },
  ]);
}
const input = {
  products: [product, archived],
  movements: [] as Movement[],
  locale: "en",
  query: "",
  calendar: "gregorian",
  range: null,
} as const;
const carton = {
  ...product,
  unit: "carton",
  on_hand_milli: 357000,
  sizes: [
    { id: "piece", name: "piece", factor: 1, price_minor: 200 },
    { id: "carton", name: "carton", factor: 180 },
  ],
};
assert.deepEqual(inventoryValues([carton]), [
  { currency: "AFN", valueMinor: 35700, incomplete: false },
]);
assert.deepEqual(
  buildInventoryReport({ ...input, kind: "prices", products: [carton] }).rows.map((row) =>
    row.slice(2),
  ),
  [
    ["piece", "2 AFN"],
    ["carton", "300 AFN"],
  ],
);
const values = buildInventoryReport({
  ...input,
  kind: "value",
  products: [archived, unknown, negative, product, other],
});
assert.equal(values.rows.length, 4);
assert.deepEqual(values.totals, ["Total   1,440 AFN", "Total   1.13 USD"]);
// It says how many are missing from the sum, and why.
const plain = (text: string) => text.replace(/[\u200e\u200f\u2066-\u2069]/g, "");
const clean = (text: string) => plain(text).replace(/\u00a0/g, " ");
assert.match(plain(values.subtitle), /Not counted: 1 product with no purchase cost/);
assert.match(plain(values.subtitle), /Not counted: 1 product below zero/);
assert.deepEqual(
  values.rows
    .find(([key]) => key.startsWith(product.name))
    ?.slice(1)
    .map(clean),
  ["8 kg", "180 AFN", "1,440 AFN"],
);
assert.ok(values.rows.some((row) => plain(row[1]) === "Below zero 0.5\u00a0kg" && row[3] === "—"));
// Where nothing is known there is no sum, and no dash that explains nothing.
assert.deepEqual(buildInventoryReport({ ...input, kind: "value", products: [unknown] }).totals, []);
assert.equal(
  plain(
    buildInventoryReport({
      ...input,
      kind: "value",
      products: [{ ...carton, cost_minor: 18000 }],
    }).rows[0][1],
  ),
  "1\u00a0carton, 177\u00a0pieces",
);
// Units in two scripts. Each number stays with its own unit, and the whole reads in the
// language of the report: «2 کارتن، 1 tray، 5 دانه» became «2 کارتن + 5 1 tray + دانه».
{
  const mixed = {
    ...product,
    unit: "کارتن",
    on_hand_milli: 395000,
    sizes: [
      { id: "1", name: "دانه", factor: 1 },
      { id: "2", name: "tray", factor: 30 },
      { id: "3", name: "کارتن", factor: 180 },
    ],
  };
  const moved = [
    {
      id: "m1",
      product_id: mixed.id,
      kind: "sale",
      date: "2026-01-02",
      delta_milli: -395000,
      note: "",
      status: "saved",
    },
  ] as Movement[];
  for (const locale of ["fa", "ps", "en"] as const) {
    const all = { ...input, locale, products: [mixed], movements: moved };
    const said = stockText(locale, mixed, 395000);
    assert.equal(buildInventoryReport({ ...all, kind: "value" }).rows[0][1], said);
    const out = buildInventoryReport({ ...all, kind: "out" });
    assert.equal(out.rows[0][3], said);
    assert.equal(out.totals[0].split("   ")[1], said);
    assert.ok(said.startsWith(locale === "en" ? "\u200e" : "\u200f"), "it has a direction");
  }
  const said = stockText("fa", mixed, 395000);
  for (const part of [
    "\u200f2\u00a0کارتن\u200f",
    "\u20661\u00a0tray\u2069",
    "\u200f5\u00a0دانه\u200f",
  ])
    assert.ok(said.includes(part), part);
}
// A cost that nobody wrote is a dash, not "— / carton".
assert.deepEqual(
  [18000, 0].map(
    (cost_minor) =>
      buildInventoryReport({ ...input, kind: "value", products: [{ ...carton, cost_minor }] })
        .rows[0][2],
  ),
  ["180 AFN / carton", "—"],
);
const large = { ...product, on_hand_milli: 999999500, cost_minor: 999999999999 };
assert.deepEqual(inventoryValues([large]), [
  { currency: "AFN", valueMinor: null, incomplete: true },
]);
assert.deepEqual(buildInventoryReport({ ...input, kind: "value", products: [large] }).totals, [
  "Total   9,999,994,999,990,000.01 AFN",
]);

const prices = buildInventoryReport({ ...input, kind: "prices", query: "private category" });
assert.deepEqual(prices.rows, [[product.name, product.sku, product.unit, "300 AFN"]]);
assert.deepEqual(prices.totals, []);
assert.doesNotMatch(JSON.stringify(prices), /Private category|180|8.kg|1,440|Archive/i);
for (const status of ["conflict", "blocked", "pending"] as const) {
  const products = [{ ...product, status }];
  const list = buildInventoryReport({ ...input, kind: "prices", products });
  assert.equal(list.rows.length, status === "pending" ? 1 : 0);
  assert.ok(!list.subtitle.includes(inventoryReportCopy.en.withheld));
  const value = buildInventoryReport({ ...input, kind: "value", products });
  assert.equal(value.subtitle.includes(inventoryReportCopy.en.review), status !== "pending");
}
assert.equal(
  buildInventoryReport({ ...input, kind: "prices", products: [unknown] }).rows[0][3],
  "—",
);

const base = {
  id: "sale",
  mutation_id: "mutation",
  revision: 1,
  deleted: false,
  currency: "USD",
  date: "2026-03-20",
  amount_minor: 113,
  note: "Private note",
  category: "",
  stock: [{ product_id: product.id, qty_milli: 1500, unit_minor: 75 }],
};
const { movements } = inventoryView(
  [product, archived],
  [
    { ...base, kind: "sale" },
    { ...base, kind: "purchase", id: "buy" },
    { ...base, kind: "sale", id: "delete", deleted: true },
    {
      ...base,
      kind: "sale",
      id: "archive",
      date: "2026-03-19",
      currency: "AFN",
      stock: [{ ...base.stock[0], product_id: archived.id }],
    },
  ],
);
movements.push({
  kind: "adjustment",
  id: "adjust",
  product_id: product.id,
  date: "2026-03-21",
  delta_milli: -1200,
  note: "Count",
  status: "saved",
});
const outgoing = buildInventoryReport({ ...input, movements, kind: "out" });
assert.equal(outgoing.rows.length, 3);
assert.deepEqual(
  outgoing.rows.map((row) => row.slice(1).map(clean)),
  [
    ["21 Mar 2026", "Stock correction", "1.2 kg", "—", "—"],
    ["20 Mar 2026", "Sale", "1.5 kg", "0.75 USD", "1.13 USD"],
    ["19 Mar 2026", "Sale", "1.5 kg", "0.75 AFN", "1.13 AFN"],
  ],
);
assert.deepEqual(outgoing.totals, ["Subtotal   1.13 AFN", "Subtotal   1.13 USD"]);
assert.ok(outgoing.subtitle.includes(inventoryReportCopy.en.unpriced));
assert.ok(!JSON.stringify(outgoing).includes(base.note));
assert.equal(
  buildInventoryReport({ ...input, movements, kind: "in" }).rows.length,
  1,
  "opening is not a purchase",
);
const day = transactionTime(base.date);
const custom = dateRangeBetween(day, transactionTime("2026-03-21"));
const scoped = buildInventoryReport({
  ...input,
  movements,
  kind: "out",
  range: custom,
  query: "T-۱۵",
});
assert.equal(scoped.rows.length, 2);
assert.deepEqual(scoped.totals.map(clean), ["Quantity   2.7 kg", "Subtotal   1.13 USD"]);
const unpriced = buildInventoryReport({
  ...input,
  products: [product],
  movements: movements.filter((row) => row.kind === "adjustment"),
  kind: "out",
});
assert.deepEqual(unpriced.totals.map(clean), ["Quantity   1.2 kg"]);
assert.ok(unpriced.subtitle.includes(inventoryReportCopy.en.unpriced));
const month = datePresetRange("month", day, "jalali");
const solar = buildInventoryReport({
  ...input,
  movements,
  kind: "out",
  range: month,
  products: [product],
  calendar: "jalali",
  locale: "fa",
});
assert.ok(solar.subtitle.includes(product.name));
assert.equal(solar.rows.length, 1, "Solar Hijri month excludes the following year's first day");
assert.ok(solar.rows[0][1].includes("حوت"));

async function ui(locale: "en" | "fa" | "ps") {
  const c = inventoryReportCopy[locale];
  const words = stockCopy[locale];
  const world = stockWorld("shop");
  const { ui: tree, load } = stockApp(locale, world, stockOf(world, []));
  const { ReportSheet } = load("components/inventory/ReportSheet");
  const jobs: { doc: InventoryReportDocument; action: string }[] = [];
  const missing: [string, string][] = [];
  const failure = deferred<void>();
  const state: Record<string, unknown> = {
    kind: "out",
    kinds: ["value", "prices", "in", "out"],
    singleProduct: false,
    products: input.products,
    movements,
    closed: false,
    close: () => (state.closed = true),
    onKind: (kind: string) => (state.kind = kind),
    onExport: (doc: InventoryReportDocument, action: string) => {
      jobs.push({ doc, action });
      if (jobs.length === 1) return failure.promise;
    },
    onMissing: (row: Product, what: string) => missing.push([row.id, what]),
    children: element("Upgrade", {}),
  };
  const render = () => void tree.render(() => element(ReportSheet, state));
  const all = (type: string) => nodes(tree.tree).filter((node) => node.type === type);
  const find = (type: string) => all(type)[0]?.props;
  const action = (label: string) => all("Button").find((n) => n.props.label === label)!.props;
  const lines = () => linesIn(tree.tree);
  const search = (text: string) => {
    find("TextInput").onChangeText(text);
    render();
  };
  render();
  // Of one product the quantities add up. Only the money beside them runs left to right.
  Object.assign(state, { products: [product], singleProduct: true });
  render();
  const doc = buildInventoryReport({
    ...input,
    products: [product],
    movements,
    kind: "out",
    locale,
  });
  const amounts = doc.totals.map((total) => total.split("   ")[1]);
  assert.ok(amounts.length > 1);
  assert.deepEqual(
    all("Text")
      .map((node) => node.props.children)
      .filter((text) => typeof text === "string" && amounts.some((amount) => text.includes(amount)))
      .slice(0, amounts.length),
    amounts.map((amount, i) => (i ? `\u2066${amount}\u2069` : amount)),
  );
  Object.assign(state, { products: input.products, singleProduct: false });
  render();
  assert.equal(find("ScreenHeader").title, c.out);
  assert.equal(find("ProtectedModal").sheet, "dismissible");
  assert.equal(find("ScreenHeader").isRTL, locale !== "en");
  assert.ok(find("Upgrade"), "What opens over a report belongs to it");
  assert.equal(find("FlatList").data.length, 3);
  const oldPress = action(c.pdf).onPress;
  search("absent");
  assert.ok(action(c.print).disabled && action(c.pdf).disabled);
  await oldPress();
  assert.equal(jobs.length, 0);
  search("T-15");
  find("TransactionDates").onChange(dateRangeBetween(day, day));
  render();
  assert.equal(find("FlatList").data.length, 1);
  assert.ok(lines().includes("1.13 USD"));
  const run = action(c.pdf).onPress();
  await action(c.print).onPress();
  render();
  assert.deepEqual(
    jobs.map((job) => [job.action, job.doc.rows]),
    [["pdf", find("FlatList").data.map((entry: { cells: string[] }) => entry.cells)]],
    "The paper has what the screen has",
  );
  assert.ok(action(c.pdf).loading && action(c.print).disabled);
  assert.equal(find("ProtectedModal").sheet, "locked");
  find("ProtectedModal").onRequestClose();
  assert.equal(state.closed, false);
  failure.reject(new Error("lost access"));
  await run;
  await settleUI();
  render();
  assert.ok(lines().includes(c.failed));
  assert.equal(find("ProtectedModal").sheet, "dismissible");
  await action(c.print).onPress();
  render();
  assert.equal(jobs[1].action, "print");
  assert.ok(!lines().includes(c.failed));

  // The value page names every product that the sum leaves out, and leads to the gap.
  Object.assign(state, { products: [archived, unknown, negative, product] });
  search("");
  const chip = all("Pressable").find((n) => n.props.testID === "inventory-report-value")!;
  chip.props.onPress();
  render();
  assert.deepEqual(
    find("FlatList").data.map((entry: { title?: string; product?: Product }) =>
      entry.product ? entry.product.id : entry.title,
    ),
    [words.noCostTitle, unknown.id, words.belowZero, negative.id, words.inTotal, product.id],
  );
  assert.ok(lines().includes("1,440 AFN"));
  assert.ok(!lines().includes("—"), "Never a dash that explains nothing");
  for (const { props } of all("Pressable"))
    if (!props.testID && props.onPress && !props.disabled) props.onPress();
  assert.deepEqual(missing, [
    [unknown.id, "cost"],
    [negative.id, "stock"],
  ]);
  Object.assign(state, { products: [unknown], onMissing: undefined });
  render();
  assert.ok(lines().includes(words.valueNone));
  assert.ok(all("Pressable").every(({ props }) => props.testID || props.disabled));

  find("ScreenHeader").onBack();
  assert.equal(state.closed, true);
  tree.unmount();
  await oldPress();
  assert.equal(jobs.length, 2);
  assert.equal(tree.lateWrites, 0);
}

async function main() {
  for (const locale of ["en", "fa", "ps"] as const) await ui(locale);
  console.log(
    "PASS inventory reports: valuation, price privacy, stock movements, date boundaries, localized export and retry, and the value page with what is missing.",
  );
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
