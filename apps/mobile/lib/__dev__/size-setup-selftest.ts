// Setting up carton, tray and piece, tapped through the real component: whatever unit a
// product began with, a shopkeeper gets to all three without knowing a trick.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Movement, Product } from "../inventory-model";
import { unitSuggestions, validateSizeChange, validateSizes } from "../inventory-units";
import { heldSizes, startLadder } from "../size-ladder";
import { inventoryCopy } from "../inventory-copy";
import { stockCopy } from "../stock-copy";
import { compileUI, nodes, settleUI, type UINode } from "./ui-fixture";
import { uiTree } from "./ui-tree";

const c = stockCopy.fa;
const plain = (text: string) =>
  text.replace(/[\u200e\u200f\u2066-\u2069]/g, "").replace(/\u00a0/g, " ");
const words = (node: any): string =>
  Array.isArray(node)
    ? node.map(words).join("")
    : typeof node === "object"
      ? words(node?.props?.children ?? "")
      : typeof node === "string" || typeof node === "number"
        ? String(node)
        : "";
const goods = (unit: string, more: Partial<Product> = {}): Product => ({
  id: "eggs",
  mutation_id: "m",
  revision: 1,
  status: "saved",
  kind: "product",
  name: "تخم مرغ",
  sku: "",
  unit,
  category: "",
  currency: "AFN",
  price_minor: 0,
  cost_minor: 0,
  opening_milli: 0,
  low_milli: 0,
  archived: false,
  on_hand_milli: 0,
  ...more,
});

function open(product: Product, movements: Movement[] = []) {
  const ui = uiTree();
  const drawn = { ScreenHeader: "Header", EntrySaveBar: "SaveBar", SheetScrollView: "Scroll" };
  const { SizeSetup } = compileUI("../../components/inventory/SizeSetup", {
    "react/jsx-runtime": { jsx: ui.jsx, jsxs: ui.jsx, Fragment: "Fragment" },
    react: ui.react,
    "react-native": {
      Pressable: "Pressable",
      StyleSheet: { create: (styles: unknown) => styles },
      Text: "Text",
      TextInput: "Input",
      View: "View",
      useWindowDimensions: () => ({ fontScale: 1, width: 360 }),
    },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "../../lib/colors": require("../colors"),
    "../../lib/currency": { getCurrencyLabel: (code: string) => code },
    "../../lib/inventory-copy": require("../inventory-copy"),
    "../../lib/inventory-units": require("../inventory-units"),
    "../../lib/inventory-view": require("../inventory-view"),
    "../../lib/money": require("../money"),
    "../../lib/size-ladder": require("../size-ladder"),
    "../../lib/tokens": { space: {}, radius: {}, typography: {} },
    "../CalculatorTextInput": { CalculatorTextInput: "Count" },
    "../EntrySaveBar": drawn,
    "../FormField": { LTR_INPUT: {} },
    "../PageSheet": drawn,
    "../SettingsScreen": drawn,
    "./parts": {
      Heading: "Heading",
      IconButton: "IconButton",
      LARGE_TEXT: 1.3,
      middle: () => ({}),
      p: {},
      ProductPicture: "Picture",
      useLocaleText: () => ({ c, rtl: true, row: {}, dir: {}, locale: "fa" }),
    },
  });
  const saved: NonNullable<Product["sizes"]>[] = [];
  const held = heldSizes(product, movements);
  let ladder = startLadder(product, randomUUID, unitSuggestions.fa);
  const show = () =>
    ui.mount(
      ui.jsx(SizeSetup, {
        product,
        ladder,
        held,
        used: !!product.opening_milli || movements.length > 0,
        newId: randomUUID,
        onBack() {},
        onChange: (next: typeof ladder) => {
          ladder = next;
          show();
        },
        onSave: (sizes: (typeof saved)[number]) => saved.push(sizes),
      }),
    );
  show();
  const all = () => nodes(ui.tree);
  const said = (node: UINode) => plain(node.props.accessibilityLabel ?? node.props.label ?? "");
  const button = (label: string) =>
    all().find(
      (n) =>
        (n.type === "Pressable" || n.type === "IconButton") &&
        (plain(words(n)) === label || (said(n) === label && n.type === "IconButton")),
    );
  const names = () =>
    all()
      .filter((n) => n.type === "Pressable" && n.props.accessibilityLabel === c.unitName)
      .map((n) => n.props.accessibilityValue.text);
  const phone = {
    all,
    button,
    names,
    saved,
    units: () => ladder.units.map((unit) => unit.name),
    counts: () => ladder.steps,
    /** The inputs for a count, from the largest unit down. */
    inputs: () => all().filter((n) => n.type === "Count" && said(n).startsWith(c.howMany)),
    text: () => plain(words(ui.tree)),
    tap(label: string) {
      const found = button(label);
      assert.ok(found, `there is no «${label}» among: ${phone.units()}`);
      found.props.onPress();
      show();
      return phone;
    },
    /** How many of this unit are in the next larger one. */
    count(unit: string, value: string) {
      const input = all().find((n) => n.type === "Count" && said(n) === `${c.howMany} ${unit}`);
      assert.ok(input, `nobody asks how many ${unit}`);
      // A person's thumb writes one digit after the other.
      for (let i = 1; i <= value.length; i++) {
        phone
          .inputs()
          .find((n) => said(n) === `${c.howMany} ${unit}`)!
          .props.onChangeText(value.slice(0, i));
        show();
      }
      return phone;
    },
    write(name: string) {
      const fields = all().filter((n) => n.type === "Input");
      assert.equal(fields.length, 1, "one name is written at a time");
      for (let i = 1; i <= name.length; i++) {
        all()
          .find((n) => n.type === "Input")!
          .props.onChangeText(name.slice(0, i));
        show();
      }
      return phone;
    },
    chips: () =>
      all()
        .filter((n) => n.type === "Pressable" && !n.props.accessibilityLabel)
        .map((n) => plain(words(n)))
        .filter((label) => (unitSuggestions.fa as readonly string[]).includes(label)),
    canSave: () => !all().find((n) => n.type === "SaveBar")!.props.action.disabled,
    save() {
      assert.ok(phone.canSave(), `Save is off with ${phone.units()} and ${phone.counts()}`);
      all()
        .find((n) => n.type === "SaveBar")!
        .props.action.onPress();
      const sizes = saved.at(-1)!;
      assert.ok(validateSizes({ ...product, sizes }));
      return sizes.map(({ name, factor }) => `${factor} ${name}`).join(", ");
    },
  };
  return phone;
}

const between = (big: string, small: string) => `واحد بین ${big} و ${small}`;
const bigger = (unit: string) => `واحد کلان‌تر از ${unit}`;
const smaller = (unit: string) => `واحد خردتر از ${unit}`;

// Eggs: a carton of 6 trays of 30.
const eggs = "1 دانه, 30 پتنوس, 180 کارتن";
for (const start of ["دانه", "کارتن"]) {
  const p = open(goods(start)).tap(between("کارتن", "دانه"));
  assert.deepEqual(p.units(), ["کارتن", "پتنوس", "دانه"], "the likely name is there already");
  assert.equal(p.count("پتنوس", "6").count("دانه", "30").save(), eggs, `eggs from ${start}`);
  assert.match(p.text(), /1 کارتن = 6 پتنوس = 180 دانه/);
}
assert.equal(
  open(goods("پتنوس")).count("دانه", "30").tap(bigger("پتنوس")).count("پتنوس", "6").save(),
  eggs,
  "eggs from the tray",
);
// Whoever first wrote 180 pieces doesn't have to work out the rest.
for (const [unit, value] of [
  ["پتنوس", "6"],
  ["دانه", "30"],
] as const)
  assert.equal(
    open(goods("دانه"))
      .count("دانه", "180")
      .tap(between("کارتن", "دانه"))
      .count(unit, value)
      .save(),
    eggs,
  );
// And a number that was meant for the tray is simply written again.
assert.equal(
  open(goods("دانه"))
    .count("دانه", "30")
    .tap(between("کارتن", "دانه"))
    .count("پتنوس", "6")
    .count("دانه", "30")
    .save(),
  eggs,
);

// Cigarettes: a carton of 10 packs of 20. The pack is one tap away from the tray.
const cigarettes = "1 دانه, 20 قطی, 200 کارتن";
for (const start of ["دانه", "کارتن"])
  assert.equal(
    open(goods(start))
      .tap(between("کارتن", "دانه"))
      .tap("قطی")
      .count("قطی", "10")
      .count("دانه", "20")
      .save(),
    cigarettes,
    `cigarettes from ${start}`,
  );
assert.equal(
  open(goods("قطی")).count("دانه", "20").tap(bigger("قطی")).count("قطی", "10").save(),
  cigarettes,
  "cigarettes from the pack",
);

// Shampoo: a carton of 12, by the piece or by the bottle.
for (const start of ["دانه", "کارتن"])
  assert.equal(open(goods(start)).count("دانه", "12").save(), "1 دانه, 12 کارتن");
assert.equal(open(goods("بوتل")).count("بوتل", "12").save(), "1 بوتل, 12 کارتن");
assert.equal(
  open(goods("کارتن")).tap("دانه").write("بوتل").count("بوتل", "12").save(),
  "1 بوتل, 12 کارتن",
  "a name of one's own",
);

// Rice: a sack of 50 kilos.
for (const start of ["بوجی", "کیلو"])
  assert.equal(open(goods(start)).count("کیلو", "50").save(), "1 کیلو, 50 بوجی", start);
assert.equal(
  open(goods("دانه")).tap("کارتن").write("بوجی").count("دانه", "50").save(),
  "1 دانه, 50 بوجی",
  "the unit above a piece can have another name",
);

// The dead end from the phone: nothing is likely above a carton, so its name is asked.
{
  const p = open(goods("دانه")).count("دانه", "30").tap(bigger("کارتن"));
  assert.equal(p.canSave(), false);
  assert.ok(p.text().includes(c.nameIt));
  assert.deepEqual(p.chips(), ["پتنوس", "قطی"], "every name once, none that is taken");
  p.write("بندل").count("کارتن", "4");
  assert.equal(p.save(), "1 دانه, 30 کارتن, 120 بندل");
  // It goes again, and so does one that never got a name.
  assert.equal(p.tap("حذف بندل").save(), "1 دانه, 30 کارتن");
  p.tap(bigger("کارتن")).tap(`حذف ${c.unitName}`);
  assert.equal(p.save(), "1 دانه, 30 کارتن");
}
// Every unit but the original one has exactly one place for its name.
{
  const p = open(goods("دانه")).tap(between("کارتن", "دانه")).tap(bigger("کارتن")).write("بندل");
  assert.deepEqual(p.names(), ["بندل", "کارتن", "پتنوس"]);
  p.tap("بندل").tap("کارتن");
  assert.deepEqual(p.chips(), ["قطی"], "the names open once");
  p.tap("قطی");
  assert.deepEqual(p.units(), ["بندل", "قطی", "پتنوس", "دانه"]);
  for (const unit of p.names()) assert.ok(p.button(`حذف ${unit}`), unit);
  assert.equal(p.button("حذف دانه"), undefined, "the original unit stays");
}
// A unit that was put in goes again, and its neighbours keep what they hold.
{
  const p = open(goods("دانه")).count("دانه", "180").tap(between("کارتن", "دانه"));
  assert.deepEqual(p.tap("حذف پتنوس").counts(), ["180"]);
  p.tap(between("کارتن", "دانه")).count("پتنوس", "6");
  assert.deepEqual(p.counts(), ["6", "30"]);
  assert.equal(p.tap("حذف پتنوس").save(), "1 دانه, 180 کارتن");
}
// A name that is taken is said, and doesn't take the field away.
{
  const p = open(goods("دانه")).count("دانه", "12").tap("کارتن").write("دانه");
  assert.equal(p.canSave(), false);
  assert.ok(p.text().includes(c.sameName));
  assert.deepEqual(p.names(), ["دانه"]);
  assert.equal(p.write("بندل").save(), "1 دانه, 12 بندل");
}
// Below a tray without pieces, and below the original unit.
{
  const p = open(goods("کارتن")).tap("حذف دانه").tap(smaller("کارتن"));
  assert.deepEqual(p.units(), ["کارتن", "دانه"]);
  assert.equal(p.count("دانه", "24").save(), "1 دانه, 24 کارتن");
}

// A carton of 180 pieces that was already sold gets its trays later. It stays at 180.
{
  const [piece, carton] = [randomUUID(), randomUUID()];
  const product = goods("کارتن", {
    opening_milli: 2000,
    on_hand_milli: 360000,
    sizes: [
      { id: piece, name: "دانه", factor: 1 },
      { id: carton, name: "کارتن", factor: 180 },
    ],
  });
  const p = open(product);
  assert.equal(p.inputs().length, 0, "what was counted in is no field");
  p.tap(between("کارتن", "دانه"));
  assert.equal(p.inputs().length, 2);
  assert.equal(p.button(between("کارتن", "پتنوس")), undefined, "one at a time");
  p.count("دانه", "7");
  assert.equal(p.canSave(), false);
  assert.ok(p.text().includes("1 کارتن = 180 دانه است. با این تعداد پوره نمی‌شود."), p.text());
  p.count("دانه", "30");
  assert.deepEqual(p.counts(), ["6", "30"]);
  p.count("پتنوس", "9");
  assert.deepEqual(p.counts(), ["9", "20"], "the other number follows");
  assert.equal(p.count("پتنوس", "6").save(), eggs);
  const sizes = p.saved.at(-1)!;
  assert.ok(validateSizeChange(product, { ...product, sizes }, [{ milli: 2000 }]));
  assert.ok(validateSizeChange(product, { ...product, sizes }, [{ size_id: piece, milli: 5000 }]));
  assert.deepEqual(p.tap("حذف پتنوس").counts(), ["180"]);

  // More was sold than there was. That is no stock of one carton and one piece.
  assert.ok(
    open({ ...product, on_hand_milli: -181000 })
      .text()
      .includes("موجودی شما: زیر صفر 1 کارتن، 1 دانه"),
  );
  // Whoever has no Daybook sees no sale here. The carton keeps its 180 all the same, and
  // the page doesn't break over pieces that would not come out even.
  const helper = open({ ...product, opening_milli: 0, on_hand_milli: 361000 });
  assert.equal(helper.inputs().length, 0);
  assert.ok(helper.text().includes("موجودی شما: 2 کارتن، 1 دانه"));
}

// The trays were sold once and that sale was deleted. The server still knows, so they stay
// behind the scenes and the save goes through.
{
  const [piece, tray, carton] = [randomUUID(), randomUUID(), randomUUID()];
  const p = open(
    goods("دانه", {
      sizes: [
        { id: piece, name: "دانه", factor: 1 },
        { id: tray, name: "پتنوس", factor: 30 },
        { id: carton, name: "کارتن", factor: 180 },
      ],
    }),
  );
  p.tap("حذف پتنوس").save();
  assert.deepEqual(
    p.saved.at(-1)!.map(({ id, retired }) => [id, !!retired]),
    [
      [piece, false],
      [carton, false],
      [tray, true],
    ],
  );
}

// Before saving it says what really can't change any more, and nothing where all is free.
{
  const stock = { opening_milli: 2000, on_hand_milli: 2000 };
  const locks = "دیگر عوض نمی‌شود";
  const piece = open(goods("دانه", stock)).count("دانه", "30");
  assert.ok(piece.canSave());
  assert.ok(!piece.text().includes(locks), "a piece is a piece, and the carton is still free");
  const carton = open(goods("کارتن", stock)).tap(between("کارتن", "دانه"));
  assert.ok(!carton.text().includes(locks));
  carton.count("پتنوس", "6").count("دانه", "30");
  assert.ok(carton.text().includes(`بعد از ذخیره، 1 کارتن = 180 دانه ${locks}.`));
  assert.ok(
    !open(goods("کارتن")).count("دانه", "30").text().includes(locks),
    "nothing counted yet",
  );

  // The same once they are saved: a carton nobody bought or sold in is still free.
  const sizes = [
    { id: randomUUID(), name: "دانه", factor: 1 },
    { id: randomUUID(), name: "کارتن", factor: 30 },
  ];
  const free = open(goods("دانه", { ...stock, sizes }));
  assert.equal(free.inputs().length, 1);
  assert.ok(!free.text().includes(c.counted));
  assert.equal(free.count("دانه", "24").save(), "1 دانه, 24 کارتن");
  assert.ok(
    open(goods("کارتن", { ...stock, sizes }))
      .text()
      .includes(c.counted),
  );
}

// A price that can't be one is said at its own field, where it can be put right.
{
  const p = open(goods("دانه", { price_minor: 1000 })).count("دانه", "30");
  const price = () =>
    p.all().find((n) => n.type === "Count" && !n.props.accessibilityLabel.startsWith(c.howMany));
  // Minus first, a sum below zero, and more than any price.
  for (const wrong of ["-5", "-20", "99999999999"]) {
    price()!.props.onChangeText(wrong);
    assert.equal(price()?.props.value, wrong, "the field stays: " + wrong);
    assert.ok(p.text().includes(inventoryCopy.fa.invalidPrice));
    assert.ok(!p.text().includes(c.unfinished), "30 is written there");
    assert.match(p.text(), /1 کارتن = 30 دانه/);
    assert.equal(p.canSave(), false);
  }
  price()!.props.onChangeText("250");
  assert.ok(!p.text().includes(inventoryCopy.fa.invalidPrice));
  p.save();
  assert.equal(p.saved.at(-1)![1].price_minor, 25000);
}

// Before the first size of a kaata the owner sees every phone, each with a name: also of
// somebody who has only joined on the website and whom this phone hasn't heard of.
async function phones() {
  const ui = uiTree();
  type Someone = { id: string; name: string; self?: boolean; email?: string };
  const here: Someone[] = [{ id: "me", name: "", self: true }];
  let people = here;
  /** What this phone knows of my own role. */
  let role = "owner";
  let asked: unknown;
  let answers = true;
  const Named = (name: string) => ({ [name]: name });
  const { SizesSheet } = compileUI("../../components/inventory/SizesSheet", {
    "react/jsx-runtime": { jsx: ui.jsx, jsxs: ui.jsx, Fragment: "Fragment" },
    react: { ...ui.react, useSyncExternalStore: (_: unknown, read: () => unknown) => read() },
    "react-native": { Keyboard: { dismiss() {} }, Platform: { OS: "android" }, View: "View" },
    "expo-application": { nativeApplicationVersion: "3.3.0" },
    "expo-constants": { __esModule: true, default: {} },
    "expo-crypto": { randomUUID },
    "../../lib/auth": { captureCurrentSession: async () => ({}) },
    "../../lib/db-tx": { getAccountIdSync: () => "me" },
    "../../lib/edit-text": { editText: (key: string) => key },
    "../../lib/expo-go": { IS_EXPO_GO: false },
    "../../lib/format": { formatDate: () => "3 اسد" },
    "../../lib/i18n": { t: (key: string) => key },
    "../../lib/inventory-copy": require("../inventory-copy"),
    "../../lib/inventory-store": { hasInventorySizes: async () => false },
    "../../lib/member-lines": { callName: (one: Someone) => one.name || one.email },
    "../../lib/members-store": {
      loadMembers: async () => {
        if (role !== "owner") throw new Error("no list");
      },
      membersFresh: () => false,
      peekMembers: () => (role === "owner" ? { myRole: role, people } : null),
      refreshMembers: async () => {
        if (!answers) throw new Error("offline");
        people = [...here, { id: "web", name: "کریم" }, { id: "mail", name: "", email: "a@b.c" }];
      },
      subscribeMembers: () => () => {},
    },
    "../../lib/size-ladder": require("../size-ladder"),
    "../../lib/stock-text": require("../stock-text"),
    "../../lib/transaction-copy": require("../transaction-copy"),
    "../../lib/transaction-view": { transactionTime: Number },
    "../../lib/use-vault-role": {
      readVaultRole: async () => {
        if (role === "unreadable") throw new Error("no database");
        return role.replace("no list, ", "");
      },
    },
    "../../lib/transaction-sync": {
      checkInventoryDevices: async (_: string, phone: unknown) => {
        asked = phone;
        return ["me", "web", "mail", "nobody"].map((account_id) => ({
          account_id,
          platform: "",
          version: "",
          older: null,
        }));
      },
    },
    "../PageSheet": Named("SheetKeyboardAvoidingView"),
    "../ProtectedModal": Named("ProtectedModal"),
    "../SettingsScreen": Named("ScreenHeader"),
    "../SheetBackdrop": { useSheetMotionPreference: () => true },
    "../SheetSurface": Named("SheetSurface"),
    "../Toast": { queuePendingToast() {} },
    "../useDraftDismissal": { useDraftDismissal: () => ({ sheet: "dismissible", dismiss() {} }) },
    "./FirstSizeStep": { ...Named("FirstSizeStep"), ...Named("AskOwnerStep") },
    "./parts": { p: {}, useLocaleText: () => ({ c, rtl: true, locale: "fa" }) },
    "./SizeSetup": Named("SizeSetup"),
  });
  const product = goods("کارتن");
  const inventory = {
    vaultId: "shop",
    records: [] as unknown[],
    movements: [],
    book: { rows: [] as unknown[] },
    canManage: true,
    isCurrent: () => true,
    saveProduct: async () => void saves++,
  };
  let saves = 0;
  /** Opened anew every time. */
  let opened = 0;
  const show = () =>
    ui.mount(ui.jsx(SizesSheet, { inventory, product, close() {} }, String(opened++)));
  show();
  await settleUI();
  const find = (type: string) => nodes(ui.tree).find((node) => node.type === type)?.props;
  find("SizeSetup")!.onSave([]);
  await settleUI();
  const names = () => find("FirstSizeStep")!.check.phones.map((phone: Someone) => phone.name);
  assert.deepEqual(names(), ["entry.by.you", "کریم", "a@b.c", "members.nameUnavailable"]);
  assert.deepEqual(asked, { platform: "android", version: "3.3.0" });
  // The names alone never keep the owner from the list.
  people = here;
  answers = false;
  find("FirstSizeStep")!.onCheck();
  await settleUI();
  assert.equal(find("FirstSizeStep")!.check.state, "done");
  assert.equal(names()[1], "members.nameUnavailable");

  // Whoever the list of members doesn't say anything about is only the owner when this
  // phone knows that from the kaata itself. Others get the sentence, not a form that the
  // server refuses.
  for (const [known, form] of [
    ["no list, owner", "SizeSetup"],
    ["no list, manager", "AskOwnerStep"],
    ["unreadable", "AskOwnerStep"],
  ]) {
    role = known;
    show();
    await settleUI();
    await settleUI();
    assert.ok(find(form), known);
  }

  // First sizes that were thrown away left a correction behind. Nothing can be saved
  // over it, so it is named from the start, with what to do.
  role = "owner";
  const line = { product_id: "eggs", size_id: randomUUID(), size: "پتنوس", size_factor: 30 };
  for (const [records, rows, what] of [
    [[{ kind: "adjustment", date: "1", ...line }], [], inventoryCopy.fa.adjustment],
    [[], [{ kind: "sale", date: "1", stock: [line] }], "فروش"],
  ] as const) {
    inventory.records = [...records];
    inventory.book.rows = [...rows];
    show();
    await settleUI();
    const form = find("SizeSetup")!;
    assert.ok(plain(form.problem).startsWith(`«${what} · 3 اسد» با واحدی نوشته شده`), form.problem);
    assert.equal(form.changed, false, "Save stays off");
  }
  // A line in the unit from before is none of those.
  inventory.records = [{ kind: "adjustment", date: "1", product_id: "eggs" }];
  inventory.book.rows = [{ kind: "sale", date: "1", stock: [{ ...line, product_id: "oil" }] }];
  show();
  await settleUI();
  assert.equal(find("SizeSetup")!.problem, undefined);
  ui.unmount();
  assert.equal(saves, 0);
}

// The step before the first size, as the owner reads it.
function lastStep() {
  const ui = uiTree();
  const Named = (name: string) => ({ [name]: name });
  const { FirstSizeStep } = compileUI("../../components/inventory/FirstSizeStep", {
    "react/jsx-runtime": { jsx: ui.jsx, jsxs: ui.jsx, Fragment: "Fragment" },
    react: ui.react,
    "react-native": {
      StyleSheet: { create: (styles: unknown) => styles },
      Text: "Text",
      View: "View",
    },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "../../lib/colors": require("../colors"),
    "../../lib/direction": { ltrIsolate: String },
    "../../lib/i18n": { t: (key: string) => key },
    "../../lib/inventory-copy": require("../inventory-copy"),
    "../../lib/stock-text": require("../stock-text"),
    "../../lib/tokens": { space: {}, radius: {}, typography: { labelBold: {} } },
    "../Button": Named("Button"),
    "../EntrySaveBar": Named("EntrySaveBar"),
    "../InitialAvatar": Named("InitialAvatar"),
    "../LoadingIndicator": Named("LoadingIndicator"),
    "../PageSheet": Named("SheetScrollView"),
    "../SettingsScreen": Named("ScreenHeader"),
    "./parts": {
      Heading: "Heading",
      p: {},
      useLocaleText: () => ({ c, rtl: true, row: {}, dir: {}, locale: "fa" }),
    },
  });
  const pressed: string[] = [];
  const phone = (platform: string, older: boolean | null) => ({
    key: platform + older,
    name: "کریم",
    platform,
    version: "3.2.1",
    older,
  });
  const show = (...phones: ReturnType<typeof phone>[]) => {
    ui.mount(
      ui.jsx(FirstSizeStep, {
        check: { state: "done", phones },
        onBack: () => pressed.push("back"),
        onCheck: () => pressed.push("check"),
        onTurnOn: () => pressed.push("on"),
      }),
    );
    const buttons = nodes(ui.tree).filter((node) => node.type === "Button");
    return {
      buttons: buttons.map(({ props }) => [props.label, props.variant ?? "primary"]),
      press: (label: string) => buttons.find(({ props }) => props.label === label)!.props.onPress(),
      text: plain(words(ui.tree)),
    };
  };
  const old = show(phone("Android", false), phone("iPhone", true));
  assert.deepEqual(old.buttons, [
    ["common.notNow", "primary"],
    [c.turnOn, "secondary"],
    [c.checkAgain, "secondary"],
  ]);
  assert.match(old.text, /App Store هنوز نسخهٔ نو .* فقط در ویب‌سایت/);
  old.press("common.notNow");
  old.press(c.turnOn);
  assert.deepEqual(pressed, ["back", "on"], "turning on stays possible");
  // An old Android phone can be updated today, and a new iPhone needs nothing.
  for (const fine of [show(phone("Android", true)), show(phone("iPhone", false))]) {
    assert.deepEqual(fine.buttons, [
      [c.turnOn, "primary"],
      [c.checkAgain, "secondary"],
    ]);
    assert.doesNotMatch(fine.text, /App Store/);
  }
  ui.unmount();
}
lastStep();

void phones().then(() => console.log("size setup: every start gets to carton, tray and piece ok"));
