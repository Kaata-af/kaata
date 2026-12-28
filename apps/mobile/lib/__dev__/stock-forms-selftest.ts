// Buying and correcting in the new Inventory: in sizes, without asking twice, and
// never against a product that somebody else changed meanwhile.
import assert from "node:assert/strict";
import { groupedQuantity, inventoryView, parseQuantity } from "../inventory-model";
import type { AdjustmentInput, InventoryRow, Product } from "../inventory-model";
import { stockCopy } from "../stock-copy";
import { countsNow, prepareCorrection, stepQuantity } from "../stock-correct";
import { balanceText, commaText, say } from "../stock-text";
import type { TransactionInput } from "../transaction-model";
import { transactionDay } from "../transaction-date";
import type { Sale } from "../use-sale";
import { element } from "./app-tree";
import { linesIn } from "./bill-fixture";
import { plain } from "./edit-words-fixture";
import { stockApp, stockOf, stockWorld } from "./stock-fixture";
import { compileUI, deferred, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const oil: Product = {
  kind: "product",
  id: id(1),
  mutation_id: id(2),
  revision: 3,
  status: "saved",
  name: "روغن",
  sku: "",
  unit: "کیلو",
  category: "خوراکی",
  currency: "AFN",
  price_minor: 12000,
  cost_minor: 10000,
  opening_milli: 5000,
  low_milli: 0,
  archived: false,
  on_hand_milli: 5500,
};
const [piece, tray, carton] = [id(11), id(12), id(13)];
const eggs: Product = {
  ...oil,
  id: id(3),
  name: "تخم مرغ",
  unit: "کارتن",
  cost_minor: 162000,
  on_hand_milli: 395000,
  sizes: [
    { id: piece, name: "دانه", factor: 1 },
    { id: tray, name: "پتنوس", factor: 30 },
    { id: carton, name: "کارتن", factor: 180 },
    { id: id(14), name: "بکس", factor: 60, retired: true },
  ],
};

// What a count means
assert.deepEqual(countsNow(oil), { "": "5.5" });
assert.deepEqual(countsNow(eggs), { [carton]: "2", [tray]: "1", [piece]: "5" });
assert.deepEqual(countsNow({ ...eggs, on_hand_milli: -4000 }), {
  [carton]: "0",
  [tray]: "0",
  [piece]: "0",
});
const count = (product: Product, counts: Record<string, string>) =>
  prepareCorrection(product, { way: "count", counts, quantity: "1" });
assert.deepEqual(count(oil, { "": "5.5" }), { after: 5500 }, "the same count changes nothing");
assert.deepEqual(count(oil, { "": "4.25" }), { after: 4250, change: { delta_milli: -1250 } });
assert.deepEqual(count(oil, { "": "" }).change, { delta_milli: -5500 }, "nothing left is a count");
assert.equal(count(oil, { "": "4.12345" }).after, null);
assert.deepEqual(count(eggs, { [carton]: "2", [tray]: "", [piece]: "31" }), {
  after: 391000,
  change: { delta_milli: -4000, size_id: piece, size: "دانه", size_factor: 1 },
});
assert.equal(count(eggs, { [carton]: "0.5" }).after, null, "half a carton is a number of trays");
assert.deepEqual(
  count({ ...eggs, on_hand_milli: -4000 }, countsNow({ ...eggs, on_hand_milli: -4000 })).change,
  { delta_milli: 4000, size_id: piece, size: "دانه", size_factor: 1 },
  "a product below zero can be put at nothing",
);
assert.deepEqual(
  prepareCorrection(eggs, { way: "less", counts: {}, sizeId: tray, quantity: "2" }),
  {
    after: 335000,
    change: { delta_milli: -2000, size_id: tray, size: "پتنوس", size_factor: 30 },
  },
);
assert.deepEqual(prepareCorrection(oil, { way: "more", counts: {}, quantity: "۱٫۵" }), {
  after: 7000,
  change: { delta_milli: 1500 },
});
assert.equal(prepareCorrection(oil, { way: "less", counts: {}, quantity: "0" }).change, undefined);
assert.equal(stepQuantity("1", -1, 1000), "1");
assert.equal(stepQuantity("0.5", -1), "0");
assert.equal(stepQuantity("0.5", 1), "1.5");
assert.equal(stepQuantity("999999", 1), "999999");

// Without a field nobody was asked, so it is never nothing. Three sizes came to a product
// while "2" was typed for its cartons: saving that would have emptied the shelf.
assert.deepEqual(count(eggs, { "": "2" }), { after: null });
assert.deepEqual(count(eggs, { [carton]: "2", [piece]: "5" }), { after: null });
assert.equal(count(oil, {}).after, null);

// «1,250» is a thousand everywhere in Kaata. It was read as 1.25.
for (const [typed, number] of [
  ["1,250", "1250"],
  ["۱,۲۵۰", "1250"],
  ["12,500", "12500"],
  ["1,250,000", "1250000"],
  ["1,250.5", "1250.5"],
  ["۱٬۲۵۰٫۵", "1250.5"],
]) {
  assert.equal(parseQuantity(typed), null, typed);
  assert.equal(groupedQuantity(typed), number, typed);
  assert.equal(commaText("en", typed), say("en", "withoutComma", { number }));
  for (const by of [1, -1] as const) assert.equal(stepQuantity(typed, by), typed, "never 1");
}
for (const [typed, milli] of [
  ["1,5", 1500],
  ["0,250", 250],
  ["1.250", 1250],
  ["۱٫۲۵۰", 1250],
  ["1250,500", 1250500],
  ["1,25", 1250],
  ["1250", 1250000],
] as const) {
  assert.equal(parseQuantity(typed), milli, typed);
  assert.equal(commaText("en", typed), undefined, typed);
}

function screen(file: "TradeSheet" | "CorrectSheet", product: Product, props: object = {}) {
  const hooks = uiHooks();
  const words = require("../stock-copy").stockCopy.fa;
  const state = {
    product,
    active: true,
    closed: 0,
    toasts: [] as string[],
    trades: [] as TransactionInput[],
    changes: [] as AdjustmentInput[],
    currencies: Promise.resolve(["AFN", "XAU"]),
    reads: 0,
    failure: undefined as unknown,
    after: () => {},
  };
  const answer = <T>(list: T[]) => {
    return async (input: T) => {
      if (state.failure) throw state.failure;
      list.push(input);
      state.after();
      return "saved";
    };
  };
  const inventory = {
    vaultId: "shop",
    canCreate: true,
    canManage: true,
    canAccessTransactions: true,
    isCurrent: () => state.active,
    book: { save: answer(state.trades) },
    adjust: answer(state.changes),
  };
  const module = compileUI("../../components/inventory/" + file, {
    react: hooks.react,
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "react-native": {
      Keyboard: { dismiss() {} },
      StyleSheet: { create: (x: unknown) => x },
      Text: "Text",
      View: "View",
    },
    "../../lib/currency": {
      amountLabelWithCurrency: (label: string, code: string) => `${label} (${code})`,
      getCurrencyLabel: String,
      getEnabledCurrencies: (vault: string) => {
        assert.equal(vault, "shop");
        state.reads++;
        return state.currencies;
      },
    },
    "../../lib/edit-text": { editText: (key: string) => key },
    "../../lib/i18n": { t: (key: string) => key },
    "../../lib/inventory-copy": require("../inventory-copy"),
    "../../lib/inventory-trade": require("../inventory-trade"),
    "../../lib/inventory-units": require("../inventory-units"),
    "../../lib/stock-correct": require("../stock-correct"),
    "../../lib/stock-text": require("../stock-text"),
    "../../lib/tokens": { space: {}, typography: { heading: {}, numRow: {} } },
    "../../lib/transaction-copy": require("../transaction-copy"),
    "../../lib/transaction-date": require("../transaction-date"),
    "../Button": { Button: "Button" },
    "../FormField": { FormField: "Field", LTR_INPUT: {} },
    "../InventoryControls": { priceInput: (minor: number) => (minor ? String(minor / 100) : "") },
    "../Toast": { queuePendingToast: (text: string) => state.toasts.push(text) },
    "../useDraftDismissal": {
      useDraftDismissal: (dirty: boolean, busy: boolean, close: () => void) => ({
        sheet: busy ? "locked" : dirty ? "guarded" : "dismissible",
        dismiss: close,
        dialog: null,
      }),
    },
    "./BillView": { Pill: "Pill" },
    "./StockForm": { StockForm: "StockForm", DayPills: "DayPills" },
    "./parts": {
      Chip: "Chip",
      Segments: "Segments",
      Stepper: "Stepper",
      p: {},
      useLocaleText: () => ({ c: words, rtl: true, row: {}, dir: {}, locale: "fa" }),
    },
  });
  const render = () =>
    hooks.render(() =>
      module[file]({
        product: state.product,
        inventory,
        pictureOf: () => null,
        close: () => state.closed++,
        ...props,
      }),
    );
  // What stands above the button is passed on, so it is looked through too.
  const all = (type: string) => {
    const form = nodes(hooks.tree).find((n) => n.type === "StockForm")!;
    return [...nodes(form.props.children), ...nodes(form.props.foot)].filter(
      (n) => n.type === type,
    );
  };
  const plain = (text: unknown) =>
    String(text)
      .replace(/[\u200e\u200f\u2066-\u2069]/g, "")
      .replace(/\u00a0/g, " ");
  render();
  return {
    all,
    hooks,
    inventory,
    state,
    words,
    render,
    form: () => nodes(hooks.tree).find((n) => n.type === "StockForm")!.props,
    text: () => all("Text").map((n) => plain([n.props.children].flat().join(""))),
    button: () => all("Button")[0].props,
    async act(run: () => void) {
      run();
      render();
    },
    async save() {
      all("Button")[0].props.onPress();
      await settleUI();
      render();
    },
  };
}

async function trade() {
  const buy = screen("TradeSheet", eggs, { kind: "purchase" });
  const [sizes] = buy.all("Segments");
  assert.deepEqual(
    sizes.props.options.map((size: { name: string }) => size.name),
    ["کارتن", "پتنوس", "دانه"],
    "largest first, and none that was taken away",
  );
  assert.equal(sizes.props.value, carton, "it starts in the unit the cost is written in");
  assert.equal(buy.all("Field")[0].props.value, "1620");
  assert.equal(buy.form().sheet, "dismissible");
  await buy.act(() => sizes.props.onChange(tray));
  assert.equal(buy.all("Field")[0].props.value, "270");
  assert.match(buy.all("Field")[0].props.label, /پتنوس.*\(AFN\)/);
  await buy.act(() => buy.all("Stepper")[0].props.onStep(1));
  await buy.act(() => buy.all("Field")[0].props.onChangeText("300"));
  assert.ok(buy.text().includes("600 AFN"));
  assert.ok(buy.text().some((line) => line.includes("2 کارتن، 3 پتنوس، 5 دانه")));
  assert.equal(buy.form().sheet, "guarded");
  assert.equal(buy.all("ConfirmDialog").length, 0, "it says it all, so it doesn't ask again");
  // The stock arrives before the sheet has gone. Its sums must not jump.
  buy.state.after = () => {
    buy.state.product = { ...eggs, on_hand_milli: 455000 };
    buy.render();
    assert.ok(buy.text().some((line) => line.includes("2 کارتن، 3 پتنوس، 5 دانه")));
  };
  const { onPress } = buy.button();
  onPress();
  onPress();
  buy.render();
  assert.equal(buy.form().sheet, "locked");
  await settleUI();
  assert.deepEqual(buy.state.trades, [
    {
      kind: "purchase",
      amount_minor: 60000,
      currency: "AFN",
      date: transactionDay(Date.now()),
      category: "خوراکی",
      note: "",
      payment_method: "cash",
      stock: [
        {
          product_id: eggs.id,
          qty_milli: 2000,
          unit_minor: 30000,
          size_id: tray,
          size: "پتنوس",
          size_factor: 30,
        },
      ],
    },
  ]);
  assert.equal(buy.state.closed, 1);
  assert.deepEqual(buy.state.toasts, [buy.words.bought]);

  // Without sizes the line is what it always was.
  const plain = screen("TradeSheet", oil, { kind: "purchase" });
  assert.equal(plain.all("Segments").length, 0);
  assert.equal(plain.all("Stepper")[0].props.whole, false);
  await plain.act(() => plain.all("Stepper")[0].props.onChange("2.5"));
  await plain.act(() => plain.all("DayPills")[0].props.onDay("2026-02-01"));
  await plain.save();
  assert.deepEqual(plain.state.trades[0].stock, [
    { product_id: oil.id, qty_milli: 2500, unit_minor: 10000 },
  ]);
  assert.equal(plain.state.trades[0].date, "2026-02-01");
  assert.equal(plain.state.trades[0].amount_minor, 25000);

  // Gold and silver are sold one by one, and never by a payment method.
  const gold = screen(
    "TradeSheet",
    { ...oil, currency: "XAU", on_hand_milli: 500 },
    { kind: "sale" },
  );
  assert.ok(gold.text().includes(gold.words.underZero));
  await gold.save();
  assert.equal(gold.state.trades[0].kind, "sale");
  assert.equal(gold.state.trades[0].payment_method, undefined);
  assert.deepEqual(gold.state.trades[0].stock, [
    { product_id: oil.id, qty_milli: 1000, unit_minor: 12000, unit_cost_minor: 10000 },
  ]);

  const asks = screen("TradeSheet", { ...oil, cost_minor: 0 }, { kind: "purchase" });
  await asks.save();
  assert.ok(asks.text().includes("قیمت روغن را بنویسید."));
  await asks.act(() => asks.all("Stepper")[0].props.onChange("0"));
  await asks.save();
  assert.ok(asks.text().includes("مقدار روغن را بنویسید."));
  await asks.act(() => asks.all("Stepper")[0].props.onChange("1,250"));
  await asks.save();
  assert.ok(asks.text().includes("بدون کامه بنویسید: 1250"));
  await asks.act(() => asks.all("DayPills")[0].props.onTyping(true));
  await asks.save();
  assert.ok(asks.text().includes("person.date.typeFinish"));
  assert.equal(asks.state.reads, 0);

  const off = screen("TradeSheet", oil, { kind: "purchase" });
  off.state.currencies = Promise.resolve(["USD"]);
  await off.save();
  assert.ok(off.text().includes("entry.currency.disabled"));
  off.state.currencies = Promise.resolve(["AFN"]);
  off.state.failure = new Error("full");
  await off.save();
  assert.equal(off.state.trades.length, 0);
  assert.equal(off.button().loading, false, "it can be tried again");
  assert.equal(off.state.closed, 0);

  // The price on the page belongs to the product as it was opened.
  const stale = screen("TradeSheet", oil, { kind: "purchase" });
  stale.state.product = { ...oil, mutation_id: id(99), cost_minor: 11000 };
  stale.render();
  assert.ok(stale.text().includes("changedSince"));
  assert.ok(stale.button().disabled);
  await stale.save();
  assert.equal(stale.state.reads, 0);
  for (const reason of ["role", "sales", "price", "gone", "book", "account", "closed"]) {
    const late = screen("TradeSheet", { ...oil }, { kind: "purchase" });
    const read = deferred<string[]>();
    late.state.currencies = read.promise;
    late.button().onPress();
    assert.equal(late.state.reads, 1);
    if (reason === "role") late.inventory.canCreate = false;
    if (reason === "sales") late.inventory.canAccessTransactions = false;
    if (reason === "price") late.state.product = { ...oil, mutation_id: id(98) };
    if (reason === "gone") late.state.product = { ...oil, archived: true };
    if (reason === "book") late.inventory.vaultId = "other";
    if (reason === "account") late.state.active = false;
    if (reason === "closed") late.hooks.unmount();
    else late.render();
    read.resolve(["AFN"]);
    await settleUI();
    assert.equal(late.state.trades.length, 0, reason);
    assert.equal(late.hooks.lateWrites, 0, reason);
  }
}

async function correct() {
  const f = screen("CorrectSheet", eggs);
  assert.equal(f.all("Segments")[0].props.value, "count");
  assert.deepEqual(
    f.all("Stepper").map((n) => n.props.value),
    ["2", "1", "5"],
  );
  assert.ok(f.text().includes(f.words.sameCount));
  assert.ok(f.button().disabled);
  // Until somebody writes, the count follows a sale on another phone.
  f.state.product = { ...eggs, on_hand_milli: 391000 };
  f.render();
  assert.equal(f.all("Stepper")[2].props.value, "1");
  await f.act(() => f.all("Stepper")[2].props.onStep(-1));
  await f.act(() => f.all("Stepper")[0].props.onChange("3"));
  assert.ok(f.text().includes("+ 5 پتنوس، 29 دانه"));
  assert.ok(f.text().includes("3 کارتن، 1 پتنوس"));
  const { onPress } = f.button();
  onPress();
  onPress();
  await settleUI();
  assert.deepEqual(f.state.changes, [
    {
      product_id: eggs.id,
      delta_milli: 179000,
      size_id: piece,
      size: "دانه",
      size_factor: 1,
      note: f.words.recount,
      date: transactionDay(Date.now()),
    },
  ]);
  assert.equal(f.state.closed, 1);
  assert.deepEqual(f.state.toasts, [f.words.corrected]);

  const less = screen("CorrectSheet", oil);
  await less.act(() => less.all("Segments")[0].props.onChange("less"));
  await less.save();
  assert.ok(less.text().includes(less.words.chooseReason));
  const chip = (label: string) => less.all("Chip").find((n) => n.props.label === label)!.props;
  await less.act(() => chip(less.words.broken).onPress());
  await less.act(() => less.all("Stepper")[0].props.onChange("7"));
  assert.ok(less.text().includes(less.words.underZero));
  await less.act(() => less.all("Segments")[0].props.onChange("more"));
  assert.ok(!less.all("Chip").some((n) => n.props.chosen), "broken is no reason for having more");
  await less.act(() => less.all("Segments")[0].props.onChange("less"));
  await less.act(() => chip(less.words.otherReason).onPress());
  await less.act(() => less.all("Field")[0].props.onChangeText("ا".repeat(251)));
  await less.save();
  assert.equal(less.state.changes.length, 0, "a reason that the server refuses is not sent");
  await less.act(() => less.all("Field")[0].props.onChangeText("  به همسایه دادم  "));
  less.state.failure = new Error("full");
  await less.save();
  assert.equal(less.state.closed, 0);
  less.state.failure = undefined;
  await less.save();
  assert.deepEqual(less.state.changes, [
    {
      product_id: oil.id,
      delta_milli: -7000,
      note: "به همسایه دادم",
      date: transactionDay(Date.now()),
    },
  ]);

  // Another phone takes the chosen size away while this is open: a size that is still
  // there takes its place, on the page and in what is saved.
  const lost = screen("CorrectSheet", eggs);
  await lost.act(() => lost.all("Segments")[0].props.onChange("less"));
  const size = () => lost.all("Segments")[1].props;
  await lost.act(() => size().onChange(tray));
  lost.state.product = {
    ...eggs,
    sizes: eggs.sizes!.map((one) => (one.id === tray ? { ...one, retired: true } : one)),
  };
  lost.render();
  assert.equal(size().value, piece);
  assert.ok(lost.text().includes(`${lost.words.quantity} · دانه`));
  assert.ok(lost.text().includes(lost.words.sizesChanged));
  const why = lost.all("Chip").find((n) => n.props.label === lost.words.broken)!;
  await lost.act(() => why.props.onPress());
  await lost.save();
  assert.equal(lost.state.changes.length, 0, "one tray is not one piece");
  assert.ok(lost.text().includes("مقدار تخم مرغ را بنویسید."));
  await lost.act(() => lost.all("Stepper")[0].props.onStep(1));
  await lost.save();
  assert.deepEqual(
    lost.state.changes.map(({ delta_milli, size: name }) => [delta_milli, name]),
    [[-1000, "دانه"]],
  );

  // A tray holds something else now. What was written meant the old one.
  const refilled = screen("CorrectSheet", eggs);
  await refilled.act(() => refilled.all("Segments")[0].props.onChange("more"));
  await refilled.act(() => refilled.all("Segments")[1].props.onChange(tray));
  await refilled.act(() =>
    refilled
      .all("Chip")
      .find((n) => n.props.label === refilled.words.found)!
      .props.onPress(),
  );
  await refilled.act(() => refilled.all("Stepper")[0].props.onChange("4"));
  refilled.state.product = {
    ...eggs,
    sizes: eggs.sizes!.map((one) => (one.id === tray ? { ...one, factor: 36 } : one)),
  };
  refilled.render();
  await refilled.save();
  assert.equal(refilled.state.changes.length, 0);

  // Cartons were counted, and another phone adds trays and pieces before it is saved.
  const cartons: Product = { ...oil, unit: "کارتن", on_hand_milli: 3000 };
  const growing = screen("CorrectSheet", cartons);
  await growing.act(() => growing.all("Stepper")[0].props.onChange("2"));
  growing.state.product = {
    ...cartons,
    on_hand_milli: 540000,
    sizes: eggs.sizes!.filter((one) => !one.retired),
  };
  growing.render();
  assert.ok(growing.text().includes(growing.words.sizesChanged));
  assert.deepEqual(
    growing.all("Stepper").map((n) => n.props.value),
    ["3", "0", "0"],
    "a fresh count starts with what Kaata has",
  );
  await growing.save();
  assert.equal(growing.state.changes.length, 0);
  assert.ok(growing.button().disabled);

  // Kaata has 10 and 9 are counted, so one is missing. Two more are sold on another phone
  // before it is saved: now it would be one more, and nobody has seen that.
  const sold = screen("CorrectSheet", { ...oil, on_hand_milli: 10000 });
  await sold.act(() => sold.all("Stepper")[0].props.onChange("9"));
  assert.ok(sold.text().includes("− 1 کیلو"));
  sold.state.product = { ...oil, on_hand_milli: 8000 };
  sold.render();
  await sold.save();
  assert.equal(sold.state.changes.length, 0, "the first tap only shows it");
  const count = balanceText("fa", oil, 8000);
  assert.ok(
    sold.all("Text").some((n) => n.props.children === say("fa", "stockChanged", { count })),
  );
  assert.ok(sold.text().includes("+ 1 کیلو") && sold.text().includes("9 کیلو"));
  await sold.save();
  assert.equal(sold.state.changes[0].delta_milli, 1000, "the next one saves what is shown");

  const grouped = screen("CorrectSheet", oil);
  await grouped.act(() => grouped.all("Stepper")[0].props.onChange("1,250"));
  await grouped.save();
  assert.equal(grouped.state.changes.length, 0);
  assert.ok(grouped.text().includes("بدون کامه بنویسید: 1250"));

  const looking = screen("CorrectSheet", oil);
  looking.inventory.canManage = false;
  looking.render();
  await looking.act(() => looking.all("Stepper")[0].props.onChange("1"));
  assert.ok(looking.button().disabled);
  await looking.save();
  assert.equal(looking.state.changes.length, 0);
}

/** The real sheets with the real calendar: half a typed date is never dropped silently. */
async function halfDates() {
  const day = "2026-02-01";
  for (const form of ["TradeSheet", "CorrectSheet", "BillSheet"] as const) {
    const world = stockWorld("shop");
    const inventory = stockOf(world, [oil]);
    const adjusted: AdjustmentInput[] = [];
    Object.assign(inventory, { adjust: async (input: AdjustmentInput) => adjusted.push(input) });
    const { ui, load } = stockApp("en", world, inventory, {
      "components/BillPicker": { BillPicker: "BillPicker" },
      "components/CurrencySelector": { CurrencySelector: "CurrencySelector" },
      "components/RateField": { RateField: "RateField" },
    });
    const Sheet = load("components/inventory/" + form)[form];
    const { useSale } = load("lib/use-sale");
    let sale!: Sale;
    const close = () => {};
    const product = { product: oil, inventory, pictureOf: () => null, close };
    const bill = { inventory, onAnother: close, onEmpty: close, onSaved: close, close };
    function Screen() {
      sale = useSale(inventory);
      if (form !== "BillSheet") return element(Sheet, { kind: "purchase", ...product });
      return sale.sale.items.length ? element(Sheet, { sale, ...bill }) : null;
    }
    ui.render(() => element(Screen, {}));
    if (form === "BillSheet") {
      sale.put(oil);
      ui.render();
    }
    const at = (match: (props: Record<string, any>) => unknown) =>
      nodes(ui.tree).find((node) => match(node.props))?.props;
    const press = (match: Parameters<typeof at>[0]) => {
      const control = at(match);
      assert.ok(control, form);
      // On a phone this takes the keyboard away, and the field looks at what it has.
      field()?.onBlur();
      control.onPress();
      ui.render();
    };
    const field = () => at((props) => props.testID === "typed-date");
    const type = (text: string) => {
      field()!.onChangeText(text);
      ui.render();
    };
    const named = (name: string) => (props: Record<string, any>) =>
      props.onPress && (props.label === name || linesIn(props.children).includes(name));
    const date = (props: Record<string, any>) => /^(stock|bill)-date$/.test(props.testID);
    press(date);
    type("2026");
    const others = {
      TradeSheet: ["Note"],
      CorrectSheet: [],
      BillSheet: ["Discount", stockCopy.en.billMore],
    };
    for (const other of [date, ...others[form].map(named)]) {
      press(other);
      assert.equal(field()?.value, "2026", form + " keeps what was typed");
      assert.ok(linesIn(ui.tree).some((line) => line.startsWith("person.date.typeInvalid")));
    }
    if (form === "CorrectSheet") {
      press((props) => props.accessibilityLabel?.startsWith(stockCopy.en.oneMore));
    }
    const save = async () => {
      press(named(form === "BillSheet" ? stockCopy.en.cashTaken : "Save"));
      await settleUI();
      ui.render();
    };
    await save();
    assert.ok(linesIn(ui.tree).includes("person.date.typeFinish"), form + " says why");
    assert.deepEqual([world.calls, adjusted], [[], []], form + " saves no other day");
    type("20260201");
    assert.equal(field(), undefined, "the last number chooses the day");
    assert.ok(!linesIn(ui.tree).includes("person.date.typeFinish"));
    await save();
    const saved = form === "CorrectSheet" ? adjusted[0] : (world.calls[0]?.[1] as TransactionInput);
    assert.equal(saved?.date, day, form);
    ui.unmount();
  }
}

/** The real sheet of the running bill, while prices change and the phone gets locked. */
async function openBill() {
  const c = stockCopy.en;
  const world = stockWorld("shop");
  const farah = id(21);
  world.people = [{ id: farah, name: "Farah", phone: null, archived_at: null, tab_id: null }];
  const inventory = stockOf(world, [oil]);
  const { ui, load } = stockApp("en", world, inventory, {
    "components/BillPicker": { BillPicker: "BillPicker" },
    "components/CurrencySelector": { CurrencySelector: "CurrencySelector" },
    "components/RateField": { RateField: "RateField" },
  });
  const { BillSheet } = load("components/inventory/BillSheet");
  const { useSale } = load("lib/use-sale");
  let sale!: Sale;
  let open = true;
  const saved: string[] = [];
  const close = () => void (open = false);
  function Screen() {
    sale = useSale(inventory, "owner");
    if (!open || !sale.sale.items.length) return null;
    const rest = { onAnother: close, onEmpty: close, onSaved: (one: string) => saved.push(one) };
    return element(BillSheet, { sale, inventory, close, ...rest });
  }
  ui.render(() => element(Screen, {}));
  const all = () => nodes(ui.tree) as { type: unknown; props: Record<string, any> }[];
  const says = (text: string) => linesIn(ui.tree).some((line) => plain(line) === text);
  const sheet = () => all().find(({ type }) => type === "ProtectedModal")!.props;
  const button = (label: string) =>
    all().find(({ type, props }) => type === "Button" && props.label === label)?.props;
  const tap = async (props: Record<string, any> | undefined, what: string) => {
    assert.ok(props && !props.disabled, what + " can be tapped");
    props.onPress();
    await settleUI();
    ui.render();
  };
  const field = (label: string) =>
    all().find(({ props }) => props.onChangeText && String(props.label).startsWith(label))?.props;
  const stock = (...rows: Product[]) => {
    Object.assign(inventory, inventoryView(rows as InventoryRow[], []));
    ui.render();
  };

  // A rate typed with the exchange board off belongs only to this bill.
  const rate = () => all().find(({ type }) => type === "RateField")?.props;
  sale.put(oil);
  sale.currency("USD");
  ui.render();
  assert.ok(rate(), "ask for a manual rate even when exchange rates are off");
  assert.equal(rate()!.rate ?? "", "");
  assert.equal(sale.priced.items[0].price, "");
  rate()!.onChange("60");
  ui.render();
  assert.equal(sale.priced.items[0].price, "2");
  sale.empty();
  ui.render();
  sale.put(oil);
  sale.currency("USD");
  ui.render();
  assert.equal(rate()!.rate ?? "", "");
  assert.equal(sale.priced.items[0].price, "");
  sale.empty();
  ui.render();

  // Another phone changes the price while the bill lies open. It says so, once.
  sale.put(oil);
  ui.render();
  const dearer = { ...oil, revision: 4, price_minor: 15000 };
  const shownTotal = () => sale.totals.totalMinor;
  assert.equal(shownTotal(), 12000);
  stock(dearer);
  assert.equal(shownTotal(), 15000, "The open bill has the price of today");
  const news = say("en", "priceChanged", { name: oil.name });
  assert.ok(says(plain(news)), "Whoever counts the money hears that it changed");
  open = false;
  ui.render();
  open = true;
  ui.render();
  assert.ok(!says(plain(news)), "Once is enough");

  // It moves while the finger comes down: the sum on the screen is never another one
  // than the sum that is saved.
  const underTheFinger = button(c.cashTaken);
  const dearest = { ...oil, revision: 5, price_minor: 20000 };
  stock(dearest);
  await tap(underTheFinger, "Cash");
  assert.deepEqual(world.calls, [], "Nobody counted this money");
  assert.ok(says(plain(say("en", "totalChanged", {}))));
  await tap(button(c.cashTaken), "Cash, seen again");
  assert.equal((world.calls[0]?.[1] as TransactionInput | undefined)?.amount_minor, 20000);
  world.calls.length = saved.length = 0;

  // On account: what was paid now stays through the app lock, and so does how.
  sale.put(dearest);
  sale.set({ customer: "Farah", customerId: farah });
  ui.render();
  await settleUI();
  ui.render();
  await tap(button(c.onAccount), "On account");
  field(c.paidNow)!.onChangeText("50");
  ui.render();
  const online = all().find(
    ({ props }) =>
      props.accessibilityRole === "radio" && linesIn(props.children).includes(c.online),
  )!.props;
  online.onPress();
  ui.render();
  assert.equal(sheet().sheet, "guarded", "A swipe leads back to the bill, so the sheet stays up");
  world.locked = true;
  ui.render();
  assert.equal(field(c.paidNow), undefined, "Behind the lock nothing can be seen");
  world.locked = false;
  ui.render();
  assert.equal(field(c.paidNow)?.value, "50");
  sheet().onRequestClose();
  ui.render();
  assert.ok(open && button(c.cashTaken), "Closing it goes back to the bill");
  assert.equal(sheet().sheet, "dismissible");
  await tap(button(c.onAccount), "On account again");
  assert.equal(field(c.paidNow)?.value, "50");
  await tap(button("Save"), "Save");
  const input = world.calls[0][1] as TransactionInput;
  assert.deepEqual(
    [input.amount_minor, input.bill?.paid_minor, input.payment_method, input.bill?.customer_id],
    [20000, 5000, "bank", farah],
  );
  assert.deepEqual(saved, ["saved"]);
  assert.equal(sale.sale.items.length, 0);

  // A line without a price is not the fault of the discount.
  open = true;
  sale.put({ ...dearest, price_minor: 0 });
  sale.set({ percent: true, discount: "10" });
  ui.render();
  await tap(
    all().find(({ props }) => props.onPress && linesIn(props.children).includes(c.discount))?.props,
    "Discount",
  );
  const discount = () =>
    all().find(({ props }) => props.accessibilityLabel === "Percent" && props.onChangeText)?.props;
  assert.ok(discount());
  assert.equal(discount()!.error, undefined);
  sale.set({ discount: "100" });
  ui.render();
  assert.ok(discount()!.error, "All of it is no discount");
  sale.set({ discount: "" });
  const line = sale.sale.items[0];
  for (const [price, expected] of [
    ["1,200", say("en", "withoutComma", { number: "1200" })],
    ["0", say("en", "writePrice", { name: line.name })],
  ] as const) {
    sale.price(line.key, price);
    ui.render();
    assert.equal(await sale.save("cash"), undefined);
    ui.render();
    assert.equal(sale.problem?.text, expected, "Ask for the bad price, not a valid quantity");
    assert.equal(sale.problem?.line, line.key);
  }
  ui.unmount();
}

async function main() {
  await trade();
  await openBill();
  await correct();
  await halfDates();
  console.log(
    "PASS buying and correcting: sizes, sums, reasons, stale products and one save; the open bill follows the prices and keeps what was paid; no sheet drops half a typed date",
  );
}
void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
