// A closing screen must not move its own views.
//
// Android leaves a plain <View> out of the native tree while it only arranges its
// children, and puts it in as soon as it fades, hides or refuses touches. Its children
// then change their native parent. react-native-screens holds every view of a closing
// screen for the slide-out, and a held view cannot get a new parent: "The specified child
// already has a parent", and the app is gone. Button.tsx did this in 3.0 to 3.2.1: its
// hidden word came back in the moment a saved form closed.
// https://github.com/software-mansion/react-native-screens/issues/5202
//
// So a View that only sometimes fades, hides or refuses touches says collapsable={false}, and
// so does everything that hands its props to one, such as KeyboardAvoidingView: the account
// page did this when its account was deleted.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";

/** Set once when the component mounts, so the view never changes while it is shown. */
const FIXED = new Set([
  "components/FlowComparison.tsx",
  "components/SharedAccountBadge.tsx",
  "components/SponsorBanner.tsx",
]);

/** These always have a native view of their own. Every other element is looked at. */
const OWN = new Set([
  "Pressable", "Text", "TextInput", "Image", "ScrollView", "FlatList", "SectionList",
  "SafeAreaView", "LinearGradient", "Switch", "Animated.View", "Animated.Text",
  "Animated.ScrollView", "Ionicons", "MaterialIcons", "SheetScrollView", "Button",
  "CalculatorTextInput", "EntryActionPair", "SheetKeyboardAvoidingView",
]);

// What makes a View a parent of its own: ReactCommon/…/view/ViewShadowNode.cpp.
const STYLES = new Set([
  "opacity", "transform", "zIndex", "display", "overflow", "shadowColor", "elevation",
  "cursor", "filter", "mixBlendMode", "isolation",
]);
const PROPS = new Set([
  "pointerEvents", "accessible", "accessibilityElementsHidden", "accessibilityViewIsModal",
  "importantForAccessibility", "aria-hidden", "aria-modal", "removeClippedSubviews",
]);
const NEUTRAL = new Set(["auto", "box-none", "false", "undefined", "null"]);

type Keys = { always: Set<string>; sometimes: Set<string> };
const none = (): Keys => ({ always: new Set(), sometimes: new Set() });
const text = (node: ts.Node) => node.getText().replace(/["']/g, "");

function bare(node: ts.Expression): ts.Expression {
  while (
    ts.isParenthesizedExpression(node) || ts.isAsExpression(node) ||
    ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node)
  )
    node = node.expression;
  return node;
}

function changesNothing(key: string, value: ts.Expression) {
  const written = text(bare(value));
  return (
    written === "undefined" ||
    (key === "opacity" && Number(written) === 1) ||
    (key === "elevation" && Number(written) === 0) ||
    (key === "overflow" && written === "visible") ||
    (key === "display" && written === "flex")
  );
}

function movingViews(file: string, source: string): string[] {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const names = new Map<string, ts.Expression>();
  (function collect(node: ts.Node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      names.set(node.name.text, node.initializer);
      const made = bare(node.initializer);
      if (ts.isCallExpression(made) && text(made.expression) === "StyleSheet.create") {
        const sheet = made.arguments[0];
        if (sheet && ts.isObjectLiteralExpression(sheet))
          for (const entry of sheet.properties)
            if (ts.isPropertyAssignment(entry))
              names.set(`${node.name.text}.${text(entry.name)}`, entry.initializer);
      }
    }
    ts.forEachChild(node, collect);
  })(tree);

  const merge = (into: Keys, from: Keys, sometimes = false) => {
    for (const key of from.always) (sometimes ? into.sometimes : into.always).add(key);
    for (const key of from.sometimes) into.sometimes.add(key);
  };
  function styleKeys(expression: ts.Expression | undefined, depth = 0): Keys {
    const found = none();
    if (!expression || depth > 8) return found;
    const node = bare(expression);
    if (ts.isArrayLiteralExpression(node)) {
      for (const part of node.elements) merge(found, styleKeys(part, depth + 1));
    } else if (ts.isObjectLiteralExpression(node)) {
      for (const entry of node.properties) {
        if (ts.isSpreadAssignment(entry)) {
          merge(found, styleKeys(entry.expression, depth + 1));
          continue;
        }
        const key = entry.name ? text(entry.name) : "";
        if (!STYLES.has(key) || !ts.isPropertyAssignment(entry)) continue;
        const value = bare(entry.initializer);
        if (ts.isConditionalExpression(value)) {
          const off = [value.whenTrue, value.whenFalse].map((side) => changesNothing(key, side));
          if (off[0] && off[1]) continue;
          (off[0] || off[1] ? found.sometimes : found.always).add(key);
        } else if (!changesNothing(key, value)) found.always.add(key);
      }
    } else if (ts.isConditionalExpression(node)) {
      const sides = [styleKeys(node.whenTrue, depth + 1), styleKeys(node.whenFalse, depth + 1)];
      const both = sides[0].always.size > 0 && sides[1].always.size > 0;
      for (const side of sides) merge(found, side, !both);
    } else if (ts.isBinaryExpression(node)) {
      merge(found, styleKeys(node.right, depth + 1), true);
    } else {
      const known = names.get(text(node));
      if (known) return styleKeys(known, depth + 1);
    }
    return found;
  }

  const moving: string[] = [];
  (function visit(node: ts.Node) {
    if (
      (ts.isJsxOpeningElement(node) ||
        // A View without children has nothing to move.
        (ts.isJsxSelfClosingElement(node) && text(node.tagName) !== "View")) &&
      !OWN.has(text(node.tagName))
    ) {
      let pinned = false;
      const found = none();
      for (const attribute of node.attributes.properties) {
        if (!ts.isJsxAttribute(attribute)) continue;
        const name = text(attribute.name);
        const given = attribute.initializer;
        const value =
          given && ts.isJsxExpression(given) && given.expression
            ? bare(given.expression)
            : (given as ts.Expression | undefined);
        const written = value ? text(value) : "true";
        if (name === "collapsable") pinned = written === "false";
        else if (name === "style") merge(found, styleKeys(value));
        else if (PROPS.has(name)) {
          if (value && ts.isConditionalExpression(value)) {
            const off = [value.whenTrue, value.whenFalse].filter((side) => NEUTRAL.has(text(side)));
            if (off.length < 2) (off.length ? found.sometimes : found.always).add(name);
          } else if (written === "true" || (value && ts.isStringLiteral(value))) {
            if (!NEUTRAL.has(written)) found.always.add(name);
          } else if (!NEUTRAL.has(written)) found.sometimes.add(name);
        }
      }
      if (!pinned && !found.always.size && found.sometimes.size) {
        const { line } = tree.getLineAndCharacterOfPosition(node.getStart());
        moving.push(`${file}:${line + 1} (${[...found.sometimes].join(", ")})`);
      }
    }
    ts.forEachChild(node, visit);
  })(tree);
  return moving;
}

// The check itself: what the old button did, and what is allowed.
const sheet = `const s = StyleSheet.create({ row: { gap: 8 }, gone: { opacity: 0 }, top: { zIndex: 2 } });`;
const check = (view: string) => movingViews("x.tsx", `${sheet} const x = ${view};`).length;
assert.equal(check(`<View style={[s.row, busy && s.gone]}><A /></View>`), 1);
assert.equal(check(`<View style={busy ? s.gone : s.row}><A /></View>`), 1);
assert.equal(check(`<View style={{ opacity: busy ? 0.5 : 1 }}><A /></View>`), 1);
assert.equal(check(`<View pointerEvents={busy ? "none" : "auto"}><A /></View>`), 1);
assert.equal(check(`<View accessibilityElementsHidden={busy}><A /></View>`), 1);
assert.equal(check(`<Keyboard pointerEvents={busy ? "none" : "auto"}><A /></Keyboard>`), 1);
assert.equal(check(`<Pressable style={busy && s.gone}><A /></Pressable>`), 0);
assert.equal(check(`<View collapsable={false} style={busy && s.gone}><A /></View>`), 0);
assert.equal(check(`<View style={[s.top, busy && s.gone]}><A /></View>`), 0);
assert.equal(check(`<View pointerEvents="none" style={busy && s.gone}><A /></View>`), 0);
assert.equal(check(`<View style={[s.row, busy && { gap: 4 }]}><A /></View>`), 0);

const root = join(__dirname, "../..");
const files = ["app", "components"].flatMap((folder) =>
  readdirSync(join(root, folder), { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(".tsx"))
    .map((name) => join(root, folder, name)),
);
assert.ok(files.length > 250, "the screens and components were not found");
const moving = files.flatMap((path) => {
  const file = relative(root, path).replace(/\\/g, "/");
  return FIXED.has(file) ? [] : movingViews(file, readFileSync(path, "utf8"));
});
assert.deepEqual(moving, [], "give these views collapsable={false}, see the top of this test");
console.log(`moving views: ${files.length} files, none moves its children while closing`);
