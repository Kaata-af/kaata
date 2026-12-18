import assert from "node:assert/strict";
import { goldPrimary, standardPrimary } from "../primary-theme";
import { compileUI, jsx } from "./ui-fixture";

let reducedMotion = false;
let active = false;
const children = [jsx("Screen", { name: "home" }), jsx("Screen", { name: "customer" })];
const { MotionStack } = compileUI("../../components/MotionStack", {
  "react/jsx-runtime": { jsx, jsxs: jsx },
  react: { useState: (input: number) => [input, () => {}], useEffect: () => {} },
  "react-native": {},
  "expo-router": { Stack: "Stack", useRouter: () => ({}) },
  "../lib/db-tx": {},
  "../lib/colors": { colors: { bgDefault: "white" } },
  "../lib/pro": { usePro: () => ({ active }) },
  "../lib/primary-theme": { goldPrimary, standardPrimary, PrimaryTheme: { Provider: "Theme" } },
  "./SheetBackdrop": { useSheetMotionPreference: () => reducedMotion },
});
function navigator() {
  const tree = MotionStack({ children });
  assert.equal(tree.type, "Theme");
  assert.equal(tree.props.value, active ? goldPrimary : standardPrimary);
  assert.equal(tree.props.value.fill.backgroundColor, active ? "#1E1D1B" : "#000000");
  return tree.props.children;
}
const normal = navigator();
assert.equal(normal.props.screenOptions.animation, "default");
reducedMotion = true;
active = true;
const quiet = navigator();
assert.equal(quiet.props.screenOptions.animation, "none");
assert.equal(quiet.type, normal.type, "The navigator is updated, never replaced");
assert.equal(quiet.props.children, children, "Routes retain their identity and state");
assert.equal(quiet.props.screenOptions.headerShown, false);
assert.equal(quiet.props.screenOptions.contentStyle.backgroundColor, "white");
reducedMotion = false;
active = false;
assert.equal(navigator().props.screenOptions.animation, "default");
console.log(
  "PASS system motion navigator: reduced transitions, normal restoration and unchanged navigator/route identity",
);
