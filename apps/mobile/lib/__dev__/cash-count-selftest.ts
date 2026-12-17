import assert from "node:assert/strict";
import { type CashDay, deriveCashBook } from "../cash-book-model";
import { cashChange, parseCount, previewCount, sameCountBasis } from "../cash-count";
import { cashCopy } from "../cash-copy";
import { transactionCopy } from "../transaction-copy";
import { compileUI, deferred, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";

const base: CashDay = {
  ...deriveCashBook(
    "AFN",
    "2026-12-17",
    ["AFN"],
    ["AFN"],
    { owner: "local", canCreate: true, canEdit: true },
    [],
    [],
    [],
    false,
  ).day,
  income: 240000n,
  received: 160000n,
  spent: 44000n,
  lent: 200000n,
};
assert.equal(cashChange(base), 156000n);
assert.deepEqual(previewCount(base, 500000, 651000), {
  net: 156000n,
  expected: 656000n,
  difference: -5000n,
  inferred: null,
});
assert.equal(previewCount(base, 500000, 670000).difference, 14000n);
assert.equal(previewCount(base, 500000, 656000).difference, 0n);
assert.equal(previewCount(base, 0, 0).difference, -156000n);
assert.deepEqual(previewCount(base, null, 656000), {
  net: 156000n,
  expected: null,
  difference: null,
  inferred: 500000n,
});
assert.equal(previewCount(base, null, 0).inferred, -156000n);
assert.equal(
  previewCount({ ...base, noBaseline: false, carry: 450000n }, null, 656000).difference,
  50000n,
);
assert.equal(
  previewCount({ ...base, noBaseline: false, carry: 450000n }, 0, 656000).expected,
  156000n,
);
assert.equal(previewCount({ ...base, carry: 123n }, null, 656000).inferred, 500000n);
assert.equal(
  previewCount({ ...base, received: 9007199254740993n }, 0, 0).difference,
  -9007199254736993n,
);
assert.equal(sameCountBasis(base, { ...base, income: 1n }), false);
assert.equal(sameCountBasis(base, { ...base, token: "newer" }), false);
for (const value of ["0", "۰", "٠٫٠٠", ".00", "0,0"]) assert.equal(parseCount(value), 0);
assert.equal(parseCount("   "), null);
assert.equal(parseCount("٢٩٫٥٠"), 2950);
assert.equal(parseCount("۰٫۲۹"), 29);
assert.equal(parseCount("9999999999.99"), 999999999999);
for (const bad of ["-1", "-0", "1e2", "1.001", "00.000", "0,000", "10000000000", "NaN", "x"])
  assert.equal(parseCount(bad), undefined);

async function checkModal(locale: keyof typeof cashCopy) {
  const hooks = uiHooks();
  const rtl = locale !== "en",
    c = cashCopy[locale];
  const runtime = {
    react: hooks.react,
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "react-native": {
      Keyboard: { dismiss() {} },
      KeyboardAvoidingView: "Avoid",
      Platform: { OS: "android" },
      ScrollView: "Scroll",
      Text: "Text",
      View: "View",
      StyleSheet: { create: (s: unknown) => s },
    },
    "../lib/cash-copy": { cashCopy },
    "../lib/cash-count": require("../cash-count"),
    "../lib/transaction-view": require("../transaction-view"),
    "../lib/transaction-copy": { transactionCopy },
    "../lib/money": require("../money"),
    "../lib/colors": require("../colors"),
    "../lib/direction": {
      useIsRTL: () => rtl,
      textDir: () => ({}),
      rowDir: () => ({}),
      ltrIsolate: String,
    },
    "../lib/format": { formatDate: String },
    "../lib/i18n": { getLocale: () => locale, t: String },
    "../lib/tokens": { space: {}, typography: {} },
    "./Button": { Button: "Button" },
    "./FormField": { FormField: "Input", LTR_INPUT: {} },
    "./ProtectedModal": { ProtectedModal: "Modal" },
    "./SettingsScreen": { ScreenHeader: "Header" },
    "./SheetSurface": { SheetSurface: "Surface" },
    "./SheetBackdrop": { useSheetMotionPreference: () => true },
  };
  const { CashCount } = compileUI("../../components/CashCount", runtime);
  const pending = deferred<void>();
  let closed = 0;
  const saves: unknown[][] = [];
  let day = { ...base };
  const view = () =>
    hooks.render(() =>
      CashCount({
        day,
        currency: "AFN",
        warning: false,
        firstField: "counted",
        close: () => closed++,
        save: async (...args: unknown[]) => {
          saves.push(args);
          await pending.promise;
        },
      }),
    );
  const button = (label: string) =>
    nodes(hooks.tree).find((n) => n.type === "Button" && n.props.label === label)!.props;
  const field = (label: string) =>
    nodes(hooks.tree).find((n) => n.type === "Input" && n.props.label === label)!.props;
  view();
  assert.equal(button("entry.save").disabled, true);
  field(c.counted).onChangeText("۶۵۶۰");
  view();
  assert.ok(button(c.useOpening));
  assert.equal(field(c.opening).value, "", "reverse calculation must be opt-in");
  button(c.useOpening).onPress();
  view();
  assert.equal(field(c.opening).value, "5000");
  field(c.counted).onChangeText("-10");
  view();
  assert.equal(button("entry.save").disabled, true);
  field(c.counted).onChangeText("6510");
  view();
  const initial = day;
  day = { ...initial, lent: 0n };
  view();
  assert.equal(button("entry.save").disabled, true);
  await button("entry.save").onPress();
  assert.equal(saves.length, 0);
  day = initial;
  view();
  const save = button("entry.save").onPress;
  const work = save();
  void save();
  assert.deepEqual(saves, [[500000, 651000, initial]]);
  assert.equal(closed, 0);
  pending.resolve();
  await work;
  await settleUI();
  assert.equal(closed, 1);
  hooks.unmount();
}
async function main() {
  for (const locale of ["en", "fa", "ps"] as const) await checkModal(locale);
  console.log("Cash counts passed for opening, carry, actual, inferred opening and safe edits.");
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
