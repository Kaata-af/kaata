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
import { compileUI, deferred, jsx, nodes, uiHooks } from "./ui-fixture";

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
const plain = (text: string) => text.replace(/[\u2066-\u2069]/g, "");
assert.match(plain(values.subtitle), /Not counted: 1 product with no purchase cost/);
assert.match(plain(values.subtitle), /Not counted: 1 product below zero/);
assert.deepEqual(values.rows.find(([key]) => key.startsWith(product.name))?.slice(1), [
  "8 kg",
  "180 AFN",
  "1,440 AFN",
]);
assert.ok(values.rows.some((row) => row[1] === "-0.5 kg" && row[3] === "—"));
// Where nothing is known there is no sum, and no dash that explains nothing.
assert.deepEqual(buildInventoryReport({ ...input, kind: "value", products: [unknown] }).totals, []);
assert.equal(
  buildInventoryReport({ ...input, kind: "value", products: [{ ...carton, cost_minor: 18000 }] })
    .rows[0][1],
  "1 carton + 177 piece",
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
assert.doesNotMatch(JSON.stringify(prices), /Private category|180|8 kg|1,440|Archive/i);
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
  outgoing.rows.map((row) => row.slice(1)),
  [
    ["21 Mar 2026", "Stock adjustment", "1.2 kg", "—", "—"],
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
assert.deepEqual(scoped.totals, ["Quantity   2.7 kg", "Subtotal   1.13 USD"]);
const unpriced = buildInventoryReport({
  ...input,
  products: [product],
  movements: movements.filter((row) => row.kind === "adjustment"),
  kind: "out",
});
assert.deepEqual(unpriced.totals, ["Quantity   1.2 kg"]);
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
  const hooks = uiHooks();
  const c = inventoryReportCopy[locale];
  const { InventoryReport } = compileUI("../../components/InventoryReport", {
    react: hooks.react,
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "react-native": {
      FlatList: "FlatList",
      Keyboard: { dismiss() {} },
      StyleSheet: { create: (styles: any) => styles },
      Text: "Text",
      View: "View",
    },
    "../lib/calendar": { useCalendar: () => "gregorian" },
    "../lib/colors": { colors: {} },
    "../lib/direction": {
      useIsRTL: () => locale !== "en",
      rowDir: (rtl: boolean) => ({ rtl }),
      textDir: (rtl: boolean) => ({ rtl }),
      ...require("../bidi"),
    },
    "../lib/i18n": { getLocale: () => locale },
    "../lib/inventory-copy": require("../inventory-copy"),
    "../lib/inventory-report": require("../inventory-report"),
    "../lib/inventory-view": require("../inventory-view"),
    "../lib/inventory-report-copy": require("../inventory-report-copy"),
    "../lib/tally-date-filter": require("../tally-date-filter"),
    "../lib/tokens": { space: {}, typography: {} },
    "./Button": { Button: "Button" },
    "./InventoryControls": { inventoryStyles: {}, ProductSearch: "ProductSearch" },
    "./PageSheet": { SheetFlatList: "FlatList" },
    "./ProtectedModal": { ProtectedModal: "ProtectedModal" },
    "./SettingsScreen": { ScreenHeader: "ScreenHeader" },
    "./SheetBackdrop": { useSheetMotionPreference: () => true },
    "./SheetSurface": { SheetSurface: "SheetSurface" },
    "./TransactionDates": { TransactionDates: "TransactionDates" },
  });
  const jobs: { doc: InventoryReportDocument; action: string }[] = [];
  const failure = deferred<void>();
  let closed = false;
  const onExport = (doc: InventoryReportDocument, action: string) => {
    jobs.push({ doc, action });
    if (jobs.length === 1) return failure.promise;
  };
  const render = () =>
    hooks.render(() =>
      InventoryReport({
        kind: "out",
        products: input.products,
        movements,
        close: () => {
          closed = true;
        },
        onExport,
        children: jsx("Upgrade", {}),
      }),
    );
  const find = (type: string) => nodes(hooks.tree).find((n) => n.type === type)!.props;
  const header = (type: string) =>
    nodes(find("FlatList").ListHeaderComponent).find((n) => n.type === type)!.props;
  const action = (label: string) =>
    nodes(hooks.tree).find((n) => n.type === "Button" && n.props.label === label)!.props;
  render();
  assert.equal(find("ScreenHeader").title, c.out);
  assert.equal(find("ProtectedModal").sheet, "dismissible");
  assert.equal(find("ScreenHeader").isRTL, locale !== "en");
  assert.ok(find("Upgrade"));
  assert.equal(find("FlatList").data.length, 3);
  const oldPress = action(c.pdf).onPress;
  header("ProductSearch").set("absent");
  render();
  assert.ok(action(c.print).disabled && action(c.pdf).disabled);
  await oldPress();
  assert.equal(jobs.length, 0);
  header("ProductSearch").set("T-15");
  header("TransactionDates").onChange(dateRangeBetween(day, day));
  render();
  const list = find("FlatList");
  assert.equal(list.data.length, 1);
  assert.ok(
    nodes(list.renderItem({ item: list.data[0] })).some((n) =>
      String(n.props.children).includes("1.13 USD"),
    ),
  );
  const run = action(c.pdf).onPress();
  await action(c.print).onPress();
  render();
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].action, "pdf");
  assert.deepEqual(jobs[0].doc.rows, list.data);
  assert.ok(action(c.pdf).loading && action(c.print).disabled);
  assert.equal(find("ProtectedModal").sheet, "locked");
  find("ProtectedModal").onRequestClose();
  assert.ok(!closed);
  failure.reject(new Error("lost access"));
  await run;
  render();
  assert.ok(nodes(hooks.tree).some((n) => n.props.children === c.failed));
  assert.equal(find("ProtectedModal").sheet, "dismissible");
  await action(c.print).onPress();
  render();
  assert.equal(jobs[1].action, "print");
  assert.ok(!nodes(hooks.tree).some((n) => n.props.children === c.failed));
  find("ScreenHeader").onBack();
  assert.ok(closed);
  hooks.unmount();
  await oldPress();
  assert.equal(jobs.length, 2);
}

async function main() {
  for (const locale of ["en", "fa", "ps"] as const) await ui(locale);
  console.log(
    "PASS inventory reports: valuation, price privacy, stock movements, date boundaries, localized export and retry.",
  );
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
