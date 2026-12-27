// Home's balances: the strip of currencies, the two sides that filter the list,
// the net, and the sheet with every currency. Motion itself needs a phone.
import assert from "node:assert/strict";
import * as palettes from "../colors";
import {
  selectedCustomerCurrencyCodes,
  type CustomerBalanceFilter,
  type CustomerCurrencyFilter,
} from "../customer-list";
import { toMinorUnits } from "../money";
import { currencyBalances } from "../multi-currency-view";
import { ratesCopy } from "../rates-copy";
import { combinedTotal } from "../rates-model";
import { formatTransactionAmount } from "../transaction-view";
import type { HomeCurrencyBalance } from "../../components/HomeBalanceSummary";
import { compileUI, dollarAt, flattenStyle, jsx, nodes, uiHooks, type UINode } from "./ui-fixture";

const language = compileUI("../i18n", {
  "expo-localization": { getLocales: () => [{ languageCode: "en" }] },
  "./db": { getAppMeta: async () => null },
}) as typeof import("../i18n");
const symbols: Record<string, string> = { AFN: "؋", USD: "$", EUR: "€", AUM: "Afghan gold" };
const currency = {
  getCurrentCurrencyCode: () => "AFN",
  getCurrencyLabel: (code: string) => (code === "AUM" ? symbols[code] : code),
  getCurrencyName: (code: string) => `${code} name`,
  getCurrencySymbol: (code: string) => symbols[code] ?? code,
};
const lines = compileUI("../currency-lines", {
  "./currency": currency,
  "./money": { toMinorUnits },
  "./transaction-view": { formatTransactionAmount },
}) as typeof import("../currency-lines");
const tokens = { radius: { md: 12 }, TOUCH_MIN: 44, typography: { bodySm: {} } };
const type = { fonts: {}, sansLineHeight: (_size: number, line: number) => line };
const direction = {
  useIsRTL: () => language.getLocale() !== "en",
  ltrIsolate: (value: string) => value,
  rowDir: (rtl: boolean) => ({ flexDirection: rtl ? "row-reverse" : "row" }),
  textDir: () => ({}),
};

// Children only animate in their effects, so their first render is all of them.
const still = {
  useState: (value: any) => [typeof value === "function" ? value() : value, () => {}],
  useRef: (current: any) => ({ current }),
  useMemo: (fn: () => any) => fn(),
  useEffect: () => {},
  useLayoutEffect: () => {},
};
const animated = {
  __esModule: true,
  default: { View: "Animated.View" },
  Easing: { bezier: () => "ease", linear: "linear" },
  cancelAnimation: () => {},
  useSharedValue: (value: number) => ({ value }),
  useAnimatedStyle: (style: () => any) => style(),
  withDelay: (_: number, value: number) => value,
  withTiming: (value: number) => value,
};
const native = {
  View: "View",
  Text: "Text",
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  PixelRatio: { get: () => 2 },
  StyleSheet: { create: (value: any) => value, hairlineWidth: 0.5 },
};

// Xiaomi a-25: a neighbouring chip used to look like a different number.
for (const rtl of [false, true]) for (const width of [320, 390, 430]) {
  const { CurrencyRail } = compileUI("../../components/CurrencyRail", {
    react: still,
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "react-native": { ...native, useWindowDimensions: () => ({ width, fontScale: 1.4 }) },
    "react-native-reanimated": animated,
    "@expo/vector-icons": {},
    "../lib/colors": palettes,
    "../lib/currency-lines": lines,
    "../lib/direction": { ...direction, useIsRTL: () => rtl },
    "../lib/fonts": type,
    "../lib/i18n": language,
    "../lib/metal-weight": require("../metal-weight"),
    "../lib/tokens": tokens,
    "./RollingNumber": { numberWidth: (s: string) => s.length * 0.6 },
    "./SheetBackdrop": { useSheetMotionPreference: () => true },
    "./MetalMark": { MetalMark: "MetalMark" },
  });
  for (const count of [2, 3, 6]) {
    const data = ["AFN", "USD", "EUR", "XAU", "AUM", "AGM"].slice(0, count)
      .map(currency => lines.currencyLine({ currency, collect: 100045105.24, pay: 0 }));
    const tree = CurrencyRail({ lines: data, shown: 0, onShow: () => {} });
    const scroll = nodes(tree).find(n => n.type === "ScrollView")!;
    const interval = scroll.props.snapToInterval;
    const slots = (width - 86 - 2 - 6 + 2) / interval;
    assert.equal(slots, Math.round(slots));
    assert.ok(slots >= 2);
    if (count === 2)
      assert.equal(flattenStyle(scroll.props.contentContainerStyle).width, width - 86 - 2);
  }
}

const row = (code: string, collect: number, pay: number, more = {}): HomeCurrencyBalance => ({
  currency: code,
  collect,
  pay,
  collectCount: collect ? 2 : 0,
  payCount: pay ? 1 : 0,
  pending: false,
  ...more,
});

function home(initial: {
  balances: HomeCurrencyBalance[];
  rates?: ReturnType<typeof dollarAt>;
  canManage?: boolean;
}) {
  const hooks = uiHooks();
  let react: any = still;
  const pushed: string[] = [];
  const changes: [CustomerBalanceFilter, string | undefined][] = [];
  const swipe: { end?: (event: { translationX: number }) => void } = {};
  let selfTurning = true;
  let reduced = false;
  let fontScale = 1;
  let props = {
    people: [],
    balances: initial.balances,
    direction: "all" as CustomerBalanceFilter,
    currencyFilter: undefined as CustomerCurrencyFilter | undefined,
    interactionEnabled: true,
    active: true,
    searchOpen: false,
    gold: false,
    onDirectionChange: (side: CustomerBalanceFilter, code?: string) => changes.push([side, code]),
  };
  const gesture: any = new Proxy(
    {},
    {
      get: (_, name) => (value: any) => {
        if (name === "onEnd") swipe.end = value;
        return gesture;
      },
    },
  );
  const combine = (balances: readonly HomeCurrencyBalance[]) =>
    initial.rates
      ? combinedTotal(
          balances.map((item) => ({
            currency: item.currency,
            collect: BigInt(toMinorUnits(item.collect)),
            pay: BigInt(toMinorUnits(item.pay)),
          })),
          initial.rates,
        )
      : null;
  const module = compileUI("../../components/HomeBalanceSummary", {
    react: new Proxy({}, { get: (_, name: string) => react[name] ?? (still as any)[name] }),
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "expo-router": { useRouter: () => ({ push: (path: string) => pushed.push(path) }) },
    "react-native": {
      ...native,
      Dimensions: { get: () => ({ width: 390, height: 844 }) },
      useWindowDimensions: () => ({ width: 390, height: 844, fontScale }),
    },
    "react-native-gesture-handler": {
      Gesture: { Pan: () => gesture },
      GestureDetector: "GestureDetector",
    },
    "react-native-reanimated": animated,
    "react-native-worklets": { scheduleOnRN: (run: any, ...args: any[]) => run(...args) },
    "../lib/colors": palettes,
    "../lib/currency": currency,
    "../lib/currency-lines": lines,
    "../lib/customer-list": { selectedCustomerCurrencyCodes },
    "../lib/direction": direction,
    "../lib/exchange-rates-store": {
      useRates: () => ({ loaded: { can_manage: initial.canManage ?? false } }),
    },
    "../lib/fonts": type,
    "../lib/i18n": language,
    "../lib/multi-currency-view": { currencyBalances },
    "../lib/rates-copy": { ratesCopy },
    "../lib/tokens": tokens,
    "../lib/use-self-turning": { useSelfTurning: () => selfTurning },
    "./CombinedTotal": { CombinedTotal: "CombinedTotal", useCombinedTotal: combine },
    "./CurrencyRail": {
      BalanceBar: "BalanceBar",
      CurrencyBadge: "CurrencyBadge",
      CurrencyRail: "CurrencyRail",
      SheetToggle: "SheetToggle",
      sideText: (side: string) => side,
    },
    "./MoneyPaper": {
      MoneyPaper: "MoneyPaper",
      paperPalette: (tone: palettes.MoneyPaperTone) => palettes.moneyPaper[tone],
    },
    "./RollingNumber": { MoneyFigure: "MoneyFigure" },
    "./SheetBackdrop": { useSheetMotionPreference: () => reduced },
  }) as typeof import("../../components/HomeBalanceSummary");
  const expand = (node: any): any =>
    Array.isArray(node)
      ? node.map(expand)
      : !node || typeof node !== "object" || !("type" in node)
        ? node
        : typeof node.type === "function"
          ? expand(node.type(node.props))
          : { ...node, props: { ...node.props, children: expand(node.props.children) } };
  let tree: UINode;
  const draw = (next: Partial<typeof props> = {}) => {
    props = { ...props, ...next };
    react = hooks.react;
    const parent = hooks.render(() => module.HomeBalanceSummary(props) as unknown as UINode);
    react = still;
    tree = expand(parent);
  };
  draw();
  const find = (id: string) =>
    nodes(tree).find((node) => node.props.testID === `home-balance-${id}`)!;
  return {
    draw,
    find,
    pushed,
    changes,
    swipe: (translationX: number) => {
      swipe.end!({ translationX });
      draw();
    },
    rail: () => find("currencies"),
    shown: () => {
      const rail = find("currencies");
      return rail ? rail.props.lines[rail.props.shown].key : null;
    },
    amounts: () =>
      nodes(tree)
        .filter((node) => node.type === "MoneyFigure")
        .map((node) => `${node.props.value} ${node.props.unit}`),
    press: (id: string) => {
      find(id).props.onPress();
      draw();
    },
    set: (next: { selfTurning?: boolean; reduced?: boolean; fontScale?: number }) => {
      selfTurning = next.selfTurning ?? selfTurning;
      reduced = next.reduced ?? reduced;
      fontScale = next.fontScale ?? fontScale;
      draw();
    },
  };
}

for (const locale of ["en", "fa", "ps"] as const) {
  void language.setLocale?.(locale);

  // One currency needs no strip.
  const one = home({ balances: [row("AFN", 1500, 200.5)] });
  assert.equal(one.rail(), undefined);
  assert.equal(one.find("sheet-toggle"), undefined);
  assert.deepEqual(one.amounts(), ["1,500 AFN", "200.50 AFN", "1,299.50 AFN"]);
  assert.equal(one.find("net-AFN").props.tone, "collect");
  assert.ok(one.find("collect-AFN").props.accessibilityLabel.includes("1,500"));

  // Money received stays on the left in every language, and each side filters.
  const pair = one.find("summary");
  const sides = nodes(pair)
    .map((node) => node.props.testID)
    .filter((id) => /^home-balance-(collect|pay)-/.test(id ?? ""));
  assert.deepEqual(sides, ["home-balance-collect-AFN", "home-balance-pay-AFN"]);
  one.press("pay-AFN");
  assert.deepEqual(one.changes, [["pay", "AFN"]]);
  one.draw({ direction: "pay" });
  assert.equal(one.find("pay-AFN").props.accessibilityState.selected, true);
  assert.equal(one.find("collect-AFN").props.accessibilityState.selected, false);
  one.draw({ interactionEnabled: false });
  assert.equal(one.find("pay-AFN").props.disabled, true);

  // Several currencies: the strip turns by itself until somebody chooses.
  const balances = [row("AFN", 1500, 200), row("USD", 0.3, 9.12), row("EUR", 40, 40)];
  const many = home({ balances });
  assert.equal(many.shown(), "AFN");
  assert.equal(many.rail().props.playing, true);
  many.rail().props.onNext();
  many.draw();
  assert.equal(many.shown(), "USD");
  assert.deepEqual(
    many.amounts(),
    ["0.30 USD", "9.12 USD", "8.82 USD"],
    "the net keeps every cent",
  );
  assert.equal(many.find("net-USD").props.tone, "pay");
  many.draw({ active: false });
  assert.equal(many.rail().props.playing, false);
  many.draw({ active: true, searchOpen: true });
  assert.equal(many.rail().props.playing, false);
  many.draw({ searchOpen: false });
  many.set({ reduced: true });
  assert.equal(many.rail().props.playing, false);
  many.set({ reduced: false, selfTurning: false });
  assert.equal(many.rail().props.playing, false);
  many.set({ selfTurning: true });
  many.rail().props.onShow(2);
  many.draw();
  assert.equal(many.shown(), "EUR");
  assert.equal(many.find("net-EUR").props.tone, "neutral");
  assert.equal(many.rail().props.playing, false, "choosing a currency ends the turning");
  // The next currency lies on the side the language reads towards.
  many.swipe(locale === "en" ? -60 : 60);
  assert.equal(many.shown(), "AFN");
  many.swipe(locale === "en" ? 60 : -60);
  assert.equal(many.shown(), "EUR");
  many.swipe(30);
  assert.equal(many.shown(), "EUR");

  // A list of dollar accounts belongs under the dollar figures.
  many.draw({ currencyFilter: "USD", direction: "collect" });
  assert.equal(many.shown(), "USD");
  assert.equal(many.find("collect-USD").props.accessibilityState.selected, true);
  many.rail().props.onShow(0);
  many.draw();
  assert.equal(
    many.find("collect-AFN").props.accessibilityState.selected,
    false,
    "another currency does not claim the dollar filter",
  );

  // The sheet lays all of them out, and a row is another way to choose.
  assert.equal(many.find("sheet"), undefined);
  many.find("sheet-toggle").props.onToggle();
  many.draw();
  assert.ok(many.find("sheet"));
  for (const code of ["AFN", "USD", "EUR"]) assert.ok(many.find(`row-${code}`));
  many.press("row-EUR");
  assert.equal(many.shown(), "EUR");
  assert.equal(many.find("offer"), undefined, "only whoever may switch it on hears of one total");

  const manager = home({ balances, canManage: true });
  manager.find("sheet-toggle").props.onToggle();
  manager.draw();
  manager.press("offer");
  assert.deepEqual(manager.pushed, ["/vault/rates"]);

  // It rests after two rounds, so an open phone does not keep drawing.
  const resting = home({ balances });
  for (let turn = 0; turn < 6; turn++) {
    assert.equal(resting.rail().props.playing, true);
    resting.rail().props.onNext();
    resting.draw();
  }
  assert.equal(resting.rail().props.playing, false);
  assert.equal(resting.shown(), "AFN");

  // One total for all comes first, says it is an estimate, and never turns.
  const total = home({ balances: balances.slice(0, 2), rates: dollarAt("70", "72") });
  assert.equal(total.shown(), "≈");
  assert.equal(total.rail().props.playing, false);
  assert.ok(total.amounts().every((amount) => amount.startsWith("≈ ")));
  assert.deepEqual(total.amounts().slice(0, 1), ["≈ 1,521 AFN"]);
  total.press("collect-≈");
  assert.deepEqual(total.changes, [["collect", undefined]], "the total filters every currency");
  total.draw({ direction: "collect" });
  assert.equal(total.find("collect-≈").props.accessibilityState.selected, true);
  total.press("collect-≈");
  assert.deepEqual(total.changes.at(-1), ["all", undefined]);
  total.rail().props.onShow(1);
  total.draw();
  assert.deepEqual(total.amounts().slice(0, 1), ["1,500 AFN"], "a real balance has no ≈");

  // A shared account that is still downloading shows no figure at all.
  const pending = home({ balances: [row("AFN", 5, 0, { pending: true })] });
  assert.deepEqual(pending.amounts(), ["… AFN", "… AFN", "… AFN"]);
  assert.equal(pending.find("net-AFN").props.tone, "neutral");

  // Large text gives each side its own line.
  one.set({ fontScale: 2 });
  assert.equal(
    flattenStyle(
      nodes(one.find("summary")).find(
        (node) =>
          node.props.children?.length === 2 &&
          flattenStyle(node.props.style)?.direction === "ltr" &&
          node.props.testID === undefined,
      )?.props.style,
    )?.flexDirection,
    "column",
  );
}

// The digits: every wheel knows its place from the decimal point.
const figureHooks = uiHooks();
const compileRolling = (react: object) => compileUI("../../components/RollingNumber", {
  react: { ...react, memo: (component: any) => component },
  "react/jsx-runtime": {
    jsx: (type: any, props: any, key: any) => ({ type, props, key }),
    jsxs: jsx,
  },
  "react-native": { ...native, useWindowDimensions: () => ({ fontScale: 1.4 }) },
  "react-native-reanimated": animated,
  "../lib/direction": { ltrIsolate: String },
  "../lib/fonts": { fonts: {} },
  "./SheetBackdrop": { useSheetMotionPreference: () => false },
}) as typeof import("../../components/RollingNumber");
const rolling = compileRolling(still);
const figures = compileRolling({ ...figureHooks.react, useLayoutEffect: figureHooks.react.useEffect });
assert.deepEqual(
  rolling.numberMarks("≈ −1,234.50").map(({ mark, place }) => `${mark}${place}`),
  ["≈100", "−99", "14", ",3", "22", "31", "40", ".-1", "5-2", "0-3"],
);
const amount = "100,050,053.74";
const figure = () => figureHooks.render(() =>
  figures.MoneyFigure({ value: amount, unit: "AFN", right: true, size: 26, color: "" }) as any);
const layout = (width: number) => ({ nativeEvent: { layout: { width } } });
const firstFrame = figure();
assert.equal(firstFrame.props.children[0].props.children, amount);
assert.equal(firstFrame.props.children[0].props.adjustsFontSizeToFit, true);
firstFrame.props.onLayout(layout(138));
assert.equal(flattenStyle(firstFrame.props.children[0].props.style).height,
  flattenStyle(firstFrame.props.style).minHeight, "Text and wheels reserve the same line");
const beforeUnit = figure();
assert.equal(beforeUnit.props.children[0].props.children, amount);
beforeUnit.props.children[1].props.onLayout(layout(30));
const measuredAmount = figure().props.children[0];
assert.equal(measuredAmount.props.value, amount);
assert.ok(rolling.numberWidth(amount) * measuredAmount.props.size + 35 <= 138);
firstFrame.props.onLayout(layout(75));
assert.equal(figure().props.children[0].props.children, amount);

const wheels = (value: string, right: boolean) =>
  (rolling.RollingNumber({ value, size: 10, color: "", right }) as any).props.children.map(
    (wheel: any) => [wheel.key, Math.round(wheel.props.x * 100) / 100],
  );
assert.deepEqual(wheels("1,234", false), [
  ["4", 0],
  ["3,", 5.71],
  ["2", 8.06],
  ["1", 13.77],
  ["0", 19.48],
]);
assert.deepEqual(wheels("234", true), [
  ["2", 11.42],
  ["1", 5.71],
  ["0", 0],
]);
assert.deepEqual(
  wheels("1,234", true).slice(-3),
  wheels("234", true),
  "on the right edge a longer number leaves its digits where they are",
);

// The squares are the web's: the same name lights the same ones every time.
const paper = compileUI("../../components/MoneyPaper", {
  react: { ...still, memo: (component: any) => component },
  "react/jsx-runtime": { jsx, jsxs: jsx },
  "react-native": native,
  "react-native-reanimated": animated,
  "react-native-svg": { __esModule: true, default: "Svg" },
  "react-native-worklets": {},
  "../lib/colors": palettes,
  "../lib/direction": direction,
  "../lib/tokens": tokens,
  "./SheetBackdrop": { useSheetMotionPreference: () => false },
}) as typeof import("../../components/MoneyPaper");
const squares = paper.litSquares("collectAFN", 20, 6);
assert.deepEqual(squares, paper.litSquares("collectAFN", 20, 6));
assert.equal(squares.glow.join("").split("M").length - 1, 120);
for (const [, x] of squares.rest.join("").matchAll(/M(\d+) /g)) assert.ok(Number(x) > 0.58 * 240);
assert.equal(paper.paperPalette("collect", "gold").paper, palettes.colors.goldBlack);

console.log("home balance summary selftest passed");
