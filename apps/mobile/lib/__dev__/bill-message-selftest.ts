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

async function run() {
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
  f.tree()
    .find((n) => n.type === "ProtectedModal")!
    .props.onRequestClose();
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
