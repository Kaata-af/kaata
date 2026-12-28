import assert from "node:assert/strict";
import * as fields from "../calculator-field";
import * as calculator from "../calculator-input";
import { stockCopy } from "../stock-copy";
import { compileUI, jsx, nodes, uiHooks } from "./ui-fixture";

const fieldValue = fields.calculatorFieldValue;

assert.deepEqual(fieldValue("", 2), { value: "", rounded: false });
assert.deepEqual(fieldValue("200*32.5", 2), { value: "6500", rounded: false });
assert.deepEqual(fieldValue("1/3", 3), { value: "0.333", rounded: true });
assert.deepEqual(fieldValue("1/3", 12), { value: "0.333333333333", rounded: true });
assert.deepEqual(fieldValue("-1/8", 2), { value: "-0.13", rounded: true });
assert.deepEqual(fieldValue("999999999999999999.123450", 6), {
  value: "999999999999999999.123450",
  rounded: false,
});
assert.equal(fieldValue("0.001", 2), null);
assert.equal(fieldValue("1/2", 0), null);
assert.equal(fieldValue("170*10", 2, 3), null);
assert.equal(fieldValue("1/0", 12), null);
assert.equal(fieldValue("9".repeat(300), 6), null);
assert.equal(
  calculator.calculatorKey(
    calculator.calculateDraft(calculator.calculatorDraft("1/8")),
    "delete",
    3,
  ).expression,
  "0.12",
);

const hooks = uiHooks();
let back = 0;
let value = "32.5";
let editable = true;
let precision = 12;
let rejectsChange = false;
let accessory: unknown;
let formSave: { label: string; request: (valid: () => boolean) => void } | null = null;
const changes: string[] = [];
const { CalculatorTextInput } = compileUI("../../components/CalculatorTextInput", {
  react: { ...hooks.react, forwardRef: (factory: unknown) => factory },
  "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
  "react-native": {
    Keyboard: { dismiss: () => back++ },
    StyleSheet: { create: (styles: unknown) => styles },
    Text: "Text",
    TextInput: "Input",
    View: "View",
    useWindowDimensions: () => ({ height: 740 }),
  },
  "../lib/calculator-field": fields,
  "../lib/calculator-input": calculator,
  "../lib/colors": require("../colors"),
  "../lib/direction": { rowDir: () => null, textDir: () => null, useIsRTL: () => false },
  "../lib/i18n": { t: (key: unknown) => key, getLocale: () => "en" },
  "../lib/stock-text": require("../stock-text"),
  "../lib/tokens": { radius: {}, space: {}, TOUCH_MIN: 44, typography: {} },
  "./EntryCalculator": { EntryCalculator: "Keypad" },
  "./EntrySaveBar": { EntrySaveBar: "EntrySaveBar", useCalculatorSave: () => formSave },
  "./ProtectedModal": { ProtectedModal: "ProtectedModal" },
  "./SettingsScreen": { ScreenHeader: "Header" },
  "./SheetBackdrop": { SheetBackdrop: "Backdrop" },
  "./SheetSurface": { SheetSurface: "Surface" },
});
const render = () =>
  hooks.render(() => {
    const outer = CalculatorTextInput(
      {
        value,
        editable,
        calculatorPrecision: precision,
        calculatorAccessory: accessory,
        accessibilityLabel: "Rate USD / AFN",
        style: { fontSize: 15, writingDirection: "rtl", textAlign: "right" },
        selectTextOnFocus: true,
        onChangeText: (next: string) => {
          changes.push(next);
          if (!rejectsChange) value = next;
        },
      },
      null,
    );
    const [input, editor] = outer.props.children;
    return jsx("Root", { children: [input, editor ? editor.type(editor.props) : null] });
  });
const input = () => nodes(hooks.tree).find((node) => node.type === "Input")!.props;
const keypad = () => nodes(hooks.tree).find((node) => node.type === "Keypad")?.props;
const modal = () => nodes(hooks.tree).find((node) => node.type === "ProtectedModal")?.props;
const saveBar = () => nodes(hooks.tree).find((node) => node.type === "EntrySaveBar")!.props.action;
const open = () => {
  input().onPress({});
  render();
  assert.equal(modal()?.transparent, true);
  assert.equal(keypad()?.precision, precision);
};

render();
assert.equal(input().showSoftInputOnFocus, false);
assert.equal(input().accessibilityLabel, "Rate USD / AFN");
assert.deepEqual(
  Object.assign({}, ...input().style),
  { fontSize: 15, writingDirection: "ltr", textAlign: "left" },
  "a Dari form can't turn a number around",
);
// Touching a number starts a swipe just as often as a tap, so only the lifted finger
// counts, and the page may take the touch over.
assert.equal(input().onPressIn, undefined);
assert.equal(input().rejectResponderTermination, false);
assert.equal(modal(), undefined);
open();
assert.equal(back, 1);
assert.deepEqual(keypad()!.getDraft().selection, { start: 0, end: 4 });
keypad()!.onChange(calculator.calculatorDraft("0.123456789012"));
render();
assert.deepEqual(changes, []);
assert.equal(keypad()?.nextDisabled, false);
keypad()!.onNext();
render();
assert.deepEqual(changes, ["0.123456789012"]);
assert.equal(back, 2, "Done dismisses any late keyboard focus before the modal closes");
assert.equal(keypad(), undefined);

open();
keypad()!.onChange(calculator.calculatorDraft("200/"));
render();
assert.equal(keypad()?.nextDisabled, true);
keypad()!.onNext();
assert.equal(changes.length, 1);
const cancelled = keypad()!;
modal()!.onRequestClose();
render();
assert.equal(keypad(), undefined);
open();
cancelled.onNext();
assert.equal(changes.length, 1, "A late callback cannot commit a replacement editor");
keypad()!.onChange(calculator.calculatorDraft("6500"));
render();
const outdated = keypad()!;
value = "7";
render();
outdated.onNext();
assert.equal(changes.length, 1, "A concurrent field update invalidates the draft");
assert.equal(input().value, "7");

open();
keypad()!.onChange(calculator.calculatorDraft());
render();
keypad()!.onNext();
render();
assert.equal(input().value, "");
assert.deepEqual(changes, ["0.123456789012", ""]);
open();
const revoked = keypad()!;
editable = false;
render();
revoked.onNext();
render();
assert.equal(keypad(), undefined);
input().onFocus({});
render();
assert.equal(modal(), undefined);
assert.equal(changes.length, 2);

// Save intentionally submits the whole form. The callback must see the new
// controlled value, while ordinary keypad Enter continues to only apply it.
const saved: string[] = [];
formSave = {
  label: "Save sale",
  request: (valid) => {
    if (valid()) saved.push(value);
  },
};
editable = true;
render();
open();
assert.equal(saveBar().label, "Save sale");
nodes(hooks.tree)
  .find((node) => node.type === "EntrySaveBar")!
  .props.onLayout({ nativeEvent: { layout: { height: 74 } } });
render();
assert.equal(keypad()!.footerHeight, 74);
assert.ok(
  nodes(hooks.tree).findIndex((node) => node.type === "EntrySaveBar") <
    nodes(hooks.tree).findIndex((node) => node.type === "Keypad"),
);
keypad()!.onChange(calculator.calculatorDraft("200*32.5"));
render();
saveBar().onPress();
assert.deepEqual(saved, []);
render();
assert.deepEqual(saved, ["6500"]);
open();
keypad()!.onChange(calculator.calculatorDraft("900"));
render();
rejectsChange = true;
saveBar().onPress();
render();
assert.deepEqual(saved, ["6500"], "A rejected controlled update cannot post the old value");
rejectsChange = false;
open();
keypad()!.onChange(calculator.calculatorDraft("100"));
render();
keypad()!.onNext();
render();
assert.equal(value, "100");
assert.deepEqual(saved, ["6500"], "Use amount only updates the field");

// A price keeps its currency beside it while the pad is open. Switching it can empty
// the price, because nothing is converted, but never what is being typed.
accessory = jsx("Currency", {});
value = "1800";
render();
open();
assert.ok(nodes(hooks.tree).some((node) => node.type === "Currency"));
value = "";
render();
render();
assert.equal(keypad()!.getDraft().expression, "", "the old currency's price is gone");
keypad()!.onChange(calculator.calculatorDraft("25"));
render();
value = "7";
render();
render();
assert.equal(keypad()!.getDraft().expression, "25", "a number that is being typed stays");
keypad()!.onNext();
render();
assert.equal(value, "25");
assert.equal(keypad(), undefined);
value = "9";
render();
open();
editable = false;
render();
render();
assert.equal(modal(), undefined, "a locked field closes its pad, with a currency too");
editable = true;
accessory = undefined;

// A thousand that was pasted into a quantity is never 1.25. The pad says how to write it.
precision = 3;
render();
open();
const paste = (text: string) => {
  nodes(hooks.tree)
    .find((node) => node.props.testID === "number-calculator-expression")!
    .props.onChangeText(text);
  render();
};
const said = () =>
  nodes(hooks.tree)
    .filter((node) => node.type === "Text")
    .map((node) => String(node.props.children).replace(/[\u200e\u200f\u2066-\u2069]/g, ""));
const without = (number: string) => stockCopy.en.withoutComma.replace("{number}", number);
for (const [text, number] of [
  ["1,250", "1250"],
  ["۱,۲۵۰", "1250"],
  ["2 + 12,500", "12500"],
]) {
  paste(text);
  assert.equal(keypad()!.nextDisabled, true, text);
  assert.deepEqual(said(), [without(number)]);
}
for (const [text, result] of [
  ["0,125", "0.125"],
  ["1,5", "1.5"],
  ["1250,500", "1250.500"],
]) {
  paste(text);
  assert.equal(keypad()!.nextDisabled, false, text);
  assert.deepEqual(said(), [`= ${result}`]);
}
modal()!.onRequestClose();
precision = 12;
render();

const scopeHooks = uiHooks();
let frame = 0;
const frames = new Map<number, () => void>();
const { EntrySaveBar, EntrySaveScope } = compileUI(
  "../../components/EntrySaveBar",
  {
    react: { ...scopeHooks.react, createContext: () => ({ Provider: "SaveProvider" }) },
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "react-native": { View: "View" },
    "../lib/entry-editor-styles": { entryEditorStyles: { saveBar: { paddingTop: 10 } } },
    "./Button": { Button: "Button" },
  },
  {
    requestAnimationFrame: (run: () => void) => {
      frames.set(++frame, run);
      return frame;
    },
    cancelAnimationFrame: (id: number) => frames.delete(id),
  },
);
const submitted: string[] = [];
let action = { label: "Save", onPress: () => submitted.push("old"), disabled: false };
const scope = () => scopeHooks.render(() => EntrySaveScope({ action }));
const tick = () => {
  const pending = [...frames.values()];
  frames.clear();
  pending.forEach((run) => run());
};
assert.equal(EntrySaveBar({ action }).props.style.paddingTop, 10);
scope().props.value.request(() => true);
action = { ...action, onPress: () => submitted.push("new") };
scope();
tick();
assert.deepEqual(submitted, ["new"], "Save uses the rendered form action");
scope().props.value.request(() => true);
action = { ...action, disabled: true };
scope();
tick();
assert.deepEqual(submitted, ["new"], "Fresh validation blocks an unsafe Save");

console.log(
  "PASS calculator field precision, native keyboard suppression, cancellation and stale writes",
);
