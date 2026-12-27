// The bar for editing and deleting, and the steps of a sheet that leads to it.
// Drawn for real, in both directions, with a clock the test holds.
import assert from "node:assert/strict";
import { editCopy } from "../edit-copy";
import type { RecordAction } from "../record-view";
import { editWords, plain } from "./edit-words-fixture";
import { compileUI, flattenStyle, jsx, nodes, uiHooks, type UINode } from "./ui-fixture";

const { colors } = require("../colors") as typeof import("../colors");
const tokens: typeof import("../tokens") = compileUI("../tokens", {
  "./fonts": { fonts: {}, monoLineHeight: () => 20, sansLineHeight: () => 22 },
});

type Bar = typeof import("../../components/RecordActions");
type Props = Parameters<Bar["RecordActions"]>[0];

let now = 1_000_000;
let isRTL = false;
let fontScale = 1;
const spoken: string[] = [];
const focused: unknown[] = [];
const rowDir = (rtl: boolean) => ({ flexDirection: rtl ? "row-reverse" : "row" });
const native = {
  AccessibilityInfo: {
    announceForAccessibility: (text: string) => spoken.push(text),
    sendAccessibilityEvent: (view: unknown, event: string) => {
      assert.equal(event, "focus");
      focused.push(view);
    },
  },
  Pressable: "Pressable",
  StyleSheet: { create: (styles: unknown) => styles, absoluteFill: {} },
  Text: "Text",
  View: "View",
  useWindowDimensions: () => ({ width: 320, height: 640, fontScale }),
};

function bar(locale: "en" | "fa" | "ps" = "en") {
  const hooks = uiHooks();
  const module: Bar = compileUI(
    "../../components/RecordActions",
    {
      react: { ...hooks.react, useLayoutEffect: hooks.react.useEffect },
      "react/jsx-runtime": { jsx, jsxs: jsx },
      "react-native": native,
      "@expo/vector-icons": { Ionicons: "Icon" },
      "../lib/colors": { colors },
      "../lib/direction": { rowDir, useIsRTL: () => isRTL },
      "../lib/edit-text": editWords(locale),
      "../lib/record-view": require("../record-view"),
      "../lib/tokens": tokens,
    },
    { Date: { now: () => now } },
  );
  const draw = (props: Props): UINode | null =>
    hooks.render(() => module.RecordActions(props) as unknown as UINode);
  return { ...module, draw, hooks };
}

const buttons = (tree: UINode | null) => nodes(tree).filter((node) => node.type === "Pressable");
const words = (tree: UINode | null) =>
  nodes(tree)
    .filter((node) => node.type === "Text")
    .map((node) => node.props.children);
const press = (node: UINode) => {
  node.props.onPressIn?.();
  node.props.onPress();
};
const button = (label: string, more = {}) => ({
  label,
  icon: "create-outline" as const,
  onPress: () => pressed.push(label),
  ...more,
});
let pressed: string[] = [];
const edit = button("Edit");
const del = button("Delete", { icon: "trash-outline", red: true });

// ─── Sides, sizes and colours ───────────────────────────────────────────────
for (isRTL of [false, true]) {
  const { draw } = bar();
  const both = draw({ start: edit, end: del })!;
  assert.deepEqual(words(both), ["Edit", "Delete"], "Edit is read out first");
  assert.equal(
    flattenStyle(both.props.style).flexDirection,
    isRTL ? "row-reverse" : "row",
    "Edit is left in English and right in Dari and Pashto",
  );
  const halves = both.props.children
    .filter(Boolean)
    .map((node: UINode) => flattenStyle(node.props.style));
  assert.deepEqual(halves[0], halves[1], "two equal halves");
  assert.deepEqual([halves[0].flexGrow, halves[0].flexBasis, halves[0].minWidth], [1, 0, 0]);
  assert.equal(flattenStyle(both.props.style).alignItems, "stretch", "both are equally high");
  for (const node of buttons(both)) {
    const style = flattenStyle(node.props.style({ pressed: false }));
    assert.equal(style.minHeight, 44);
    assert.equal(style.flexGrow, 1, "a short word is as high as a long one beside it");
    assert.equal(node.props.hitSlop, undefined, "a press beside a button hits nothing");
  }
  const [editText, deleteText] = nodes(both).filter((node) => node.type === "Text");
  assert.equal(flattenStyle(editText.props.style).color, colors.textEmphasis);
  assert.equal(flattenStyle(deleteText.props.style).color, colors.danger);
  assert.equal(editText.props.numberOfLines, undefined, "a long word wraps, it is never cut");

  // One button keeps its side: Delete is never where Edit was a moment ago.
  for (const [props, side] of [
    [{ start: edit }, "start"],
    [{ end: del }, "end"],
  ] as const) {
    const alone = bar().draw(props)!;
    const style = flattenStyle(alone.props.style);
    assert.equal(style.flexDirection, isRTL ? "row-reverse" : "row");
    assert.equal(style.justifyContent, side === "end" ? "flex-end" : undefined);
    const [cell] = alone.props.children.filter(Boolean);
    const box = flattenStyle(cell.props.style);
    assert.equal(box.minWidth, "50%");
    assert.equal(box.maxWidth, "100%", "and it grows with its word");
    const inner = (side === "end") !== isRTL ? "paddingLeft" : "paddingRight";
    assert.equal(box[inner], tokens.space.sm / 2, "exactly as wide as in a pair");
  }
}
isRTL = false;

// On 320pt screens every word in the two request labels gets a full row.
isRTL = true;
for (const lang of ["fa", "ps"] as const) {
  for (fontScale of [1, 1.4]) {
    for (const action of ["askAgain", "askCorrect"] as const) {
      const { draw, recordBarButton } = bar(lang);
      const tree = draw({
        start: recordBarButton({ action }, () => {}),
        end: recordBarButton({ action: "askDelete" }, () => {}),
      })!;
      assert.equal(flattenStyle(tree.props.style).flexDirection, "column");
      assert.deepEqual(words(tree), [editCopy[lang][action], editCopy[lang].askDelete]);
      assert.equal(tree.props.children[0].type, "Pressable", "no half-width wrapper");
    }
  }
}
isRTL = false;

// Very large text: under each other, Edit first, full width.
fontScale = 1.6;
assert.equal(flattenStyle(bar().draw({ start: edit, end: del })!.props.style).flexDirection, "row");
fontScale = 2;
{
  const tree = bar().draw({ start: edit, end: del })!;
  assert.equal(flattenStyle(tree.props.style).flexDirection, "column");
  assert.deepEqual(words(tree), ["Edit", "Delete"]);
  assert.equal(
    flattenStyle(bar().draw({ end: del })!.props.style).justifyContent,
    "flex-end",
    "one button stays on its side",
  );
}
fontScale = 1;

assert.equal(bar().draw({}), null, "without a button there is no empty bar");
assert.equal(
  flattenStyle(bar().draw({ start: edit, end: del, place: "footer", bottomInset: 34 })!.props.style)
    .paddingBottom,
  44,
  "a footer stands above the safe area",
);
{
  // In a footer with other buttons: its edges, not a second line above it.
  const inside = flattenStyle(bar().draw({ start: edit, end: del, place: "inside" })!.props.style);
  assert.equal(inside.paddingHorizontal, 0);
  assert.equal(inside.borderTopWidth, undefined);
  assert.equal(inside.flexDirection, "row", "two halves, as everywhere");
}
assert.equal(
  flattenStyle(bar().draw({ end: del, place: "form" })!.props.style).flexDirection,
  "column",
  "in a form it is one button over the full width",
);

// ─── Presses ────────────────────────────────────────────────────────────────
{
  pressed = [];
  const view = bar();
  let moving = false;
  const props = { start: edit, end: del, isScrolling: () => moving };
  const at = (side: 0 | 1) => buttons(view.draw(props))[side];
  at(1);
  now += 349;
  press(at(1));
  assert.deepEqual(pressed, [], "the second tap of a double tap never reaches Delete");
  now += 1;
  press(at(1));
  assert.deepEqual(pressed, ["Delete"], "after its moment it works");
  // Began too early and lifted later: the start of the press decides.
  pressed = [];
  const early = bar();
  const [, second] = buttons(early.draw({ start: edit, end: del }));
  now += 200;
  second.props.onPressIn();
  now += 1_000;
  second.props.onPress();
  assert.deepEqual(pressed, [], "a slow second tap neither");

  moving = true;
  at(1).props.onPressIn();
  moving = false;
  at(1).props.onPress();
  assert.deepEqual(pressed, [], "a press that stops the scrolling does nothing");
  press(at(0));
  assert.deepEqual(pressed, ["Edit"]);

  // A screen reader sends the activation without a press.
  pressed = [];
  const read = bar();
  buttons(read.draw({ start: edit, end: del }))[1].props.onPress();
  assert.deepEqual(pressed, ["Delete"], "a screen reader's activation works at once");

  // Another button in the same place is new, also with the same sign.
  pressed = [];
  now += 1_000;
  const ask = button("Ask to correct");
  view.draw({ ...props, start: ask });
  now += 100;
  press(buttons(view.draw({ ...props, start: ask }))[0]);
  assert.deepEqual(pressed, []);
  now += 400;
  press(buttons(view.draw({ ...props, start: ask }))[0]);
  assert.deepEqual(pressed, ["Ask to correct"]);
  // It changed under the finger: the finger meant the one from before.
  pressed = [];
  buttons(view.draw({ ...props, start: ask }))[0].props.onPressIn();
  const changed = buttons(view.draw(props))[0];
  changed.props.onPress();
  assert.deepEqual(pressed, []);
  now += 400;
  press(buttons(view.draw(props))[0]);
  assert.deepEqual(pressed, ["Edit"]);
}

// ─── Busy ───────────────────────────────────────────────────────────────────
{
  pressed = [];
  const view = bar();
  view.draw({ start: edit, end: del });
  now += 1_000;
  const tree = view.draw({ start: { ...edit, busy: true }, end: del })!;
  const [first, second] = buttons(tree);
  assert.equal(nodes(first).filter((node) => node.type === "Icon").length, 0);
  assert.equal(nodes(first).filter((node) => node.type === "LoadingIndicator").length, 1);
  assert.deepEqual(words(tree), ["Edit", "Delete"], "the word stays, so the width does");
  assert.equal(second.props.disabled, true, "the other one waits too");
  assert.deepEqual(first.props.accessibilityState, { disabled: true, busy: true });
  press(second);
  assert.deepEqual(pressed, []);
  const box = (busy: boolean) =>
    flattenStyle(
      nodes(buttons(bar().draw({ start: { ...edit, busy }, end: del }))[0]).find(
        (node) => node.type === "View",
      )!.props.style,
    ).width;
  assert.equal(box(true), box(false), "the sign and the spinner are equally wide");
}

// ─── The deleted row ────────────────────────────────────────────────────────
{
  const view = bar();
  const undo = button("Undo");
  view.draw({ start: edit, end: del });
  assert.deepEqual(spoken, []);
  const gone = view.draw({ start: undo, end: view.deletedWord() });
  assert.deepEqual(words(gone), ["Undo", "Deleted"]);
  assert.deepEqual(spoken, ["Deleted"]);
  view.draw({ start: undo, end: view.deletedWord() });
  assert.equal(spoken.length, 1, "said once");
  const over = view.draw({ end: view.deletedWord() })!;
  assert.deepEqual(words(over), ["Deleted"]);
  assert.equal(
    over.props.children.filter(Boolean).length,
    2,
    "the word keeps its half when Undo is over",
  );
  const height = (tree: UINode) =>
    Math.max(
      ...nodes(tree).map((node) => {
        const { style } = node.props;
        return (
          flattenStyle(typeof style === "function" ? style({ pressed: false }) : style)
            ?.minHeight ?? 0
        );
      }),
    );
  assert.equal(height(over), 44, "and the row keeps its height");
  assert.equal(height(gone!), 44);
}

// ─── Words, signs and colours of every action ───────────────────────────────
const actions: RecordAction[] = [
  "edit",
  "delete",
  "undo",
  "askCorrect",
  "askDelete",
  "takeBack",
  "recordCorrection",
  "recordAgain",
  "goOn",
  "accept",
  "reject",
  "keepOld",
  "useNew",
  "keep",
  "yesDelete",
  "undoTransfer",
  "newTransfer",
  "openBill",
  "openHawala",
  "openPerson",
  "showNew",
  "showOld",
  "askAgain",
  "bringBack",
  "signIn",
  "close",
];
for (const locale of ["en", "fa", "ps"] as const) {
  const { recordBarButton } = bar(locale);
  for (const action of actions) {
    const made = recordBarButton(
      { action, values: { name: { text: "Karim" }, number: { text: "24" } } },
      () => {},
      { about: "X" },
    );
    assert.equal(
      plain(made.label),
      editCopy[locale][action].replace("{name}", "Karim").replace("{number}", "24"),
    );
    assert.ok(made.accessibilityLabel!.startsWith(made.label), "a screen reader hears which one");
    assert.ok(made.accessibilityLabel!.endsWith("X"));
    assert.equal(
      made.icon === "trash-outline",
      made.red,
      `${action}: red and the bin go together, and only for what disappears`,
    );
  }
}

// ─── Steps inside one sheet ─────────────────────────────────────────────────
{
  const hooks = uiHooks();
  let dismissed = 0;
  const done: string[] = [];
  const timers: (() => void)[] = [];
  const { BottomSheet } = compileUI(
    "../../components/BottomSheet",
    {
      react: hooks.react,
      "react/jsx-runtime": { jsx, jsxs: jsx },
      "react-native": { ...native, Animated: { View: "AnimatedView" }, ScrollView: "ScrollView" },
      "@expo/vector-icons": { Ionicons: "Icon" },
      "./ProtectedModal": { ProtectedModal: "Modal" },
      "./SheetBackdrop": { SheetBackdrop: "SheetBackdrop" },
      "./SheetHandle": { SheetHandle: "SheetHandle" },
      "./SheetSurface": { SheetSurface: "SheetSurface" },
      "../lib/use-overlay-animation": {
        // Drawn a moment longer while it slides away.
        useOverlayAnimation: () => ({ rendered: true, opacity: 1, position: 0 }),
      },
      "../lib/use-sheet-drag": {
        useSheetDrag: (_visible: boolean, _position: number, dismiss: () => void) => ({
          dismiss,
          translateY: 0,
          surfacePanHandlers: {},
          panHandlers: {},
          scrollProps: {},
        }),
      },
      "../lib/colors": { colors },
      "../lib/direction": { rowDir, textDir: () => ({}), useIsRTL: () => isRTL },
      "../lib/fonts": { fonts: {} },
      "../lib/i18n": { t: (key: string) => key },
      "../lib/tokens": tokens,
    },
    {
      Date: { now: () => now },
      setTimeout: (run: () => void) => timers.push(run),
      clearTimeout: () => {},
    },
  );
  const act = (label: string) => ({ label, onPress: () => done.push(label) });
  let groups = ["Family"];
  const props = (visible: boolean) => ({
    visible,
    title: "Karim",
    actions: [
      act("Edit"),
      {
        label: "Move to group",
        onPress: () => done.push("read groups"),
        step: {
          title: "Move to group",
          actions: [
            ...groups.map(act),
            { label: "New group", step: { title: "New group", actions: [act("Save")] } },
          ],
        },
      },
    ],
    onDismiss: () => dismissed++,
  });
  let visible = true;
  const draw = () => hooks.render(() => BottomSheet(props(visible)));
  const row = (label: string) => buttons(draw()).find((node) => words(node).includes(label))!;
  const has = (label: string) => words(draw()).includes(label);
  const back = () => nodes(draw()).find((node) => node.props.testID === "sheet-step-back");

  now += 10_000;
  press(row("Edit"));
  assert.deepEqual([dismissed, done], [1, []], "an ordinary action closes first, as before");
  timers.at(-1)!();
  assert.deepEqual(done, ["Edit"]);
  visible = false;
  draw();
  visible = true;
  draw();
  done.length = 0;

  assert.equal(back(), undefined);
  press(row("Move to group"));
  assert.equal(dismissed, 1, "a step stays in the same window");
  assert.deepEqual(done, ["read groups"], "and starts what it needs at once");
  assert.ok(has("Family") && !has("Edit"));
  assert.equal(focused.length, 0);
  assert.equal(back()!.props.accessibilityLabel, "common.back, Move to group");
  press(row("Family"));
  assert.equal(dismissed, 1, "the second tap of a double tap chooses no group");
  now += 400;
  groups = ["Family", "Shop"];
  assert.ok(has("Shop"), "a step shows what is there now");
  press(row("New group"));
  now += 400;
  assert.ok(has("Save") && !has("Family"));
  draw().props.onRequestClose();
  assert.ok(has("Family"), "Android's back goes one step back");
  assert.equal(dismissed, 1);
  now += 400;
  press(back()!);
  assert.ok(has("Edit") && !back());
  draw().props.onRequestClose();
  assert.equal(dismissed, 2, "on the first step it closes the sheet");

  now += 400;
  press(row("Move to group"));
  now += 400;
  press(row("Shop"));
  assert.equal(dismissed, 3);
  visible = false;
  assert.ok(has("Shop"), "while it slides away it keeps its content");
  timers.at(-1)!();
  assert.equal(done.at(-1), "Shop");
  visible = true;
  assert.ok(has("Edit") && !has("Shop"), "opened again it starts from the beginning");
}

console.log(
  `record-actions: sides, sizes, presses, busy, deleted row, ${actions.length} actions in three languages and steps inside a sheet ok`,
);
