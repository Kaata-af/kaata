import assert from "node:assert/strict";
import { ltrIsolate } from "../bidi";
import type { BillRow } from "../bill-book";
import { billBookCopy } from "../bill-book-copy";
import * as transactions from "../transaction-view";
import { compileUI, flattenStyle, jsx, nodes, uiHooks } from "./ui-fixture";

function sale(currency: string, total: number, paid: number): BillRow {
  return {
    id: "bill",
    mutation_id: "mutation",
    revision: 1,
    deleted: false,
    status: "saved",
    kind: "sale",
    amount_minor: total,
    currency,
    date: "2026-03-04",
    category: "",
    note: "",
    bill: {
      customer: "",
      items: [{ name: "Tea", qty_milli: 1000, unit_minor: total }],
      discount_minor: 0,
      paid_minor: paid,
    },
  };
}

const deferred: BillRow = {
  ...sale("EUR", 800, 400),
  status: "pending",
  posting: {
    type: "entry_created",
    deferred: true,
    entry: "debt",
    relationship: "customer",
    recorded: 1,
    hlc: { pms: 1, l: 0, did: "device" },
  },
};
const excluded: BillRow[] = [
  deferred,
  { ...sale("EUR", 800, 800), deleted: true },
  { ...sale("EUR", 800, 400), status: "blocked" },
];
const bills: BillRow[] = [
  ...excluded,
  sale("AFN", 100000, 97500),
  { ...sale("USD", 109, 109), status: "pending" },
  { ...sale("EUR", 900, 800), status: "conflict", server: sale("AFN", 225, 100) },
  { ...deferred, server: sale("USD", 201, 200) },
];

for (const locale of ["en", "fa", "ps"] as const) {
  const hooks = uiHooks();
  const rtl = locale !== "en";
  const { BillListHeader } = compileUI("../../components/BillListHeader", {
    react: hooks.react,
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "react-native": { Text: "Text", View: "View", StyleSheet: { create: (s: unknown) => s } },
    "../lib/i18n": { getLocale: () => locale },
    "../lib/direction": {
      useIsRTL: () => rtl,
      rowDir: (reverse: boolean) => ({ flexDirection: reverse ? "row-reverse" : "row" }),
      textDir: () => ({}),
      ltrIsolate,
    },
    "../lib/bill-book-copy": { billBookCopy },
    "../lib/colors": { colors: {} },
    "../lib/tokens": { space: {}, typography: {} },
    "../lib/transaction-view": transactions,
  });
  const render = (rows: BillRow[]) =>
    hooks.render(() => jsx("Probe", { children: BillListHeader({ bills: rows }) })).props.children;
  assert.equal(render([]), null);
  assert.equal(render(excluded), null);
  const rows = nodes(render(bills)).filter((node) => node.props.accessible);
  assert.deepEqual(
    rows.map((row) => row.props.testID),
    ["bill-summary-AFN", "bill-summary-USD"],
  );
  const copy = billBookCopy[locale];
  for (const row of rows) {
    assert.equal(flattenStyle(row.props.style).flexDirection, rtl ? "row-reverse" : "row");
    for (const label of [copy.total, copy.paid, copy.due])
      assert.ok(row.props.accessibilityLabel.includes(label));
  }
  const text = (row: unknown) =>
    nodes(row)
      .filter((node) => node.type === "Text")
      .map((node) => node.props.children);
  assert.deepEqual(text(rows[0]), ["AFN", "1,002.25", "976", "26.25"].map(ltrIsolate));
  assert.deepEqual(text(rows[1]), ["USD", "3.10", "3.09", "0.01"].map(ltrIsolate));
  const filtered = render([bills[3]]);
  assert.ok(!text(filtered).includes(ltrIsolate("USD")));
  const bulk = render(Array(9999).fill(sale("USD", 999_999_999_999, 1)));
  assert.deepEqual(
    text(bulk).slice(-3),
    ["99,989,999,999,900.01", "99.99", "99,989,999,999,800.02"].map(ltrIsolate),
  );
  hooks.unmount();
}
console.log("Bill list totals passed for posted sales, currencies, precision and RTL.");
