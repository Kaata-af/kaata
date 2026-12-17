import assert from "node:assert/strict";
import * as templates from "../bill-template";
import type { BillMessageEditor } from "../../components/BillMessageEditor";
import { compileUI, deferred, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";

const i18n = compileUI("../i18n", {
  "expo-localization": { getLocales: () => [{ languageCode: "en" }] },
  "./db": { getAppMeta: async () => null },
}) as typeof import("../i18n");

for (const lang of ["en", "fa", "ps"] as const) {
  assert.equal(
    templates.defaultBillTemplate(lang),
    [
      i18n.tIn(lang, "share.greeting", { name: "{name}" }),
      "{balances}",
      i18n.tIn(lang, "share.balanceClosing"),
    ].join("\n\n"),
    "the reset preview should match the built-in reminder",
  );
}
const sample = { name: "$&{kaata}", kaata: "{balances}", balances: "250 AFN\n4 USD" };
assert.equal(
  templates.renderBillTemplate("سلام {name} {kaata} {balances}", sample),
  "سلام $&{kaata} {balances} 250 AFN\n4 USD",
);
assert.equal(templates.renderBillTemplate("  Thanks! ", sample), "Thanks!\n\n250 AFN\n4 USD");

function fixture(onSave: Parameters<typeof BillMessageEditor>[0]["onSave"]) {
  const hooks = uiHooks();
  const { BillMessageEditor: Editor } = compileUI("../../components/BillMessageEditor", {
    "./useDraftDismissal": compileUI("../../components/useDraftDismissal", {
      react: hooks.react,
      "react/jsx-runtime": { jsx },
      "react-native": { Keyboard: { dismiss() {} } },
      "../lib/i18n": i18n,
      "../lib/transaction-copy": require("../transaction-copy"),
      "./ConfirmDialog": { ConfirmDialog: "ConfirmDialog" },
    }),
    react: hooks.react,
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "react-native": {
      Keyboard: { dismiss() {} },
      KeyboardAvoidingView: "KeyboardAvoidingView",
      Platform: { OS: "ios" },
      Pressable: "Pressable",
      ScrollView: "ScrollView",
      StyleSheet: { create: (value: unknown) => value },
      Text: "Text",
      View: "View",
    },
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "../lib/bill-template": templates,
    "../lib/i18n": i18n,
    "../lib/colors": { colors: {} },
    "../lib/direction": {
      rowDir: () => ({}),
      textDir: (rtl: boolean) => ({ textAlign: rtl ? "right" : "left" }),
      useIsRTL: () => true,
    },
    "../lib/tokens": { space: {}, typography: {}, radius: {}, TOUCH_MIN: 44 },
    "./PageSheet": {
      SheetScrollView: "ScrollView",
      SheetKeyboardAvoidingView: "KeyboardAvoidingView",
    },
    "./Button": { Button: "Button" },
    "./FormField": { FormField: "FormField" },
    "./ProtectedModal": { ProtectedModal: "ProtectedModal" },
    "./SettingsScreen": { ScreenHeader: "ScreenHeader" },
  });
  let closed = 0;
  hooks.render(() =>
    Editor({
      kaata: "My shop",
      initialLanguage: "fa",
      messages: { fa: "سلام {name}!" },
      onSave,
      onSaved: () => closed++,
      onDismiss: () => closed++,
    }),
  );
  const tree = () => nodes(hooks.render());
  const field = () => tree().find((node) => node.type === "FormField")!.props;
  const save = () => tree().find((node) => node.type === "Button")!.props;
  const press = (label: string) => {
    const button = tree().find(
      (node) =>
        node.type === "Pressable" && [node.props.children.props.children].flat().join("") === label,
    );
    assert.ok(button && !button.props.disabled, label);
    button.props.onPress();
  };
  return { hooks, tree, field, save, press, closed: () => closed };
}

async function customerLanguages(lang: "en" | "fa" | "ps") {
  const hooks = uiHooks();
  const t = (key: Parameters<typeof i18n.t>[0]) => i18n.tIn(lang, key);
  const gate = deferred<void>();
  const writes: string[][] = [];
  let reads = 0;
  let closed = 0;
  const { CustomerBillLanguages: Picker } = compileUI("../../components/CustomerBillLanguages", {
    react: hooks.react,
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "react-native": {
      ActivityIndicator: "Spinner",
      FlatList: "FlatList",
      Keyboard: { dismiss() {} },
      KeyboardAvoidingView: "KeyboardAvoidingView",
      Platform: { OS: lang === "en" ? "ios" : "android" },
      Pressable: "Pressable",
      ScrollView: "ScrollView",
      StyleSheet: { create: (value: unknown) => value },
      Text: "Text",
      View: "View",
    },
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "../lib/bill-link-settings": {
      getBillCustomers: async (id: string) => {
        assert.equal(id, "shop");
        reads++;
        return [
          { id: "a", name: "Sara", phone: null, language: "default" },
          { id: "b", name: "Sara", phone: "+93700123456", language: reads > 1 ? "fa" : "ps" },
        ];
      },
    },
    "../lib/i18n": { t },
    "../lib/search": require("../search"),
    "../lib/digits": require("../digits"),
    "../lib/colors": { colors: {} },
    "../lib/direction": {
      rowDir: () => ({}),
      textDir: () => ({}),
      useIsRTL: () => lang !== "en",
      bidiIsolate: (text: string) => text,
    },
    "../lib/tokens": { space: {}, typography: {}, TOUCH_MIN: 44 },
    "./PageSheet": {
      SheetScrollView: "ScrollView",
      SheetFlatList: "FlatList",
      SheetKeyboardAvoidingView: "KeyboardAvoidingView",
    },
    "./Button": { Button: "Button" },
    "./FormField": { FormField: "FormField" },
    "./ProtectedModal": { ProtectedModal: "ProtectedModal" },
    "./SettingsScreen": { ScreenHeader: "Header", NavRow: "Row" },
  });
  hooks.render(() =>
    Picker({
      vaultId: "shop",
      defaultLabel: "English",
      onDismiss: () => closed++,
      onSave: async (item: { id: string; language: string }, next: string) => {
        writes.push([item.id, item.language, next]);
        if (writes.length === 2) throw new Error("bill_customer_language_changed");
        await gate.promise;
      },
    }),
  );
  const get = (type: string) => nodes(hooks.render()).find((node) => node.type === type)!.props;
  const choices = () => nodes(hooks.render()).filter((n) => n.props.accessibilityRole === "radio");
  const first = () => {
    const list = get("FlatList");
    return list.renderItem({ item: list.data[0] }).props;
  };
  await settleUI();
  assert.equal(get("Header").isRTL, lang !== "en");
  assert.equal(first().trailing, t("vaultSettings.billCustomers.default"));
  get("FormField").onChangeText("Sara");
  assert.equal(get("FlatList").data.length, 2);
  get("FormField").onChangeText("۱۲۳۴");
  assert.equal(get("FlatList").data.length, 1);
  assert.equal(first().trailing, "پښتو");
  first().onPress();
  assert.equal(get("ProtectedModal").sheet, "guarded");
  get("ProtectedModal").onRequestClose();
  assert.equal(closed, 0, "Back from a customer goes to the filtered list");
  assert.equal(get("ProtectedModal").sheet, "dismissible");
  assert.equal(get("FlatList").data.length, 1);
  first().onPress();
  const options = choices();
  assert.equal(options.length, 5);
  assert.equal(options[2].props.accessibilityState.checked, true);
  options[0].props.onPress();
  options[4].props.onPress();
  assert.equal(get("ProtectedModal").sheet, "locked");
  get("ProtectedModal").onRequestClose();
  assert.equal(closed, 0);
  assert.deepEqual(writes, [["b", "ps", "default"]]);
  gate.resolve();
  await settleUI();
  assert.equal(first().trailing, t("vaultSettings.billCustomers.default"));
  first().onPress();
  choices()[4].props.onPress();
  await settleUI();
  assert.ok(nodes(hooks.render()).some((n) => n.props.accessibilityRole === "alert"));
  await settleUI();
  assert.deepEqual(writes[1], ["b", "default", "ask"]);
  assert.equal(first().trailing, "دری", "a conflicting save reloads the current choice");
  get("Header").onBack();
  assert.equal(closed, 1);
  hooks.unmount();
  assert.equal(hooks.lateWrites, 0);
}

async function run() {
  for (const lang of ["en", "fa", "ps"] as const) await customerLanguages(lang);
  console.log("PASS customer bill languages, phone search, reset, duplicate and stale saves");
  const gate = deferred<void>();
  const writes: string[][] = [];
  const f = fixture(async (...args) => {
    writes.push(args);
    await gate.promise;
  });
  assert.equal(f.field().value, "سلام {name}!");
  assert.equal(f.field().style.at(-1).textAlign, "right");
  assert.equal(f.save().disabled, true);
  f.press("Reset message");
  assert.equal(f.field().value, templates.defaultBillTemplate("fa"));
  f.press("English");
  assert.equal(f.field().style.at(-1).textAlign, "left");
  f.field().onChangeText(" ");
  assert.ok(f.field().error);
  assert.equal(f.save().disabled, true);
  f.field().onChangeText("👍".repeat(templates.BILL_MESSAGE_MAX + 1));
  assert.equal(f.save().disabled, true);
  f.field().onChangeText("👍".repeat(templates.BILL_MESSAGE_MAX));
  assert.equal(f.save().disabled, false);
  f.field().onChangeText("Hi friend!");
  f.field().onSelectionChange({ nativeEvent: { selection: { start: 3, end: 9 } } });
  f.press("+ Customer name");
  assert.equal(f.field().value, "Hi {name}!");
  assert.ok(
    f
      .tree()
      .some(
        (n) =>
          n.type === "Text" &&
          String(n.props.children).includes("Hi Ahmad!\n\nYour kaata at My shop:"),
      ),
  );
  f.press("دری");
  assert.equal(f.field().value, templates.defaultBillTemplate("fa"));
  const submit = f.save().onPress;
  submit();
  submit();
  const modal = f.tree().find((n) => n.type === "ProtectedModal")!.props;
  assert.equal(modal.sheet, "locked");
  modal.onRequestClose();
  assert.equal(f.closed(), 0);
  assert.equal(writes.length, 1);
  gate.resolve();
  await settleUI();
  assert.deepEqual(writes, [
    ["fa", "", "سلام {name}!"],
    ["en", "Hi {name}!", ""],
  ]);
  assert.equal(f.closed(), 1);
  f.hooks.unmount();

  const g = fixture(async () => {
    throw new Error("bill_message_changed");
  });
  g.field().onChangeText("ویرایش");
  g.save().onPress();
  await settleUI();
  assert.equal(g.save().disabled, true);
  assert.equal(g.closed(), 0);
  assert.equal(g.field().value, "ویرایش");
  assert.ok(g.tree().some((n) => n.props.accessibilityRole === "alert"));
  const edited = g.tree().find((n) => n.type === "ProtectedModal")!.props;
  assert.equal(edited.sheet, "guarded");
  edited.onRequestClose();
  const discard = g.tree().find((n) => n.type === "ConfirmDialog")!.props;
  assert.ok(discard.visible && discard.destructive);
  discard.onConfirm();
  assert.equal(g.closed(), 1);
  g.hooks.unmount();

  const pending = deferred<void>();
  const h = fixture(() => pending.promise);
  h.field().onChangeText("ویرایش");
  h.save().onPress();
  h.hooks.unmount();
  pending.reject(new Error("permission revoked"));
  await settleUI();
  assert.equal(h.hooks.lateWrites, 0);
  assert.equal(h.closed(), 0);
  console.log(
    "PASS bill default templates, editor, reset, validation, stale writes and scope changes",
  );
}

void run().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
