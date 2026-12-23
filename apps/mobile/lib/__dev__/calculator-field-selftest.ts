import assert from "node:assert/strict";
import { calculatorFieldValue as fieldValue } from "../calculator-field";
import * as calculator from "../calculator-input";
import { compileUI, jsx, nodes, uiHooks } from "./ui-fixture";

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
  "../lib/calculator-field": { calculatorFieldValue: fieldValue },
  "../lib/calculator-input": calculator,
  "../lib/colors": require("../colors"),
  "../lib/direction": { textDir: () => null, useIsRTL: () => false },
  "../lib/i18n": { t: (key: unknown) => key },
  "../lib/tokens": { radius: {}, space: {}, TOUCH_MIN: 44, typography: {} },
  "./EntryCalculator": { EntryCalculator: "Keypad" },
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
        accessibilityLabel: "Rate USD / AFN",
        selectTextOnFocus: true,
        onChangeText: (next: string) => {
          changes.push(next);
          value = next;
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
const open = () => {
  input().onPressIn({});
  render();
  assert.equal(modal()?.transparent, true);
  assert.equal(keypad()?.precision, precision);
};

render();
assert.equal(input().showSoftInputOnFocus, false);
assert.equal(input().accessibilityLabel, "Rate USD / AFN");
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

console.log(
  "PASS calculator field precision, native keyboard suppression, cancellation and stale writes",
);
